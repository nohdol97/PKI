// DBE-R13: every plain canonical-side file of a data folder becomes encrypted before a restore is applied (T2 implements it).
import type { DatabaseKey, MigrationHooks, SqlEngine } from "@pki/storage";

/** `migrated` lists paths relative to the data folder. */
export function encryptPlaintextProfile(input: {
  dataDir: string;
  key: DatabaseKey;
  engine: SqlEngine;
  hooks?: MigrationHooks;
}): { migrated: string[] };
export function encryptPlaintextProfile(): { migrated: string[] } {
  throw new Error("not implemented: DBE-T2");
}
