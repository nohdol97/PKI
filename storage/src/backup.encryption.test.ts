// DBE-C14..C16 (R14, R15, R17): backup format 2 and the restore staging on keyed profiles, with no plaintext
// left on disk at any point. Real files; the engine is the real adapter's, watched at each `exportCopy`.
//
// C14's fixture `fixtures/backup/pki-backup-v1.pkibak` is a real format 1 backup made by the code BEFORE DBE:
//   base commit 76a0c56ef26a2855152f702435ad961617d392de, `createBackup` of storage/src/backup.ts with the
//   adapter `openBetterSqlite3`, passphrase "dbe-fixture-passphrase", scrypt { N: 1024, r: 8, p: 1 }, created
//   at 2026-12-01T00:00:00.000Z, from a canonical database prepared by `prepareCanonicalDb` that holds one
//   source (connector "c1", namespace "n", externalId "a", title "Fixture") whose body is
//   "synthetic zqdbealpha7f3a body". Synthetic data only.
//
// Strict `it.fails` markers (DBE T0 scaffold, ADR 067): DBE-T3 removes them.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { canariesLeft } from "@pki/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { betterSqlite3Engine } from "./adapters/better-sqlite3-engine.ts";
import { openBetterSqlite3 } from "./adapters/better-sqlite3-driver.ts";
import {
  BACKUP_TMP_DIR,
  RESTORE_DIR,
  STAGED_FILE,
  createBackup,
  readBackupManifest,
  stageRestore,
} from "./backup.ts";
import { readBackupHeader } from "./backup-file.ts";
import { classifyDatabaseFile } from "./database-encryption.ts";
import { DatabaseKeyError } from "./database-key.ts";
import {
  KEY_A,
  KEY_B,
  MARK_A,
  emptyCanonical,
  plainHeaderFiles,
  seedCanonical,
  spyEngine,
} from "./dbe.test-support.ts";
import { searchKeyword } from "./keyword-search.ts";
import type { DatabaseKey } from "./sql-driver.ts";

const FIXTURE = resolve(import.meta.dirname, "../../fixtures/backup/pki-backup-v1.pkibak");
const FIXTURE_PASSPHRASE = "dbe-fixture-passphrase";
const PASSPHRASE = "correct horse battery staple";
const FAST = { N: 1024, r: 8, p: 1 };
const NOW = new Date("2026-12-01T01:02:03.000Z");

let root: string;
let data: string;
let folder: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-backup-"));
  data = join(root, "data");
  folder = join(root, "backups");
  mkdirSync(data);
  mkdirSync(folder);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const stagedFile = (dataDir: string) => join(dataDir, RESTORE_DIR, STAGED_FILE);

/** How many documents a keyed read of `file` finds for `marker`. */
function found(file: string, key: DatabaseKey, marker: string): number {
  const db = openBetterSqlite3(file, { key });
  try {
    return searchKeyword(db, marker).length;
  } finally {
    db.close();
  }
}

describe("backup and restore on keyed profiles (DBE-R14..R17)", () => {
  it.fails(
    "DBE-C14 a format 1 backup restores onto a keyed profile without plaintext on disk",
    () => {
      emptyCanonical(join(data, "pki.sqlite"), KEY_B);
      const live = openBetterSqlite3(join(data, "pki.sqlite"), { key: KEY_B });
      const scans: { plain: string[]; markers: string[] }[] = [];
      const engine = spyEngine(betterSqlite3Engine, () =>
        scans.push({ plain: plainHeaderFiles(data), markers: canariesLeft(data, [MARK_A]) }),
      );
      try {
        const result = stageRestore({
          db: live,
          engine,
          key: KEY_B,
          dataDir: data,
          file: FIXTURE,
          passphrase: FIXTURE_PASSPHRASE,
          confirmBackupId: readBackupManifest(FIXTURE, FIXTURE_PASSPHRASE).backupId,
          now: NOW,
        });
        expect(result.status).toBe("staged");
      } finally {
        live.close();
      }
      expect(found(stagedFile(data), KEY_B, MARK_A)).toBe(1);
      expect(scans.length).toBeGreaterThan(0);
      for (const scan of scans) expect(scan).toEqual({ plain: [], markers: [] });
      expect(plainHeaderFiles(data)).toEqual([]);
      expect(canariesLeft(data, [MARK_A])).toEqual([]);
    },
  );

  it.fails("DBE-C15 a new backup restores onto another profile with the passphrase alone", () => {
    const dataB = join(root, "data-b");
    mkdirSync(dataB);
    seedCanonical(join(data, "pki.sqlite"), MARK_A, KEY_A);
    const a = openBetterSqlite3(join(data, "pki.sqlite"), { key: KEY_A });
    let file: string;
    try {
      const made = createBackup({
        db: a,
        engine: betterSqlite3Engine,
        dataDir: data,
        folder,
        passphrase: PASSPHRASE,
        now: NOW,
        embeddingSpace: null,
        vectorIndexSeq: null,
        scrypt: FAST,
      });
      file = join(folder, made.fileName);
      expect(readBackupHeader(file).format).toBe(2);
    } finally {
      a.close();
    }

    emptyCanonical(join(dataB, "pki.sqlite"), KEY_B); // another profile, another key
    const b = openBetterSqlite3(join(dataB, "pki.sqlite"), { key: KEY_B });
    try {
      const result = stageRestore({
        db: b,
        engine: betterSqlite3Engine,
        key: KEY_B,
        dataDir: dataB,
        file,
        passphrase: PASSPHRASE,
        confirmBackupId: readBackupManifest(file, PASSPHRASE).backupId,
        now: NOW,
      });
      expect(result.status).toBe("staged");
    } finally {
      b.close();
    }
    expect(found(stagedFile(dataB), KEY_B, MARK_A)).toBe(1);
    let code: string;
    try {
      openBetterSqlite3(stagedFile(dataB), { key: KEY_A }).close();
      code = "no error";
    } catch (error) {
      code = error instanceof DatabaseKeyError ? error.code : `other: ${String(error)}`;
    }
    expect(code).toBe("key-wrong");
  });

  it.fails("DBE-C16 a backup leaves no plaintext snapshot during or after", () => {
    seedCanonical(join(data, "pki.sqlite"), MARK_A, KEY_A);
    const live = openBetterSqlite3(join(data, "pki.sqlite"), { key: KEY_A });
    const tmp = join(data, BACKUP_TMP_DIR);
    const seen: { files: number; kinds: string[]; markers: string[] }[] = [];
    const engine = spyEngine(betterSqlite3Engine, () => {
      const files = readdirSync(tmp);
      seen.push({
        files: files.length,
        kinds: files.map((name) => classifyDatabaseFile(join(tmp, name))),
        markers: canariesLeft(tmp, [MARK_A]),
      });
    });
    try {
      createBackup({
        db: live,
        engine,
        dataDir: data,
        folder,
        passphrase: PASSPHRASE,
        now: NOW,
        embeddingSpace: null,
        vectorIndexSeq: null,
        scrypt: FAST,
      });
    } finally {
      live.close();
    }
    expect(seen).toEqual([{ files: 1, kinds: ["encrypted"], markers: [] }]);
    expect(existsSync(tmp) ? readdirSync(tmp) : []).toEqual([]);
    expect(canariesLeft(folder, [MARK_A])).toEqual([]);
    expect(canariesLeft(data, [MARK_A])).toEqual([]);
  });
});
