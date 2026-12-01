// DBE-R2: the failure classes of a keyed open, and the opener that carries a key.
import { DATABASE_KEY_BYTES, type DatabaseKey, type OpenSqlDriver } from "./sql-driver.ts";

export type DatabaseKeyErrorCode = "key-invalid" | "key-wrong" | "not-encrypted";

export class DatabaseKeyError extends Error {
  readonly code: DatabaseKeyErrorCode;
  constructor(code: DatabaseKeyErrorCode) {
    super(code);
    this.name = "DatabaseKeyError";
    this.code = code;
  }
}

/** Throws `key-invalid` unless `key` is exactly 32 bytes: the driver itself makes a plain file from an empty key (DBE-F9). */
export function assertDatabaseKey(key: unknown): asserts key is DatabaseKey {
  if (!(key instanceof Uint8Array) || key.length !== DATABASE_KEY_BYTES) {
    throw new DatabaseKeyError("key-invalid");
  }
}

/** An opener that carries `key`; a key that is not 32 bytes fails at binding with `key-invalid`. */
export function withDatabaseKey(open: OpenSqlDriver, key: DatabaseKey): OpenSqlDriver {
  assertDatabaseKey(key);
  return (path, options) => open(path, { ...options, key });
}
