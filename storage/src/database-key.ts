// DBE-R2: the failure classes of a keyed open, and the opener that carries a key (T1 implements it).
import type { DatabaseKey, OpenSqlDriver } from "./sql-driver.ts";

export type DatabaseKeyErrorCode = "key-invalid" | "key-wrong" | "not-encrypted";

export class DatabaseKeyError extends Error {
  readonly code: DatabaseKeyErrorCode;
  constructor(code: DatabaseKeyErrorCode) {
    super(code);
    this.name = "DatabaseKeyError";
    this.code = code;
  }
}

/** An opener that carries `key`; a key that is not 32 bytes fails at binding with `key-invalid`. */
export function withDatabaseKey(open: OpenSqlDriver, key: DatabaseKey): OpenSqlDriver;
export function withDatabaseKey(): OpenSqlDriver {
  throw new Error("not implemented: DBE-T1");
}
