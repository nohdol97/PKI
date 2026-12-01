// A copy made from a live connection (a backup) must leave that connection as it found it, even when the copy
// fails and the clean-up itself throws: foreign keys on, defensive mode on again (DBE-M2).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEY_A } from "../dbe.test-support.ts";
import { openBetterSqlite3 } from "./better-sqlite3-driver.ts";
import { betterSqlite3Engine } from "./better-sqlite3-engine.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-live-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("exportCopy on a live connection", () => {
  it("a failure after BEGIN, with a failing DETACH, still restores foreign keys and defensive mode", () => {
    const live = openBetterSqlite3(join(root, "live.sqlite"));
    live.exec("CREATE VIRTUAL TABLE docs USING fts5(body)");
    live.run("INSERT INTO docs (body) VALUES (?)", ["synthetic zqdbealpha7f3a"]);
    const exec = live.exec.bind(live);
    live.exec = (sql) => {
      if (/^CREATE .*enc\./.test(sql)) throw new Error("copy failed");
      if (sql === "DETACH DATABASE enc") throw new Error("detach failed");
      exec(sql);
    };
    const target = join(root, "copy.sqlite");
    // the first error is the one thrown, and no half-made copy is left
    expect(() => betterSqlite3Engine.exportCopy(live, target, KEY_A)).toThrow("copy failed");
    expect(existsSync(target)).toBe(false);
    live.exec = exec;
    live.exec("DETACH DATABASE enc"); // what the failed DETACH left attached

    expect(live.all("PRAGMA foreign_keys")[0]?.foreign_keys).toBe(1);
    // defensive mode is on again: an FTS5 index table is not writable
    expect(() => live.run("DELETE FROM docs_config")).toThrow(/may not be modified/);
    live.close();
  });
});
