// DBE-C18 (R18): the "보호 범위" section of ADR 0010 names every path the data folder holds. A path constant
// added to the data folder without a line in that table fails here. Unmarked: the ADR is revised in the T0
// scaffold, so this lands passing as a drift guard (DBE T0 scaffold, ADR 067). Lives in the backend package
// because it imports the constants by name; the desktop's own file names are written out (the desktop is
// outside the backend's module boundary).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BACKUP_TMP_DIR, LEDGER_FILE, RESTORE_DIR } from "@pki/storage";
import { describe, expect, it } from "vitest";
import { BACKEND_LOCK_FILE } from "./backend-lock.ts";
import { CLI_RUNS_DIR, MODELS_DIR, VECTORS_DIR } from "./composition.ts";

const ADR = resolve(import.meta.dirname, "../../docs/adr/0010-encryption-at-rest.md");

/** The text under the heading, up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}`);
  expect(start, `${heading} is in the ADR`).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + 1);
  const next = rest.indexOf("\n## ", heading.length);
  return next < 0 ? rest : rest.slice(0, next);
}

describe("ADR 0010 protection scope (DBE-R18)", () => {
  it("DBE-C18 the protection scope table names every data-folder path", () => {
    const scope = section(readFileSync(ADR, "utf8"), "## 보호 범위");
    const paths = [
      LEDGER_FILE,
      BACKUP_TMP_DIR,
      RESTORE_DIR,
      MODELS_DIR,
      VECTORS_DIR,
      CLI_RUNS_DIR,
      BACKEND_LOCK_FILE,
      "secrets.json",
      "db-key.json",
      "instance.lock",
    ];
    for (const path of paths) expect(scope.includes(path), path).toBe(true);
  });
});
