// Test support of the DBE scaffold (#370) for backend tests: synthetic markers and keys, a byte view of a data
// folder, a key source double and a seeded canonical database. Not product code.
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseKeyRead, DatabaseKeySource } from "@pki/contracts";
import { prepareCanonicalDb, registerConnectorInstance, saveSourceRecord } from "@pki/storage";
import { openBetterSqlite3 } from "@pki/storage/adapters";

/** Synthetic words that share no prefix with each other (FTS5 stores shared prefixes once). */
export const MARK_A = "zqdbealpha7f3a";
export const MARK_B = "kvdbebravo91c2";

export const KEY_A = new Uint8Array(32).fill(0x11);
export const KEY_B = new Uint8Array(32).fill(0x22);

const PLAIN_HEADER = Buffer.from("SQLite format 3\0", "latin1");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

/** Every file under `dir` by relative path, with the SHA-256 of its bytes. */
export function treeDigest(dir: string): Record<string, string> {
  return Object.fromEntries(
    filesUnder(dir).map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync(join(dir, file)))
        .digest("hex"),
    ]),
  );
}

/** The relative paths of the files under `dir` whose first 16 bytes are the plain SQLite header. */
export function plainHeaderFiles(dir: string): string[] {
  return filesUnder(dir).filter((file) => {
    const fd = openSync(join(dir, file), "r");
    try {
      const head = Buffer.alloc(PLAIN_HEADER.length);
      return readSync(fd, head, 0, head.length, 0) === head.length && head.equals(PLAIN_HEADER);
    } finally {
      closeSync(fd);
    }
  });
}

/**
 * A key source that answers `initial`. `"missing-then-create"` starts missing, and its `create()` stores `KEY_A`
 * for every later read. Any other `initial` is never changed by `create()` (an existing key is not replaced).
 */
export function fakeKeySource(
  initial: DatabaseKeyRead | "missing-then-create",
): DatabaseKeySource & { calls: { read: number; create: number } } {
  const calls = { read: 0, create: 0 };
  let current: DatabaseKeyRead = initial === "missing-then-create" ? { state: "missing" } : initial;
  return {
    calls,
    async read() {
      calls.read++;
      return current;
    },
    async create() {
      calls.create++;
      if (initial === "missing-then-create" && current.state === "missing") {
        current = { state: "present", key: KEY_A };
      }
      return current;
    },
  };
}

/** A canonical database at `path` (keyed when `key` is given) with one source whose body holds `marker`; closed again. */
export function seedCanonical(path: string, marker: string, key?: Uint8Array): void {
  const db = openBetterSqlite3(path, key ? { key } : {});
  try {
    prepareCanonicalDb(db);
    registerConnectorInstance(db, "c1", "jsonl-import");
    saveSourceRecord(db, "c1", {
      namespace: "n",
      externalId: "a",
      title: "A",
      body: `${marker} body`,
    });
  } finally {
    db.close();
  }
}
