// DBE-C17 (R16): the previous copy a restore keeps is judged by the keyed opener, not by the plain header.
// Real files in a temp directory.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BEFORE_RESTORE_FILE,
  RESTORE_DIR,
  RESTORE_PENDING_SETTING,
  STAGED_FILE,
  migrations,
  readPending,
  searchKeyword,
  writePending,
  writeSetting,
  withDatabaseKey,
  type RestoreSummary,
} from "@pki/storage";
import { openBetterSqlite3 } from "@pki/storage/adapters";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEY_A, MARK_A, MARK_B, seedCanonical, treeDigest } from "./dbe.test-support.ts";
import { RestoreStateError, applyPendingRestore, rollbackRestore } from "./restore-boot.ts";

let root: string;
let data: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-restore-"));
  data = join(root, "data");
  mkdirSync(join(data, RESTORE_DIR), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const NOW = "2026-12-01T03:00:00.000Z";
const SUMMARY: RestoreSummary = {
  backupId: "00000000-0000-4000-8000-000000000002",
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

/** How many documents a keyed read of `file` finds for `marker`. */
function found(file: string, marker: string): number {
  const db = openBetterSqlite3(file, { key: KEY_A });
  try {
    return searchKeyword(db, marker).length;
  } finally {
    db.close();
  }
}

/** The code of the `RestoreStateError` a call throws; anything else is named. */
function stateCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof RestoreStateError ? error.code : `other: ${String(error)}`;
  }
  return "no error";
}

describe("restore swap on a keyed profile (DBE-R16)", () => {
  it("DBE-C17 the previous copy is judged by the keyed opener, not by the plaintext header", () => {
    const open = withDatabaseKey(openBetterSqlite3, KEY_A);
    const live = join(data, "pki.sqlite");

    // a keyed profile holding P, with a keyed restore staged that holds Q: apply it, then undo it
    seedCanonical(live, MARK_A, KEY_A);
    const stage = join(root, "stage.sqlite");
    seedCanonical(stage, MARK_B, KEY_A);
    const staged = openBetterSqlite3(stage, { key: KEY_A });
    writeSetting(staged, RESTORE_PENDING_SETTING, JSON.stringify(SUMMARY));
    staged.close();
    copyFileSync(stage, join(data, RESTORE_DIR, STAGED_FILE));
    writePending(data, { state: "staged", ...SUMMARY });

    const run = applyPendingRestore(data, open);
    expect(run.applied).toBe(true);
    expect(found(live, MARK_B)).toBe(1);
    rollbackRestore(run);
    expect(found(live, MARK_A)).toBe(1);
    expect(found(live, MARK_B)).toBe(0);
    expect(readPending(data)).toMatchObject({ state: "failed" });

    // a plain previous copy cannot be put back by the keyed opener: the start stops, the live file stays
    const other = join(root, "other");
    mkdirSync(join(other, RESTORE_DIR), { recursive: true });
    seedCanonical(join(other, "pki.sqlite"), MARK_B, KEY_A);
    seedCanonical(join(other, BEFORE_RESTORE_FILE), MARK_A); // plain: the previous version's file
    writePending(other, { state: "rolling-back", code: "start-failed" });
    const before = treeDigest(other);
    expect(stateCode(() => applyPendingRestore(other, open))).toBe("restore-previous-unverified");
    expect(treeDigest(other)["pki.sqlite"]).toBe(before["pki.sqlite"]);
  });

  it("DBE-C17b an empty previous copy cannot stand in for the live file", () => {
    // a zero-byte file opens as an empty database under the plain opener (a start with no key), so the open alone would accept it
    const open = openBetterSqlite3;
    mkdirSync(join(data, RESTORE_DIR), { recursive: true });
    seedCanonical(join(data, "pki.sqlite"), MARK_B);
    writeFileSync(join(data, BEFORE_RESTORE_FILE), "");
    writePending(data, { state: "rolling-back", code: "start-failed" });
    const before = treeDigest(data);
    expect(stateCode(() => applyPendingRestore(data, open))).toBe("restore-previous-unverified");
    expect(treeDigest(data)["pki.sqlite"]).toBe(before["pki.sqlite"]);
  });
});
