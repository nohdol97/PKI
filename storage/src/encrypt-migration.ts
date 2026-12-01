// DBE-R10..R12: one plain database file becomes an encrypted one, through a work file and one rename (T2 implements it).
import type { DatabaseKey, SqlEngine } from "./sql-driver.ts";

export const ENCRYPTING_SUFFIX = ".encrypting";

export type MigrationStep = "journal-settled" | "copied" | "verified" | "swapped";

export class MigrationCrash extends Error {
  readonly step: MigrationStep;
  constructor(step: MigrationStep) {
    super(`migration-crash:${step}`);
    this.name = "MigrationCrash";
    this.step = step;
  }
}

export type MigrationErrorCode = "copy-failed" | "verify-failed" | "journal-left";

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  constructor(code: MigrationErrorCode) {
    super(code);
    this.name = "MigrationError";
    this.code = code;
  }
}

/** Tests only; the product never passes it. */
export interface MigrationHooks {
  crashAfter?: MigrationStep;
}

/** `already`: the file is absent or not plain. */
export function encryptPlaintextFile(input: {
  path: string;
  key: DatabaseKey;
  engine: SqlEngine;
  hooks?: MigrationHooks;
}): "encrypted" | "already";
export function encryptPlaintextFile(): "encrypted" | "already" {
  throw new Error("not implemented: DBE-T2");
}
