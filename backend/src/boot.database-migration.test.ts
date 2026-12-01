// DBE-C13 (R13): a restore a previous version left pending is migrated to encryption first, then applied. The
// legacy state is built by hand from plain files, as the previous version left it. The real `bootBackend` on
// real files.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BEFORE_RESTORE_FILE,
  RESTORE_DIR,
  RESTORE_PENDING_SETTING,
  STAGED_FILE,
  migrations,
  searchKeyword,
  writePending,
  writeSetting,
  type RestoreSummary,
} from "@pki/storage";
import { openBetterSqlite3 } from "@pki/storage/adapters";
import { canariesLeft } from "@pki/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootBackend } from "./boot.ts";
import {
  KEY_A,
  MARK_A,
  MARK_B,
  fakeKeySource,
  plainHeaderFiles,
  seedCanonical,
} from "./dbe.test-support.ts";
import { NO_SECRET_STORE } from "./secret-sources.ts";

let root: string;
let data: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-migration-boot-"));
  data = join(root, "data");
  mkdirSync(join(data, RESTORE_DIR), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const NOW = "2026-12-01T03:00:00.000Z";
const SUMMARY: RestoreSummary = {
  backupId: "00000000-0000-4000-8000-000000000001",
  backupCreatedAt: NOW,
  stagedAt: NOW,
  backupSchemaVersion: migrations.length,
  counts: {
    sources: 1,
    sourceVersions: 1,
    items: 0,
    facts: 0,
    relations: 0,
    evidence: 0,
    openJobs: 0,
    schedules: 0,
    feedback: 0,
    tombstones: 0,
  },
  embeddingSpace: null,
};

/** How many documents a keyed read of the canonical file finds for `marker`. */
function found(marker: string): number {
  const db = openBetterSqlite3(join(data, "pki.sqlite"), { key: KEY_A });
  try {
    return searchKeyword(db, marker).length;
  } finally {
    db.close();
  }
}

/** The previous version's state: a plain canonical file (marker A), a plain staged copy (marker B) carrying the
 * mark a restore carries, and the marker file saying `staged`. */
function stagePreviousVersionRestore(): void {
  seedCanonical(join(data, "pki.sqlite"), MARK_A);
  const stage = join(root, "stage.sqlite");
  seedCanonical(stage, MARK_B);
  const staged = openBetterSqlite3(stage);
  writeSetting(staged, RESTORE_PENDING_SETTING, JSON.stringify(SUMMARY));
  staged.close();
  copyFileSync(stage, join(data, RESTORE_DIR, STAGED_FILE));
  writePending(data, { state: "staged", ...SUMMARY });
}

/** A crash image: the canonical file and its rollback journal as they are in the middle of a write that spilled. */
function leaveHotJournal(): void {
  const live = join(data, "pki.sqlite");
  const writer = openBetterSqlite3(live);
  writer.exec("CREATE TABLE zz (v BLOB)");
  for (let i = 0; i < 50; i++) writer.run("INSERT INTO zz (v) VALUES (?)", [Buffer.alloc(8000, 1)]);
  writer.exec("PRAGMA cache_size = 10");
  writer.exec("BEGIN");
  writer.exec("UPDATE zz SET v = zeroblob(8000)");
  copyFileSync(live, join(root, "hot.sqlite"));
  copyFileSync(`${live}-journal`, join(root, "hot.sqlite-journal"));
  writer.exec("ROLLBACK");
  writer.close();
  copyFileSync(join(root, "hot.sqlite"), live);
  copyFileSync(join(root, "hot.sqlite-journal"), `${live}-journal`);
}

describe("start order (DBE-R13)", () => {
  it("DBE-C13 a restore left pending by a previous version is migrated, then applied", async () => {
    stagePreviousVersionRestore();

    const booted = await bootBackend({
      dataDir: data,
      token: "m".repeat(43),
      allowedOrigins: [],
      secrets: NO_SECRET_STORE,
      databaseKey: fakeKeySource("missing-then-create"),
    });
    await booted.server.close();
    booted.db.close();

    expect(found(MARK_B)).toBe(1);
    expect(found(MARK_A)).toBe(0);
    expect(existsSync(join(data, BEFORE_RESTORE_FILE))).toBe(false);
    expect(plainHeaderFiles(data)).toEqual([]);
    expect(canariesLeft(data, [MARK_A, MARK_B])).toEqual([]);
  });

  it("DBE-C13b a plain file with an unfinished journal and a pending restore: the journal is settled in plain first", async () => {
    stagePreviousVersionRestore();
    leaveHotJournal();
    const booted = await bootBackend({
      dataDir: data,
      token: "m".repeat(43),
      allowedOrigins: [],
      secrets: NO_SECRET_STORE,
      databaseKey: fakeKeySource("missing-then-create"),
    });
    await booted.server.close();
    booted.db.close();
    expect(found(MARK_B)).toBe(1);
    expect(existsSync(join(data, "pki.sqlite-journal"))).toBe(false);
    expect(plainHeaderFiles(data)).toEqual([]);
  });
});
