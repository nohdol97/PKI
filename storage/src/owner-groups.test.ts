// GRA-C3 (R6): the default owner of a collector instance is the owner of the originals that arrive after
// it was set; an original that was there before stays personal. The trigger of v35 covers every path that
// makes a `sources` row, and the tombstone path (a hashed placeholder row) is one of them.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBetterSqlite3 } from "./adapters/better-sqlite3-driver.ts";
import { createLocalGroup, ownerOfSource, setInstanceOwner } from "./owner-groups.ts";
import { migrate } from "./migrations.ts";
import { registerConnectorInstance, saveSourceRecord } from "./sources.ts";
import type { SqlDriver } from "./sql-driver.ts";

let db: SqlDriver;
beforeEach(() => {
  db = openBetterSqlite3(":memory:");
  migrate(db);
  registerConnectorInstance(db, "c", "test-fixtures");
});
afterEach(() => db.close());

const save = (externalId: string) => {
  const saved = saveSourceRecord(db, "c", { externalId, title: externalId, body: "합성 본문" });
  if (saved.status !== "created") throw new Error(saved.status);
  return saved.sourceId;
};

describe("instance default owner (GRA-R6)", () => {
  it("GRA-C3: a new original takes the instance's group; the earlier one stays personal", () => {
    const before = save("before");
    const made = createLocalGroup(db, "합성 팀", "2026-12-07T00:00:00.000Z");
    if ("error" in made) throw new Error(made.error);
    expect(setInstanceOwner(db, "c", made.id)).toEqual({});
    const after = save("after");
    expect(ownerOfSource(db, after)).toBe(made.id);
    expect(ownerOfSource(db, before)).toBe("personal");
  });

  it("an inactive group cannot be the default", () => {
    const made = createLocalGroup(db, "합성 팀", "2026-12-07T00:00:00.000Z");
    if ("error" in made) throw new Error(made.error);
    db.run("UPDATE owner_groups SET state = 'inactive' WHERE id = ?", [made.id]);
    expect(setInstanceOwner(db, "c", made.id)).toEqual({ error: "group-inactive" });
  });
});
