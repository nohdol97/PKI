// The owner-group routes (GRA-R2 to R9): group management, the owner of originals, the default owner of a
// collector instance and the fork's group directory. An owner key is a label, never an access rule
// (GRA-D2): what an original shows is still decided by `visible`, and every count, list and move here goes
// through it once (`shownVersions`), so a refused original is neither counted, listed nor moved.
// Logic lives in storage/src/owner-groups.ts; this file is the visibility, the directory and the shapes.
import {
  LIST_PAGE_SIZE,
  PERSONAL_OWNER,
  type OwnerDirectory,
  type OwnerGroupError,
  type OwnerGroupsResponse,
  type RouteRequest,
  type RouteResponse,
} from "@pki/contracts";
import { log } from "@pki/providers";
import {
  applyDirectory,
  createLocalGroup,
  listInstanceOwners,
  listOwnerGroups,
  listSourceOwners,
  listSources,
  readDirectoryState,
  recordDirectoryFailure,
  removeOwnerGroup,
  renameOwnerGroup,
  setInstanceOwner,
  setSourcesOwner,
  sourceIdsOfVersions,
  type DerivativeRegistry,
  type DirectoryFailure,
  type SqlDriver,
} from "@pki/storage";
import type { OwnerGroupDirectory } from "./site-registration.ts";

type Failure = { error: OwnerGroupError };

/** How long the directory has to answer (GRA-R7). */
const DIRECTORY_TIMEOUT_MS = 10_000;
const MAX_GROUPS = 500;
const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const NAME_MAX = 80;
/** Originals read per step while a page of a group's list is filled. */
const READ_CHUNK = 200;

/** The answer when every entry is well formed (GRA-R7), else undefined. */
function accepted(answer: unknown): { id: string; name: string }[] | undefined {
  if (!Array.isArray(answer) || answer.length > MAX_GROUPS) return undefined;
  const ids = new Set<string>();
  const groups: { id: string; name: string }[] = [];
  for (const entry of answer as unknown[]) {
    const { id, name } = (entry ?? {}) as { id?: unknown; name?: unknown };
    if (typeof id !== "string" || !ID_PATTERN.test(id) || ids.has(id)) return undefined;
    if (typeof name !== "string" || name.length < 1 || name.length > NAME_MAX) return undefined;
    ids.add(id);
    groups.push({ id, name });
  }
  return groups;
}

/**
 * Asks the directory once and takes its answer whole or not at all (GRA-R7, R8). A throw, a rejection and a
 * time over the limit are `directory-failed`, a wrong shape `directory-invalid`; the log keeps the fixed code
 * and the count, never what the directory wrote.
 */
export async function syncOwnerGroupDirectory(
  db: SqlDriver,
  directory: OwnerGroupDirectory,
  now: () => string,
  timeoutMs = DIRECTORY_TIMEOUT_MS,
): Promise<void> {
  let answer: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    answer = await Promise.race([
      Promise.resolve().then(() => directory.memberships()),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
  } catch {
    recordDirectoryFailure(db, "directory-failed");
    log("owner-groups-directory", { code: "directory-failed", count: 0 });
    return;
  } finally {
    clearTimeout(timer);
  }
  const groups = accepted(answer);
  if (groups === undefined) {
    recordDirectoryFailure(db, "directory-invalid" satisfies DirectoryFailure);
    log("owner-groups-directory", { code: "directory-invalid", count: 0 });
    return;
  }
  applyDirectory(db, groups, now());
  log("owner-groups-directory", { code: "ok", count: groups.length });
}

export interface OwnerGroupsApi {
  list(): OwnerGroupsResponse;
  refresh(): Promise<OwnerGroupsResponse>;
  create(r: RouteRequest<"createOwnerGroup">): RouteResponse<"createOwnerGroup"> | Failure;
  rename(r: RouteRequest<"renameOwnerGroup">): RouteResponse<"renameOwnerGroup"> | Failure;
  remove(r: RouteRequest<"removeOwnerGroup">): RouteResponse<"removeOwnerGroup"> | Failure;
  assign(r: RouteRequest<"assignOwner">): RouteResponse<"assignOwner"> | Failure;
  setInstance(
    r: RouteRequest<"setInstanceOwner">,
  ): RouteResponse<"setInstanceOwner"> | Failure | { error: "not-found" };
  sources(r: RouteRequest<"ownerSources">): RouteResponse<"ownerSources">;
}

export function createOwnerGroupsApi(options: {
  db: SqlDriver;
  registry: DerivativeRegistry;
  /** The registration's group directory; none: local groups are used. */
  directory?: OwnerGroupDirectory | undefined;
  now: () => string;
}): OwnerGroupsApi {
  const { db, registry, directory, now } = options;

  /** Of these Sources-list numbers, the ones the `display` read shows (GRA-R4, R5). */
  const shownVersions = (versionIds: readonly number[]): Set<number> =>
    new Set(
      registry
        .visible(
          db,
          versionIds.map((id) => ({ kind: "source", id: String(id) })),
          "display",
        )
        .map((ref) => Number(ref.id)),
    );

  const directoryState = (): OwnerDirectory => {
    if (directory === undefined) return { state: "local" };
    // a directory that has not answered yet is told as unavailable: the groups are not known to be current
    return (
      readDirectoryState(db) ?? {
        state: "unavailable",
        reason: "directory-failed",
        syncedAt: null,
      }
    );
  };

  const list = (): OwnerGroupsResponse => {
    const owned = listSourceOwners(db);
    const shown = shownVersions(owned.map((s) => s.id));
    const counts = new Map<string, number>();
    for (const s of owned) if (shown.has(s.id)) counts.set(s.owner, (counts.get(s.owner) ?? 0) + 1);
    return {
      directory: directoryState(),
      groups: listOwnerGroups(db).map((g) => ({ ...g, sources: counts.get(g.id) ?? 0 })),
      personalSources: counts.get(PERSONAL_OWNER) ?? 0,
      instances: listInstanceOwners(db),
    };
  };

  /** With a directory the groups are its: they are not made or renamed here (GRA-R9). */
  const managed = directory !== undefined;

  return {
    list,
    async refresh() {
      if (directory !== undefined) await syncOwnerGroupDirectory(db, directory, now);
      return list();
    },
    create: ({ name }) => (managed ? { error: "site-managed" } : createLocalGroup(db, name, now())),
    rename: ({ id, name }) =>
      managed ? { error: "site-managed" } : renameOwnerGroup(db, id, name),
    remove({ id }) {
      // every row goes back to personal; the answer counts only the originals the display read shows
      const owned = listSourceOwners(db).filter((s) => s.owner === id);
      const shown = shownVersions(owned.map((s) => s.id));
      const removed = removeOwnerGroup(db, id);
      return "error" in removed
        ? removed
        : { reverted: owned.filter((s) => shown.has(s.id)).length };
    },
    assign({ sourceIds, owner }) {
      const shown = shownVersions(sourceIds);
      return setSourcesOwner(
        db,
        sourceIdsOfVersions(
          db,
          sourceIds.filter((id) => shown.has(id)),
        ),
        owner,
      );
    },
    setInstance: ({ connectorId, owner }) => setInstanceOwner(db, connectorId, owner),
    sources({ owner, after }) {
      const key = owner === PERSONAL_OWNER ? null : owner;
      const kept: ReturnType<typeof listSources> = [];
      let cursor = after;
      // a page is filled from what is shown; one more than a page tells whether the list goes on
      while (kept.length <= LIST_PAGE_SIZE) {
        const rows = listSources(db, READ_CHUNK, cursor, key);
        const shown = shownVersions(rows.map((r) => r.id));
        kept.push(...rows.filter((r) => shown.has(r.id)));
        const last = rows.at(-1);
        if (last === undefined || rows.length < READ_CHUNK) break;
        cursor = last.id;
      }
      const page = kept.slice(0, LIST_PAGE_SIZE);
      return {
        sources: page,
        next: kept.length > LIST_PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
      };
    },
  };
}
