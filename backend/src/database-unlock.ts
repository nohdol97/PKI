// DBE-R5, R5a, R6: whether this start may open the database, and with which key. Runs before anything else touches
// the data folder: a refused start creates, changes and deletes nothing there.
import type { DatabaseKeySource } from "@pki/contracts";
import type { BuildKind } from "@pki/providers";
import {
  assertDatabaseKey,
  BEFORE_RESTORE_FILE,
  classifyDatabaseFile,
  DatabaseKeyError,
  RESTORE_DIR,
  STAGED_FILE,
  type CopyProtection,
  type DatabaseKey,
  type OpenSqlDriver,
} from "@pki/storage";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANONICAL_DB_FILE, openSqlFile } from "./composition.ts";
import { DatabaseLockedError } from "./database-locked.ts";
import { stagedIsPending } from "./database-migration.ts";

export { DatabaseLockedError, type DatabaseLockedCode } from "./database-locked.ts";

export type ProfileState = "fresh" | "plaintext" | "encrypted";

/**
 * The files that can hold the user's canonical data, relative to the data folder. The staged restore counts only
 * while the marker says `staged`: a staging killed halfway leaves a torn file (and a hot journal) there, and a
 * start must not take it for the user's data (it would read as a wrong key); the next staging or start clears it.
 */
function canonicalSideFiles(dataDir: string): string[] {
  const files = [CANONICAL_DB_FILE, BEFORE_RESTORE_FILE];
  if (stagedIsPending(dataDir)) files.push(join(RESTORE_DIR, STAGED_FILE));
  return files;
}

/** One folder per key check in the OS temp folder: a copy of encrypted bytes, never of the data folder's plain text. */
const PROBE_PREFIX = "pki-dbe-probe-";
/** A probe folder older than this is a left-over of a start that died, not of one running now. */
const STALE_PROBE_MS = 5 * 60_000;

export function profileState(dataDir: string): ProfileState {
  const kinds = canonicalSideFiles(dataDir).map((file) =>
    classifyDatabaseFile(join(dataDir, file)),
  );
  if (kinds.includes("encrypted")) return "encrypted";
  return kinds.includes("plaintext") ? "plaintext" : "fresh";
}

function removeStaleProbes(): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith(PROBE_PREFIX)) continue;
      const folder = join(tmpdir(), name);
      if (Date.now() - statSync(folder).mtimeMs > STALE_PROBE_MS) {
        rmSync(folder, { recursive: true, force: true });
      }
    }
  } catch {
    // a temp folder that cannot be listed leaves its left-overs: nothing of the data folder depends on it
  }
}

/** Reads the schema table of the file at `path` with `key`; throws what the open or the read throws. */
function readSchema(open: OpenSqlDriver, path: string, key: DatabaseKey, readonly: boolean): void {
  const db = open(path, { key, readonly });
  try {
    db.all("SELECT count(*) AS n FROM sqlite_master");
  } finally {
    db.close();
  }
}

/**
 * DBE-R5a: whether `key` opens the encrypted file at `file`, without writing to it or to its journal (a wrong key
 * with a hot journal changes the main file, DBE-F13). A file with a journal is read from copies in the OS temp folder.
 */
function checkKey(open: OpenSqlDriver, file: string, key: DatabaseKey): void {
  const journal = `${file}-journal`;
  const hasJournal = existsSync(journal);
  const scratch = hasJournal ? mkdtempSync(join(tmpdir(), PROBE_PREFIX)) : undefined;
  try {
    let target = file;
    if (scratch !== undefined) {
      // step 1 reads the main file alone
      target = join(scratch, "main.sqlite");
      copyFileSync(file, target);
    }
    try {
      readSchema(open, target, key, true);
    } catch (error) {
      // only a key that does not open the file is decided here; a file with a journal goes on to step 2
      if (error instanceof DatabaseKeyError && error.code === "key-wrong") {
        throw new DatabaseLockedError("db-key-wrong");
      }
      if (scratch === undefined) throw new DatabaseLockedError("db-unreadable");
    }
    if (scratch === undefined) return;
    // step 2: the journal is played back on a copy of the pair, the way the start will play it back
    const pair = join(scratch, "pair");
    mkdirSync(pair);
    copyFileSync(file, join(pair, "main.sqlite"));
    copyFileSync(journal, join(pair, "main.sqlite-journal"));
    try {
      readSchema(open, join(pair, "main.sqlite"), key, false);
    } catch {
      throw new DatabaseLockedError("db-unreadable");
    }
  } catch (error) {
    if (error instanceof DatabaseLockedError) throw error;
    throw new DatabaseLockedError("db-unreadable");
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
}

export async function unlockDatabase(input: {
  dataDir: string;
  keys: DatabaseKeySource | undefined;
  build: BuildKind;
  /** The driver's opener for the key check; the product's by default. */
  open?: OpenSqlDriver;
}): Promise<{ key: CopyProtection; profile: ProfileState; created: boolean }> {
  const { dataDir, keys, build, open = openSqlFile } = input;
  const profile = profileState(dataDir);
  if (keys === undefined) {
    // plain is for a development or test build on a profile without encrypted data (DBE-D6)
    if (build === "production" || profile === "encrypted") {
      throw new DatabaseLockedError("db-key-unavailable");
    }
    return { key: "plaintext", profile, created: false };
  }
  let read = await keys.read();
  let created = false;
  if (read.state === "missing" && profile !== "encrypted") {
    // a profile with encrypted data never gets a new key: the old data would become unreadable unseen (DBE-D4)
    read = await keys.create();
    created = true;
    if (read.state !== "present") throw new DatabaseLockedError("db-key-unavailable");
  }
  if (read.state === "missing") throw new DatabaseLockedError("db-key-missing");
  if (read.state === "unavailable") throw new DatabaseLockedError("db-key-unavailable");
  const key = read.key;
  try {
    assertDatabaseKey(key);
  } catch {
    throw new DatabaseLockedError("db-key-unavailable");
  }
  if (profile === "encrypted") {
    removeStaleProbes();
    for (const file of canonicalSideFiles(dataDir)) {
      const path = join(dataDir, file);
      if (classifyDatabaseFile(path) === "encrypted") checkKey(open, path, key);
    }
  }
  return { key, profile, created };
}
