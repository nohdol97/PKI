// Owner groups (GRA-R1 to R9): who an original belongs to, as a label on `sources` and not an access rule
// (GRA-D2, ADR 0028). An owner key is "personal" (the column is NULL) or a group id ("local:…", "site:…").
// A refusal is `{ error }` with one of the owner-group codes. Callers wrap a change in no transaction of
// their own: each function here runs in one. What the user may see is the caller's question (`visible`).
import { randomUUID } from "node:crypto";
import { PERSONAL_OWNER, type OwnerGroupError } from "@pki/contracts";
import type { DerivativeRegistry, SourceVersionRef } from "./derivatives.ts";
import type { SqlDriver } from "./sql-driver.ts";

export interface OwnerGroupRow {
  id: string;
  name: string;
  origin: "local" | "site";
  state: "active" | "inactive";
}

export type OwnerFailure = { error: OwnerGroupError };

const MAX_NAME = 80;

const nameOf = (raw: string): string | undefined => {
  const name = raw.trim();
  return name.length >= 1 && name.length <= MAX_NAME ? name : undefined;
};

/** The groups, by name. */
export function listOwnerGroups(db: SqlDriver): OwnerGroupRow[] {
  return db
    .all("SELECT id, name, origin, state FROM owner_groups ORDER BY name, id")
    .map((r) => r as unknown as OwnerGroupRow);
}

const readGroup = (db: SqlDriver, id: string): OwnerGroupRow | undefined =>
  db.all("SELECT id, name, origin, state FROM owner_groups WHERE id = ?", [id])[0] as
    OwnerGroupRow | undefined;

const nameTaken = (db: SqlDriver, name: string, except?: string): boolean =>
  db.all("SELECT 1 FROM owner_groups WHERE state = 'active' AND name = ? AND id IS NOT ?", [
    name,
    except ?? null,
  ]).length > 0;

/** A local group (GRA-R2); the name is trimmed, 1 to 80 characters, and not an active group's. */
export function createLocalGroup(
  db: SqlDriver,
  rawName: string,
  at: string,
): { id: string } | OwnerFailure {
  const name = nameOf(rawName);
  if (name === undefined) return { error: "name-invalid" };
  return db.transaction(() => {
    if (nameTaken(db, name)) return { error: "name-taken" as const };
    const id = `local:${randomUUID()}`;
    db.run(
      "INSERT INTO owner_groups (id, name, origin, state, created_at) VALUES (?, ?, 'local', 'active', ?)",
      [id, name, at],
    );
    return { id };
  });
}

export function renameOwnerGroup(
  db: SqlDriver,
  id: string,
  rawName: string,
): Record<string, never> | OwnerFailure {
  const name = nameOf(rawName);
  if (name === undefined) return { error: "name-invalid" };
  return db.transaction(() => {
    const group = readGroup(db, id);
    if (group === undefined) return { error: "group-unknown" as const };
    if (group.origin === "site") return { error: "site-managed" as const };
    if (nameTaken(db, name, id)) return { error: "name-taken" as const };
    db.run("UPDATE owner_groups SET name = ? WHERE id = ?", [name, id]);
    return {};
  });
}

/**
 * GRA-R3: the group's originals go back to personal, instances stop defaulting to it, the group goes; no
 * original, version or tombstone is touched. An active site group is the directory's and cannot go.
 */
export function removeOwnerGroup(db: SqlDriver, id: string): { reverted: number } | OwnerFailure {
  return db.transaction(() => {
    const group = readGroup(db, id);
    if (group === undefined) return { error: "group-unknown" as const };
    if (group.origin === "site" && group.state === "active") {
      return { error: "site-managed" as const };
    }
    const reverted = db.run("UPDATE sources SET owner_group_id = NULL WHERE owner_group_id = ?", [
      id,
    ]).changes;
    db.run("UPDATE connector_instances SET owner_group_id = NULL WHERE owner_group_id = ?", [id]);
    db.run("DELETE FROM owner_groups WHERE id = ?", [id]);
    return { reverted };
  });
}

/** The group an owner key names, NULL for personal; a group that is unknown or not active is refused. */
function target(db: SqlDriver, owner: string): { id: string | null } | OwnerFailure {
  if (owner === PERSONAL_OWNER) return { id: null };
  const group = readGroup(db, owner);
  if (group === undefined) return { error: "group-unknown" };
  return group.state === "active" ? { id: owner } : { error: "group-inactive" };
}

/** GRA-R4: sets the owner of these source rows; answers how many changed. No invalidation, no rebuild. */
export function setSourcesOwner(
  db: SqlDriver,
  sourceIds: readonly number[],
  owner: string,
): { assigned: number } | OwnerFailure {
  return db.transaction(() => {
    const to = target(db, owner);
    if ("error" in to) return to;
    let assigned = 0;
    for (const id of new Set(sourceIds)) {
      assigned += db.run(
        "UPDATE sources SET owner_group_id = ? WHERE id = ? AND owner_group_id IS NOT ?",
        [to.id, id, to.id],
      ).changes;
    }
    return { assigned };
  });
}

/** GRA-R6: the owner that originals which arrive later take at this instance. */
export function setInstanceOwner(
  db: SqlDriver,
  connectorId: string,
  owner: string,
): Record<string, never> | OwnerFailure | { error: "not-found" } {
  return db.transaction(() => {
    if (db.all("SELECT 1 FROM connector_instances WHERE id = ?", [connectorId]).length === 0) {
      return { error: "not-found" as const };
    }
    const to = target(db, owner);
    if ("error" in to) return to;
    db.run("UPDATE connector_instances SET owner_group_id = ? WHERE id = ?", [to.id, connectorId]);
    return {};
  });
}

export function listInstanceOwners(db: SqlDriver): { connectorId: string; owner: string }[] {
  return db
    .all("SELECT id, owner_group_id AS owner FROM connector_instances ORDER BY id")
    .map((r) => ({
      connectorId: r.id as string,
      owner: (r.owner as string | null) ?? PERSONAL_OWNER,
    }));
}

/** The owner key of a source row. */
export function ownerOfSource(db: SqlDriver, sourceId: number): string | undefined {
  const row = db.all("SELECT owner_group_id AS o FROM sources WHERE id = ?", [sourceId])[0];
  return row === undefined ? undefined : ((row.o as string | null) ?? PERSONAL_OWNER);
}

/** Each source with a stored version: the number the Sources list shows (its latest version) and its owner key. */
export function listSourceOwners(db: SqlDriver): { id: number; owner: string }[] {
  return db
    .all(
      `SELECT v.id AS id, s.owner_group_id AS owner FROM source_versions v JOIN sources s ON s.id = v.source_id
       WHERE v.id = (SELECT max(id) FROM source_versions WHERE source_id = v.source_id)`,
    )
    .map((r) => ({ id: r.id as number, owner: (r.owner as string | null) ?? PERSONAL_OWNER }));
}

/** The source rows of the numbers the Sources list shows (any version of a source finds it). */
export function sourceIdsOfVersions(db: SqlDriver, versionIds: readonly number[]): number[] {
  const ids = new Set<number>();
  for (const id of versionIds) {
    const row = db.all("SELECT source_id FROM source_versions WHERE id = ?", [id])[0];
    if (row !== undefined) ids.add(row.source_id as number);
  }
  return [...ids];
}

export const DIRECTORY_FAILURES = ["directory-failed", "directory-invalid"] as const;
export type DirectoryFailure = (typeof DIRECTORY_FAILURES)[number];

export type StoredDirectoryState =
  | { state: "ready"; syncedAt: string }
  | { state: "unavailable"; reason: DirectoryFailure; syncedAt: string | null }
  | undefined;

export function readDirectoryState(db: SqlDriver): StoredDirectoryState {
  const row = db.all("SELECT directory_state, reason, synced_at FROM owner_group_state")[0];
  if (row === undefined) return undefined;
  const syncedAt = row.synced_at as string | null;
  return row.directory_state === "ready" && syncedAt !== null
    ? { state: "ready", syncedAt }
    : { state: "unavailable", reason: row.reason as DirectoryFailure, syncedAt };
}

/**
 * GRA-R7: an accepted answer of the directory. New groups are made, a changed name is taken, a site group
 * the answer lacks becomes inactive and one that came back becomes active; an inactive group stops being any
 * instance's default (GRA-R6). Local groups and every source's owner key stay as they are.
 */
export function applyDirectory(
  db: SqlDriver,
  groups: readonly { id: string; name: string }[],
  at: string,
): void {
  db.transaction(() => {
    const answered = new Set<string>();
    for (const g of groups) {
      const id = `site:${g.id}`;
      answered.add(id);
      db.run(
        `INSERT INTO owner_groups (id, name, origin, state, created_at) VALUES (?, ?, 'site', 'active', ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, state = 'active'`,
        [id, g.name, at],
      );
    }
    for (const g of listOwnerGroups(db)) {
      if (g.origin === "site" && !answered.has(g.id)) {
        db.run("UPDATE owner_groups SET state = 'inactive' WHERE id = ?", [g.id]);
      }
    }
    db.run(
      `UPDATE connector_instances SET owner_group_id = NULL
       WHERE owner_group_id IN (SELECT id FROM owner_groups WHERE state = 'inactive')`,
    );
    db.run(
      `INSERT INTO owner_group_state (id, directory_state, reason, synced_at) VALUES (1, 'ready', NULL, ?)
       ON CONFLICT (id) DO UPDATE SET directory_state = 'ready', reason = NULL, synced_at = excluded.synced_at`,
      [at],
    );
  });
}

/** GRA-R8: a directory that failed changes no group and no owner key; only the last result says so. */
export function recordDirectoryFailure(db: SqlDriver, reason: DirectoryFailure): void {
  db.run(
    `INSERT INTO owner_group_state (id, directory_state, reason, synced_at) VALUES (1, 'unavailable', ?, NULL)
     ON CONFLICT (id) DO UPDATE SET directory_state = 'unavailable', reason = excluded.reason`,
    [reason],
  );
}

/**
 * GRA-R10: the owner keys of the sources a lineage names, without repeats: personal first, then the group ids
 * in order. A source that is gone counts for nothing.
 */
export function ownersOfVersions(db: SqlDriver, versions: readonly SourceVersionRef[]): string[] {
  const keys = new Set<string>();
  for (const sourceId of new Set(versions.map((v) => v.sourceId))) {
    const owner = ownerOfSource(db, sourceId);
    if (owner !== undefined) keys.add(owner);
  }
  return [...keys].sort((a, b) =>
    a === PERSONAL_OWNER ? -1 : b === PERSONAL_OWNER ? 1 : a < b ? -1 : a > b ? 1 : 0,
  );
}

/**
 * GRA-R11, D5: the registry with `visible` narrowed to rows whose lineage holds a source of `owner`. The scope
 * verdict runs first and is never widened: a row the registry hides stays hidden, whatever its owner.
 */
export function withOwner(registry: DerivativeRegistry, owner: string): DerivativeRegistry {
  return {
    ...registry,
    visible: (db, refs, purpose) =>
      registry
        .visible(db, refs, purpose)
        .filter((ref) => ownersOfVersions(db, registry.lineage(db, ref)).includes(owner)),
  };
}
