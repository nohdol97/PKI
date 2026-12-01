import { existsSync, rmSync } from "node:fs";
import { assertDatabaseKey } from "../database-key.ts";
import type { CopyProtection, SqlDriver, SqlEngine, SqlRow } from "../sql-driver.ts";
import { nativeConnection, openBetterSqlite3, openPlainBytes } from "./better-sqlite3-driver.ts";

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const CREATE_HEAD = /^(CREATE\s+(?:UNIQUE\s+)?(?:VIRTUAL\s+)?(?:TABLE|INDEX|VIEW|TRIGGER)\s+)/i;

/** The KEY clause of the attach: the key's hex, or the empty key that leaves the target plain. */
const keyLiteral = (protection: CopyProtection) =>
  protection === "plaintext" ? "''" : `x'${Buffer.from(protection).toString("hex")}'`;

const isOwn = (row: SqlRow) => !String(row.name).startsWith("sqlite_");

/**
 * DBE-A3 / F10: a database (plain or under any key) copied into a new file made with `protection`. The target is
 * attached with its key (an empty one makes it plain: F9), the tables
 * are created there (a virtual table makes its shadow tables) and the rows copied as they are, FTS5 index tables
 * included, then the indexes, views and triggers (so no trigger fires on the copy). Index tables of FTS5 are
 * writable only outside the defensive mode.
 */
function copyInto(source: SqlDriver, targetPath: string, protection: CopyProtection): void {
  const connection = nativeConnection(source);
  if (!connection) throw new Error("exportCopy needs a driver of this adapter");
  const native = connection.db;
  const objects = source.all(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid",
  );
  const into = (sql: string) => {
    if (!CREATE_HEAD.test(sql)) throw new Error("unexpected schema text");
    return sql.replace(CREATE_HEAD, "$1enc.");
  };
  const shadows = new Set(
    source
      .all("PRAGMA main.table_list")
      .filter((row) => row.type === "shadow")
      .map((row) => String(row.name)),
  );
  const tables = objects.filter(
    (o) => o.type === "table" && isOwn(o) && !shadows.has(String(o.name)),
  );
  const columns = (table: string) =>
    source
      .all(`PRAGMA main.table_xinfo(${quote(table)})`)
      .filter((c) => c.hidden === 0)
      .map((c) => quote(String(c.name)))
      .join(", ");
  const foreignKeys = source.all("PRAGMA foreign_keys")[0]?.foreign_keys;
  source.exec("PRAGMA foreign_keys = OFF");
  native.unsafeMode(true);
  let attached = false;
  let failure: { error: unknown } | undefined;
  try {
    source.exec(
      `ATTACH DATABASE '${targetPath.replaceAll("'", "''")}' AS enc KEY ${keyLiteral(protection)}`,
    );
    attached = true;
    source.exec("BEGIN");
    for (const table of tables) source.exec(into(String(table.sql)));
    for (const table of tables) {
      const name = String(table.name);
      if (String(table.sql).toUpperCase().startsWith("CREATE VIRTUAL")) continue;
      const list = columns(name);
      source.exec(
        `INSERT INTO enc.${quote(name)} (${list}) SELECT ${list} FROM main.${quote(name)}`,
      );
    }
    for (const shadow of shadows) {
      source.exec(`DELETE FROM enc.${quote(shadow)}`);
      source.exec(`INSERT INTO enc.${quote(shadow)} SELECT * FROM main.${quote(shadow)}`);
    }
    if (source.all("SELECT 1 FROM main.sqlite_master WHERE name = 'sqlite_sequence'").length > 0) {
      source.exec("DELETE FROM enc.sqlite_sequence");
      source.exec("INSERT INTO enc.sqlite_sequence SELECT name, seq FROM main.sqlite_sequence");
    }
    for (const type of ["index", "view", "trigger"]) {
      for (const o of objects.filter((x) => x.type === type && isOwn(x)))
        source.exec(into(String(o.sql)));
    }
    const version = source.all("PRAGMA main.user_version")[0]?.user_version;
    const application = source.all("PRAGMA main.application_id")[0]?.application_id;
    source.exec(`PRAGMA enc.user_version = ${Number(version)}`);
    source.exec(`PRAGMA enc.application_id = ${Number(application)}`);
    source.exec("COMMIT");
  } catch (error) {
    failure = { error };
  }
  // the live connection is put back whatever fails on the way: every step runs, the first error is the one thrown
  const attempt = (step: () => void) => {
    try {
      step();
    } catch (error) {
      failure ??= { error };
    }
  };
  attempt(() => {
    if (native.inTransaction) source.exec("ROLLBACK");
  });
  attempt(() => {
    if (attached) source.exec("DETACH DATABASE enc");
  });
  attempt(() => native.unsafeMode(false));
  attempt(() => {
    if (foreignKeys === 1) source.exec("PRAGMA foreign_keys = ON");
  });
  if (failure) throw failure.error;
}

export const betterSqlite3Engine: SqlEngine = {
  open: openBetterSqlite3,
  exportCopy(source: SqlDriver, targetPath: string, protection: CopyProtection) {
    if (protection !== "plaintext") assertDatabaseKey(protection);
    if (existsSync(targetPath)) throw new Error("exportCopy: the target exists");
    try {
      copyInto(source, targetPath, protection);
    } catch (error) {
      for (const suffix of ["", "-journal"]) rmSync(targetPath + suffix, { force: true });
      throw error;
    }
  },
  openBytes: openPlainBytes,
};
