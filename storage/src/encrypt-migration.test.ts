// DBE-C9..C12 (R10..R12): one plain database file becomes an encrypted one through a work file and one rename.
// Real files, the real driver adapter.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canariesLeft } from "@pki/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { betterSqlite3Engine } from "./adapters/better-sqlite3-engine.ts";
import { openBetterSqlite3 } from "./adapters/better-sqlite3-driver.ts";
import { classifyDatabaseFile } from "./database-encryption.ts";
import { KEY_A, MARK_A, seedCanonical, spyEngine } from "./dbe.test-support.ts";
import {
  ENCRYPTING_SUFFIX,
  MigrationCrash,
  MigrationError,
  encryptPlaintextFile,
  type MigrationHooks,
} from "./encrypt-migration.ts";
import { searchKeyword } from "./keyword-search.ts";
import type { SqlEngine } from "./sql-driver.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-dbe-migrate-"));
  path = join(dir, "pki.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const migrate = (hooks?: MigrationHooks, engine = betterSqlite3Engine) =>
  encryptPlaintextFile({ path, key: KEY_A, engine, ...(hooks ? { hooks } : {}) });

/** How many documents a keyed read of `file` finds for `marker`. */
function found(file: string, marker: string): number {
  const db = openBetterSqlite3(file, { key: KEY_A });
  try {
    return searchKeyword(db, marker).length;
  } finally {
    db.close();
  }
}

/** The engine with a copy that lost one row, so verification fails (DBE-R11). */
const lossyEngine = () =>
  spyEngine(betterSqlite3Engine, (copy) => {
    const db = openBetterSqlite3(copy, { key: KEY_A });
    try {
      db.run("DELETE FROM source_versions WHERE id = (SELECT min(id) FROM source_versions)");
    } finally {
      db.close();
    }
  });

/** The `MigrationError` code a migration through `engine` throws, or what else happened. */
function migrationErrorCode(engine: SqlEngine): string {
  try {
    migrate(undefined, engine);
    return "no error";
  } catch (error) {
    return error instanceof MigrationError ? error.code : `other: ${String(error)}`;
  }
}

describe("encryptPlaintextFile (DBE-R10..R12)", () => {
  it("DBE-C9 a plaintext database becomes an encrypted one that still finds its documents", () => {
    seedCanonical(path, MARK_A);
    expect(canariesLeft(dir, [MARK_A])).toEqual([MARK_A]); // the precondition: the marker is on disk in plain
    expect(migrate()).toBe("encrypted");
    expect(classifyDatabaseFile(path)).toBe("encrypted");
    expect(found(path, MARK_A)).toBe(1);
    expect(existsSync(`${path}${ENCRYPTING_SUFFIX}`)).toBe(false);
    expect(canariesLeft(dir, [MARK_A])).toEqual([]);
    expect(migrate()).toBe("already");
  });

  it("DBE-C10 a start cut off before the swap leaves the original and the next one finishes", () => {
    seedCanonical(path, MARK_A);
    const original = sha(path);
    for (const step of ["copied", "verified"] as const) {
      expect(() => migrate({ crashAfter: step })).toThrow(MigrationCrash);
      expect(sha(path)).toBe(original);
      for (const work of [`${path}${ENCRYPTING_SUFFIX}`, `${path}${ENCRYPTING_SUFFIX}-journal`]) {
        if (existsSync(work)) expect(readFileSync(work).includes(MARK_A), work).toBe(false);
      }
    }
    expect(migrate()).toBe("encrypted");
    expect(found(path, MARK_A)).toBe(1);
  });

  it("DBE-C11 a copy that differs is discarded and the original kept", () => {
    seedCanonical(path, MARK_A);
    const original = sha(path);
    expect(migrationErrorCode(lossyEngine())).toBe("verify-failed");
    expect(sha(path)).toBe(original);
    expect(existsSync(`${path}${ENCRYPTING_SUFFIX}`)).toBe(false);
  });

  it("DBE-C11 the work file's connection is closed before the work file is removed", () => {
    // Windows refuses to delete a file a connection still holds (EPERM), so the order is the behaviour
    seedCanonical(path, MARK_A);
    const work = `${path}${ENCRYPTING_SUFFIX}`;
    const workClosedWhileOnDisk: boolean[] = [];
    const lossy = lossyEngine();
    const recording: SqlEngine = {
      ...lossy,
      open(file, options) {
        const db = lossy.open(file, options);
        if (file !== work) return db;
        return {
          ...db,
          exec: (sql) => db.exec(sql),
          run: (sql, params) => db.run(sql, params),
          all: (sql, params) => db.all(sql, params),
          transaction: (fn, opts) => db.transaction(fn, opts),
          close() {
            workClosedWhileOnDisk.push(existsSync(work));
            db.close();
          },
        };
      },
    };
    expect(migrationErrorCode(recording)).toBe("verify-failed");
    expect(workClosedWhileOnDisk).toEqual([true]);
    expect(existsSync(work)).toBe(false);
  });

  it("DBE-C12 a hot journal is rolled back in plaintext before the copy", () => {
    // a crash image: the file and its rollback journal as they are in the middle of a write that spilled
    const writer = openBetterSqlite3(path);
    writer.exec("CREATE TABLE zz (v BLOB)");
    for (let i = 0; i < 50; i++) {
      writer.run("INSERT INTO zz (v) VALUES (?)", [Buffer.alloc(8000, 1)]);
    }
    writer.exec("PRAGMA cache_size = 10");
    writer.exec("BEGIN");
    writer.exec("UPDATE zz SET v = zeroblob(8000)");
    const image = join(dir, "image");
    mkdirSync(image);
    copyFileSync(path, join(image, "hot.sqlite"));
    copyFileSync(`${path}-journal`, join(image, "hot.sqlite-journal"));
    writer.exec("ROLLBACK");
    writer.close();
    copyFileSync(join(image, "hot.sqlite"), path);
    copyFileSync(join(image, "hot.sqlite-journal"), `${path}-journal`);
    rmSync(image, { recursive: true });

    expect(migrate()).toBe("encrypted");
    expect(existsSync(`${path}-journal`)).toBe(false);
    expect(classifyDatabaseFile(path)).toBe("encrypted");
    const db = openBetterSqlite3(path, { key: KEY_A });
    try {
      expect(db.all("SELECT count(*) AS n FROM zz WHERE v = ?", [Buffer.alloc(8000, 1)])).toEqual([
        { n: 50 },
      ]);
      expect(db.all("SELECT count(*) AS n FROM zz WHERE v = zeroblob(8000)")).toEqual([{ n: 0 }]);
    } finally {
      db.close();
    }
  });
});
