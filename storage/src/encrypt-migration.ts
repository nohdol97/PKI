// DBE-R10..R12: one plain database file becomes an encrypted one, through a work file and one rename.
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync } from "node:fs";
import { classifyDatabaseFile } from "./database-encryption.ts";
import type { DatabaseKey, SqlDriver, SqlEngine } from "./sql-driver.ts";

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
  constructor(code: MigrationErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "MigrationError";
    this.code = code;
  }
}

/** Tests only; the product never passes it. */
export interface MigrationHooks {
  crashAfter?: MigrationStep;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const SAMPLE_TERMS = 40;

const removeWork = (work: string) => {
  for (const suffix of ["", "-journal"]) rmSync(work + suffix, { force: true });
};

function syncFile(path: string): void {
  const fd = openSync(path, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

const schemaOf = (db: SqlDriver) =>
  JSON.stringify(
    db.all(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE substr(name, 1, 7) <> 'sqlite_' ORDER BY type, name",
    ),
  );

const tablesOf = (db: SqlDriver) =>
  db
    .all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_' ORDER BY name",
    )
    .map((row) => String(row.name));

const fts5Tables = (db: SqlDriver) =>
  db
    .all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%USING fts5%'",
    )
    .map((row) => String(row.name));

/** Up to `SAMPLE_TERMS` terms spread over the index vocabulary of the FTS5 table `table` of `db`. */
function sampleTerms(db: SqlDriver, table: string): string[] {
  const vocab = `temp.dbe_vocab_${table.replaceAll(/\W/g, "_")}`;
  db.exec(`CREATE VIRTUAL TABLE ${vocab} USING fts5vocab(main, ${quote(table)}, 'row')`);
  try {
    const count = Number(db.all(`SELECT count(*) AS n FROM ${vocab}`)[0]?.n ?? 0);
    const terms: string[] = [];
    for (let i = 0; i < Math.min(count, SAMPLE_TERMS); i++) {
      const offset = Math.floor((i * count) / Math.min(count, SAMPLE_TERMS));
      const row = db.all(`SELECT term FROM ${vocab} LIMIT 1 OFFSET ?`, [offset])[0];
      if (row) terms.push(String(row.term));
    }
    return terms;
  } finally {
    db.exec(`DROP TABLE ${vocab}`);
  }
}

/** DBE-R11: the copy `copy` says the same as the original `plain`, or this throws `verify-failed`. */
function verify(plain: SqlDriver, copy: SqlDriver): void {
  const fail = () => {
    throw new MigrationError("verify-failed");
  };
  const ok = copy.all("PRAGMA integrity_check");
  if (ok.length !== 1 || ok[0]?.integrity_check !== "ok") fail();
  // a violation the original already had is the original's; the copy must not have more
  if (copy.all("PRAGMA foreign_key_check").length > plain.all("PRAGMA foreign_key_check").length)
    fail();
  if (schemaOf(plain) !== schemaOf(copy)) fail();
  for (const table of tablesOf(plain)) {
    const count = (db: SqlDriver) => db.all(`SELECT count(*) AS n FROM ${quote(table)}`)[0]?.n;
    if (count(plain) !== count(copy)) fail();
  }
  for (const table of fts5Tables(plain)) {
    for (const term of sampleTerms(plain, table)) {
      const match = `"${term.replaceAll('"', '""')}"`;
      const search = (db: SqlDriver) =>
        JSON.stringify(
          db.all(`SELECT rowid FROM ${quote(table)} WHERE ${quote(table)} MATCH ? ORDER BY rowid`, [
            match,
          ]),
        );
      if (search(plain) !== search(copy)) fail();
    }
  }
}

/** `already`: the file is absent or not plain. */
export function encryptPlaintextFile(input: {
  path: string;
  key: DatabaseKey;
  engine: SqlEngine;
  hooks?: MigrationHooks;
}): "encrypted" | "already" {
  const { path, key, engine, hooks } = input;
  const work = `${path}${ENCRYPTING_SUFFIX}`;
  const reach = (step: MigrationStep) => {
    if (hooks?.crashAfter === step) throw new MigrationCrash(step);
  };
  // what an earlier start left is only ever a discardable copy
  removeWork(work);
  if (classifyDatabaseFile(path) !== "plaintext") return "already";
  let plain: SqlDriver | undefined;
  let copy: SqlDriver | undefined;
  try {
    // an unfinished journal or WAL of the plain file is played back in its own format, before anything is copied
    engine.open(path).close();
    reach("journal-settled");
    plain = engine.open(path);
    try {
      engine.exportCopy(plain, work, key);
    } catch (error) {
      removeWork(work);
      throw new MigrationError("copy-failed", { cause: error });
    }
    reach("copied");
    try {
      copy = engine.open(work, { key });
      verify(plain, copy);
    } catch (error) {
      // Windows refuses to delete a file an open connection holds (EPERM): close before removing
      copy?.close();
      copy = undefined;
      removeWork(work);
      throw error instanceof MigrationError
        ? error
        : new MigrationError("verify-failed", { cause: error });
    }
    reach("verified");
    copy.close();
    copy = undefined;
    plain.close();
    plain = undefined;
    if (existsSync(`${path}-journal`)) {
      removeWork(work);
      throw new MigrationError("journal-left");
    }
    syncFile(work);
    renameSync(work, path);
    reach("swapped");
    return "encrypted";
  } finally {
    copy?.close();
    plain?.close();
  }
}
