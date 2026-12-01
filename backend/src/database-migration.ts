// DBE-R13: every plain canonical-side file of a data folder becomes encrypted before a restore is applied.
import {
  BEFORE_RESTORE_FILE,
  MigrationError,
  RESTORE_DIR,
  STAGED_FILE,
  encryptPlaintextFile,
  readPending,
  type DatabaseKey,
  type MigrationHooks,
  type SqlEngine,
} from "@pki/storage";
import { join } from "node:path";
import { CANONICAL_DB_FILE } from "./composition.ts";

/** A plain file could not be made encrypted and was left as it was: the start is refused (DBE-R12). */
export class DatabaseMigrationError extends Error {
  readonly code = "db-migration-failed";
  constructor(options?: ErrorOptions) {
    super("db-migration-failed", options);
    this.name = "DatabaseMigrationError";
  }
}

/** The staged copy counts only while the marker says `staged`; an unreadable marker is the restore code's to refuse. */
export function stagedIsPending(dataDir: string): boolean {
  try {
    return readPending(dataDir)?.state === "staged";
  } catch {
    return false;
  }
}

/** `migrated` lists paths relative to the data folder. */
export function encryptPlaintextProfile(input: {
  dataDir: string;
  key: DatabaseKey;
  engine: SqlEngine;
  hooks?: MigrationHooks;
}): { migrated: string[] } {
  const { dataDir, key, engine, hooks } = input;
  const files = [CANONICAL_DB_FILE, BEFORE_RESTORE_FILE];
  if (stagedIsPending(dataDir)) files.push(join(RESTORE_DIR, STAGED_FILE));
  const migrated: string[] = [];
  for (const file of files) {
    try {
      const done = encryptPlaintextFile({
        path: join(dataDir, file),
        key,
        engine,
        ...(hooks ? { hooks } : {}),
      });
      if (done === "encrypted") migrated.push(file);
    } catch (error) {
      if (error instanceof MigrationError) throw new DatabaseMigrationError({ cause: error });
      throw error;
    }
  }
  return { migrated };
}
