// DBE-C1..C4 (R1..R3, R17): the keyed open of the SQL driver adapter on real files. Strict `it.fails` markers
// (DBE T0 scaffold, ADR 067): DBE-T1 removes them as it makes each criterion pass.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canariesLeft } from "@pki/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DatabaseKeyError, withDatabaseKey } from "../database-key.ts";
import { KEY_A, KEY_B, MARK_A, plainHeaderFiles, treeDigest } from "../dbe.test-support.ts";
import type { SqlDriverOptions } from "../sql-driver.ts";
import { openBetterSqlite3 } from "./better-sqlite3-driver.ts";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-dbe-driver-"));
  path = join(dir, "k.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The `DatabaseKeyError` code a call raises; anything else is named so a failure shows what it was. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof DatabaseKeyError ? error.code : `other: ${String(error)}`;
  }
  return "no error";
}

const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

function keyedWithMarker(file: string, key = KEY_A): void {
  const db = openBetterSqlite3(file, { key });
  db.exec("CREATE VIRTUAL TABLE docs USING fts5(body)");
  db.run("INSERT INTO docs (body) VALUES (?)", [`${MARK_A} body`]);
  db.close();
}

describe("keyed open (DBE-R1..R3)", () => {
  it.fails("DBE-C1 an empty, undefined or short key is refused before any file exists", () => {
    const bad: SqlDriverOptions[] = [
      { key: new Uint8Array(0) },
      { key: undefined } as unknown as SqlDriverOptions, // the property is present, its value is not a key
      { key: new Uint8Array(16) },
    ];
    for (const options of bad) {
      expect(codeOf(() => openBetterSqlite3(path, options))).toBe("key-invalid");
      expect(existsSync(path)).toBe(false);
      expect(readdirSync(dir)).toEqual([]);
    }
    expect(codeOf(() => withDatabaseKey(openBetterSqlite3, new Uint8Array(0)))).toBe("key-invalid");
  });

  it.fails("DBE-C2 a keyed file is not plaintext on disk and answers FTS5 after reopen", () => {
    keyedWithMarker(path);
    expect(readFileSync(path).length).toBeGreaterThan(0);
    expect(plainHeaderFiles(dir)).toEqual([]);
    expect(canariesLeft(dir, [MARK_A])).toEqual([]);
    const again = openBetterSqlite3(path, { key: KEY_A });
    try {
      expect(again.all("SELECT rowid FROM docs WHERE docs MATCH ?", [MARK_A])).toHaveLength(1);
    } finally {
      again.close();
    }
  });

  it.fails(
    "DBE-C3 a wrong key or a plaintext file is refused and nothing is retried without the key",
    () => {
      keyedWithMarker(path);
      const before = treeDigest(dir);
      expect(codeOf(() => openBetterSqlite3(path, { key: KEY_B }))).toBe("key-wrong");
      expect(treeDigest(dir)).toEqual(before);

      const plain = join(dir, "plain.sqlite");
      const db = openBetterSqlite3(plain);
      db.exec("CREATE TABLE t (v TEXT)");
      db.close();
      const plainSha = sha(plain);
      const filesBefore = readdirSync(dir).sort();
      expect(codeOf(() => openBetterSqlite3(plain, { key: KEY_A }))).toBe("not-encrypted");
      expect(sha(plain)).toBe(plainSha);
      expect(readdirSync(dir).sort()).toEqual(filesBefore);
    },
  );

  it.fails("DBE-C4 the rollback journal of a keyed database holds no plaintext", () => {
    keyedWithMarker(path);
    const db = openBetterSqlite3(path, { key: KEY_A });
    try {
      db.transaction(() => {
        db.run("UPDATE docs SET body = ?", ["changed words"]);
        db.run("INSERT INTO docs (body) VALUES (?)", ["more changed words"]);
        // the journal exists while the transaction is open, and nothing in the folder holds the marker
        expect(existsSync(`${path}-journal`)).toBe(true);
        expect(canariesLeft(dir, [MARK_A])).toEqual([]);
      });
    } finally {
      db.close();
    }
  });
});
