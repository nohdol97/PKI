import Database from "better-sqlite3-multiple-ciphers";
import { existsSync, rmSync } from "node:fs";
import { assertDatabaseKey, DatabaseKeyError } from "../database-key.ts";
import { classifyDatabaseFile } from "../database-encryption.ts";
import type { OpenSqlDriver, SqlDriver, SqlDriverOptions, SqlRow } from "../sql-driver.ts";

/** The native connection behind each driver this adapter made: the engine's `exportCopy` needs it (DBE-R10). */
const natives = new WeakMap<SqlDriver, { db: Database.Database; keyed: boolean }>();

export function nativeConnection(
  driver: SqlDriver,
): { db: Database.Database; keyed: boolean } | undefined {
  return natives.get(driver);
}

const blockingSleep = (ms: number) =>
  void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Prepared statements kept per connection; SQL with a varying `IN (?, ...)` list must not grow the map without end. */
const STATEMENT_CACHE_LIMIT = 256;

/** The cipher is named, not left to the driver's default: a new driver version must not change it silently (DBE-D2). */
const CIPHER = "chacha20";

/** The hex of a valid key, `undefined` when the options carry none; an empty or short key is refused before any file exists (DBE-R2). */
function keyHex(path: string, options: SqlDriverOptions): string | undefined {
  if (!("key" in options)) return undefined;
  assertDatabaseKey(options.key);
  // a memory or temporary database has no file to encrypt: nothing is claimed for it
  if (path === ":memory:" || path === "") throw new DatabaseKeyError("not-encrypted");
  return Buffer.from(options.key).toString("hex");
}

/** Gives the connection its key, and reads the schema table once: a key that does not open the file fails here (DBE-R3). */
function applyKey(db: Database.Database, hex: string): void {
  db.pragma(`cipher='${CIPHER}'`);
  db.pragma(`hexkey='${hex}'`);
  try {
    db.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (error) {
    // a wrong key and a file that is no database are one error (DBE-A5); the file is not retried without the key
    if ((error as { code?: string }).code === "SQLITE_NOTADB")
      throw new DatabaseKeyError("key-wrong");
    throw error;
  }
}

function wrapConnection(
  db: Database.Database,
  keyed: boolean,
  { commitRetryDelaysMs, sleep }: Required<Pick<SqlDriverOptions, "commitRetryDelaysMs" | "sleep">>,
): SqlDriver {
  const statements = new Map<string, Database.Statement>();
  const statement = (sql: string): Database.Statement => {
    const kept = statements.get(sql);
    if (kept) return kept;
    const prepared = db.prepare(sql);
    if (statements.size >= STATEMENT_CACHE_LIMIT) {
      statements.delete(statements.keys().next().value as string);
    }
    statements.set(sql, prepared);
    return prepared;
  };
  const driver: SqlDriver = {
    exec: (sql) => void db.exec(sql),
    run: (sql, params = []) => {
      const { changes, lastInsertRowid } = statement(sql).run(...params);
      return { changes, lastInsertRowid: Number(lastInsertRowid) };
    },
    all: (sql, params = []) => statement(sql).all(...params) as SqlRow[],
    transaction: (fn, txOptions) => {
      const { beforeCommit } = txOptions ?? {};
      if (!beforeCommit) {
        const transaction = db.transaction(fn);
        return txOptions?.immediate ? transaction.immediate() : transaction();
      }
      if (db.inTransaction) {
        throw new Error("beforeCommit needs the outermost transaction, but one is open");
      }
      db.exec(txOptions?.immediate ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        const result = fn();
        beforeCommit();
        for (let attempt = 0; ; attempt++) {
          try {
            db.exec("COMMIT");
            return result;
          } catch (error) {
            const delay = commitRetryDelaysMs[attempt];
            if ((error as { code?: string }).code !== "SQLITE_BUSY" || delay === undefined) {
              throw error;
            }
            sleep(delay);
          }
        }
      } catch (error) {
        if (db.inTransaction) db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => {
      statements.clear();
      db.close();
    },
  };
  natives.set(driver, { db, keyed });
  return driver;
}

export const openBetterSqlite3: OpenSqlDriver = (path, options = {}) => {
  const {
    busyTimeoutMs = 5000,
    commitRetryDelaysMs = [100, 400, 1600],
    sleep = blockingSleep,
  } = options;
  const hex = keyHex(path, options);
  // a plain file is never opened with a key, and nothing is opened before this check
  const existing = hex === undefined ? undefined : classifyDatabaseFile(path);
  if (existing === "plaintext") throw new DatabaseKeyError("not-encrypted");
  const created = existing === "absent" && !existsSync(path);
  const db = new Database(path, options.readonly ? { readonly: true, fileMustExist: true } : {});
  try {
    if (hex !== undefined) applyKey(db, hex);
    db.pragma(`busy_timeout = ${busyTimeoutMs}`);
    // V02-R12: a deleted row's bytes are overwritten, not left in free space. The
    // setting lives on the connection, so it is set on every open, never in a migration.
    db.pragma("secure_delete = ON");
    // WAL would keep the purged pages in -wal after commit, and a file remembers WAL
    // across opens, so the rollback journal (deleted at commit) is pinned (review B2).
    db.pragma("journal_mode = DELETE");
    // A row's history lines go with the row through ON DELETE CASCADE (S01-R6), and every other cascade
    // of the schema too; the setting is per connection, so it is set here, not left to a compile default.
    db.pragma("foreign_keys = ON");
    if (hex !== undefined && existing === "absent") {
      // the first page is written now, so the file on disk is seen to be encrypted before anyone relies on it (DBE-R3)
      db.pragma("user_version = 0");
      if (classifyDatabaseFile(path) !== "encrypted") throw new DatabaseKeyError("not-encrypted");
    }
  } catch (error) {
    try {
      db.close();
    } catch {
      // the error that stopped the open is the one to report
    }
    if (created) for (const suffix of ["", "-journal"]) rmSync(path + suffix, { force: true });
    throw error;
  }
  return wrapConnection(db, hex !== undefined, { commitRetryDelaysMs, sleep });
};

/** DBE-R15, D11: the bytes of a plain SQLite file as an in-memory database; nothing is written to disk. */
export function openPlainBytes(bytes: Uint8Array): SqlDriver {
  const db = new Database(Buffer.from(bytes));
  try {
    db.pragma("foreign_keys = ON");
  } catch (error) {
    db.close();
    throw error;
  }
  return wrapConnection(db, false, { commitRetryDelaysMs: [], sleep: blockingSleep });
}
