import type { SqlEngine } from "../sql-driver.ts";
import { openBetterSqlite3 } from "./better-sqlite3-driver.ts";

export const betterSqlite3Engine: SqlEngine = {
  open: openBetterSqlite3,
  exportCopy: () => {
    throw new Error("not implemented: DBE-T1");
  },
  openBytes: () => {
    throw new Error("not implemented: DBE-T1");
  },
};
