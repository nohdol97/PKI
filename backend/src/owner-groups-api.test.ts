// GRA-C2, C4, C5 (R2 to R9): the owner-group management API over a real canonical database. A group
// counts and lists only the originals the `display` read shows (`visible`); the directory's answers are
// taken whole or not at all; an owner key is a label and never hides an original (GRA-D2).
import { createProductRegistry } from "@pki/knowledge-engine";
import {
  createDerivativeRegistry,
  defaultScopePolicy,
  registerConnectorInstance,
  saveSourceRecord,
  type DerivativeRegistry,
  type ScopePolicy,
  type SqlDriver,
} from "@pki/storage";
import { dirTemplate } from "@pki/testkit";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openCanonicalDb } from "./composition.ts";
import { createOwnerGroupsApi, syncOwnerGroupDirectory } from "./owner-groups-api.ts";
import type { OwnerGroupDirectory } from "./site-registration.ts";

const seedDataDir = dirTemplate((path) => openCanonicalDb(path).close());
const NOW = () => "2026-12-07T00:00:00.000Z";

let dir: string;
let db: SqlDriver;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-owner-groups-"));
  seedDataDir(dir);
  db = openCanonicalDb(dir);
  registerConnectorInstance(db, "c", "test-fixtures");
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A policy that refuses the scope "secret" and allows the rest. */
const refusing: ScopePolicy = {
  ...defaultScopePolicy,
  allows: (scopes) => !scopes.some((s) => s?.includes("secret")),
};
const registryOf = (policy: ScopePolicy): DerivativeRegistry =>
  createDerivativeRegistry({
    kinds: createProductRegistry({ policy: defaultScopePolicy }).kinds,
    policy,
  });

/** Saves an original and returns the number the Sources list shows for it (its latest version). */
function source(externalId: string, accessScope: string[] | null = null): number {
  const saved = saveSourceRecord(db, "c", {
    externalId,
    title: `제목 ${externalId}`,
    body: "합성 본문",
    accessScope,
  });
  if (saved.status !== "created") throw new Error(saved.status);
  return db.all("SELECT max(id) AS id FROM source_versions WHERE source_id = ?", [
    saved.sourceId,
  ])[0]?.id as number;
}
const versionsOf = () => db.all("SELECT source_id, version FROM source_versions ORDER BY id");
const sourceCount = () => db.all("SELECT count(*) AS n FROM sources")[0]?.n;

describe("local groups (GRA-C2)", () => {
  it("GRA-C2: a group of two originals counts 2; removing it reverts both, nothing else changes", () => {
    const api = createOwnerGroupsApi({ db, registry: registryOf(defaultScopePolicy), now: NOW });
    const made = api.create({ name: " 합성 팀 " });
    if ("error" in made) throw new Error(made.error);
    const ids = [source("a"), source("b")];
    expect(api.assign({ sourceIds: ids, owner: made.id })).toEqual({ assigned: 2 });
    const listed = api.list();
    expect(listed.groups).toEqual([
      { id: made.id, name: "합성 팀", origin: "local", state: "active", sources: 2 },
    ]);
    expect(listed.personalSources).toBe(0);
    const versions = versionsOf();
    expect(api.remove({ id: made.id })).toEqual({ reverted: 2 });
    expect(api.list().groups).toEqual([]);
    expect(api.list().personalSources).toBe(2);
    expect(sourceCount()).toBe(2);
    expect(versionsOf()).toEqual(versions);
    expect(api.sources({ owner: "personal" }).sources).toHaveLength(2);
  });

  it("refuses an invalid or taken name and an unknown group", () => {
    const api = createOwnerGroupsApi({ db, registry: registryOf(defaultScopePolicy), now: NOW });
    expect(api.create({ name: "   " })).toEqual({ error: "name-invalid" });
    expect(api.create({ name: "x".repeat(81) })).toEqual({ error: "name-invalid" });
    expect(api.create({ name: "팀" })).toHaveProperty("id");
    expect(api.create({ name: "팀" })).toEqual({ error: "name-taken" });
    expect(api.assign({ sourceIds: [1], owner: "local:none" })).toEqual({
      error: "group-unknown",
    });
  });
});

describe("the directory (GRA-C4)", () => {
  const directoryOf = (answers: (() => unknown)[]): OwnerGroupDirectory => ({
    memberships: async () => answers.shift()?.() as never,
  });
  const two = () => [
    { id: "g1", name: "합성 하나" },
    { id: "g2", name: "합성 둘" },
  ];

  it("GRA-C4: two site groups, a vanished one becomes inactive but keeps its originals, a failure changes nothing", async () => {
    const directory = directoryOf([
      two,
      () => [{ id: "g1", name: "합성 하나" }],
      () => {
        throw new Error("down");
      },
    ]);
    const api = createOwnerGroupsApi({
      db,
      registry: registryOf(defaultScopePolicy),
      directory,
      now: NOW,
    });
    await syncOwnerGroupDirectory(db, directory, NOW);
    const first = api.list();
    expect(first.directory).toEqual({ state: "ready", syncedAt: NOW() });
    expect(first.groups.map((g) => [g.id, g.state]).sort()).toEqual([
      ["site:g1", "active"],
      ["site:g2", "active"],
    ]);
    expect(api.create({ name: "로컬" })).toEqual({ error: "site-managed" });
    expect(api.rename({ id: "site:g1", name: "다른 이름" })).toEqual({ error: "site-managed" });
    expect(api.remove({ id: "site:g1" })).toEqual({ error: "site-managed" });

    const kept = source("kept");
    expect(api.assign({ sourceIds: [kept], owner: "site:g2" })).toEqual({ assigned: 1 });
    const second = await api.refresh();
    expect(second.groups.map((g) => [g.id, g.state, g.sources]).sort()).toEqual([
      ["site:g1", "active", 0],
      ["site:g2", "inactive", 1],
    ]);
    expect(api.sources({ owner: "site:g2" }).sources).toHaveLength(1);
    expect(api.assign({ sourceIds: [kept], owner: "site:g2" })).toEqual({
      error: "group-inactive",
    });
    const before = api.list().groups;
    const failed = await api.refresh();
    expect(failed.directory).toEqual({
      state: "unavailable",
      reason: "directory-failed",
      syncedAt: NOW(),
    });
    expect(failed.groups).toEqual(before);
  });

  it("a malformed answer is directory-invalid as a whole", async () => {
    const bad = [
      [
        { id: "g1", name: "ok" },
        { id: "bad id", name: "x" },
      ],
      [{ id: "g1", name: "" }],
      [
        { id: "g1", name: "a" },
        { id: "g1", name: "b" },
      ],
      "not a list",
    ];
    for (const answer of bad) {
      const directory = directoryOf([() => answer]);
      const api = createOwnerGroupsApi({
        db,
        registry: registryOf(defaultScopePolicy),
        directory,
        now: NOW,
      });
      const result = await api.refresh();
      expect(result.directory).toMatchObject({
        state: "unavailable",
        reason: "directory-invalid",
      });
      expect(result.groups).toEqual([]);
    }
  });
});

describe("a refused original is not counted, listed or movable (GRA-C5)", () => {
  it("GRA-C5: the group's count and list omit the original the scope policy refuses, and assign skips it", () => {
    const api = createOwnerGroupsApi({ db, registry: registryOf(refusing), now: NOW });
    const made = api.create({ name: "합성 팀" });
    if ("error" in made) throw new Error(made.error);
    const open = source("open");
    const hidden = source("hidden", ["secret"]);
    // the hidden one was put in the group while it could be seen (or by another path): set directly
    db.run(
      "UPDATE sources SET owner_group_id = ? WHERE id = (SELECT source_id FROM source_versions WHERE id = ?)",
      [made.id, hidden],
    );
    expect(api.assign({ sourceIds: [open], owner: made.id })).toEqual({ assigned: 1 });
    const listed = api.list();
    expect(listed.groups[0]?.sources).toBe(1);
    expect(listed.personalSources).toBe(0);
    expect(api.sources({ owner: made.id }).sources.map((s) => s.id)).toEqual([open]);
    expect(api.assign({ sourceIds: [hidden], owner: "personal" })).toEqual({ assigned: 0 });
    expect(
      db.all(
        "SELECT owner_group_id AS o FROM sources WHERE id = (SELECT source_id FROM source_versions WHERE id = ?)",
        [hidden],
      ),
    ).toEqual([{ o: made.id }]);
    // removing reverts every row but answers only what is shown: one open original, one refused
    expect(api.remove({ id: made.id })).toEqual({ reverted: 1 });
    expect(db.all("SELECT COUNT(*) AS n FROM sources WHERE owner_group_id IS NOT NULL")).toEqual([
      { n: 0 },
    ]);
  });
});
