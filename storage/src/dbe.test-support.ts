// Test support of the DBE scaffold (#370): synthetic markers and keys, a byte view of a folder, and an engine
// that reports each `exportCopy`. Not product code.
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { openBetterSqlite3 } from "./adapters/better-sqlite3-driver.ts";
import { prepareCanonicalDb } from "./identity.ts";
import { registerConnectorInstance, saveSourceRecord } from "./sources.ts";
import type { DatabaseKey, SqlEngine } from "./sql-driver.ts";

/** Synthetic words that share no prefix with each other (FTS5 stores shared prefixes once). */
export const MARK_A = "zqdbealpha7f3a";
export const MARK_B = "kvdbebravo91c2";

export const KEY_A: DatabaseKey = new Uint8Array(32).fill(0x11);
export const KEY_B: DatabaseKey = new Uint8Array(32).fill(0x22);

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

/** An engine that behaves as `engine` and calls `onExport(targetPath)` after each `exportCopy` has returned. */
export function spyEngine(engine: SqlEngine, onExport: (targetPath: string) => void): SqlEngine {
  return {
    open: engine.open,
    openBytes: (bytes) => engine.openBytes(bytes),
    exportCopy(source, targetPath, protection) {
      engine.exportCopy(source, targetPath, protection);
      onExport(targetPath);
    },
  };
}

/** A canonical database at `path` (keyed when `key` is given) with one source whose body holds `marker`; closed again. */
export function seedCanonical(path: string, marker: string, key?: DatabaseKey): void {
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
    saveSourceRecord(db, "c1", {
      namespace: "n",
      externalId: "b",
      title: "B",
      body: "second plain body",
    });
  } finally {
    db.close();
  }
}

/** A prepared canonical database with no source at `path` (keyed when `key` is given): a profile that has not imported yet. */
export function emptyCanonical(path: string, key?: DatabaseKey): void {
  const db = openBetterSqlite3(path, key ? { key } : {});
  try {
    prepareCanonicalDb(db);
  } finally {
    db.close();
  }
}
