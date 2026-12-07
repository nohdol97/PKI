// GRA-C6, C7, C8 (R10 to R12): the owner label and the owner filter across the program. A group's original and
// a personal one hold the same word; the label is on every answer that shows an original, the filter only narrows
// what the scope verdict already let through, and putting an original into a group changes no unfiltered read.
// Synthetic data, a real canonical database, the routes over HTTP (ask through its generator).
import { routes, type AskEvent, type RouteName } from "@pki/contracts";
import {
  addEvidence,
  automatedLifecycle,
  createLocalGroup,
  insertItem,
  registerConnectorInstance,
  saveFact,
  saveInsight,
  saveSourceRecord,
  setSourcesOwner,
  userDecisions,
  type SqlDriver,
} from "@pki/storage";
import { dirTemplate, send } from "@pki/testkit";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ask } from "./ask.ts";
import { openCanonicalDb, productAdapters, productEgress } from "./composition.ts";
import type { ConnectorManager } from "./connectors.ts";
import { unreadCount } from "./notify-outbox.ts";
import { defaultReadRegistry } from "./read-gate.ts";
import { startServer, type RunningServer } from "./server.ts";

const seedDataDir = dirTemplate((path) => openCanonicalDb(path).close());
const TOKEN = "s".repeat(43);
const connectors: ConnectorManager = { list: () => [], sync: async () => ({ error: "not-found" }) };
const WORD = "카나리질의";
const attrs = {
  epistemic: "explicit",
  status: "candidate",
  validAt: null,
  observedAt: "2026-12-07T00:00:00Z",
} as const;

let dir: string;
let db: SqlDriver;
let server: RunningServer;
let valid: Record<string, string>;
let group: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "pki-owner-filter-"));
  seedDataDir(dir);
  db = openCanonicalDb(dir);
  registerConnectorInstance(db, "c", "test-fixtures");
  const made = createLocalGroup(db, "합성 팀", "2026-12-07T00:00:00.000Z");
  if ("error" in made) throw new Error(made.error);
  group = made.id;
  server = await startServer({
    token: TOKEN,
    allowedOrigins: ["http://localhost:5173"],
    connectors,
    db,
    dataDirectory: dir,
    egress: productEgress(db),
    ...productAdapters(dir),
    decisions: userDecisions,
  });
  valid = { host: `127.0.0.1:${server.port}`, authorization: `Bearer ${TOKEN}` };
});
afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (name: RouteName, body?: unknown) =>
  send(server.port, routes[name].path, valid, routes[name].method, body);

/** A stored original holding WORD; `inGroup` puts it in the group. Returns its source and version numbers. */
function source(externalId: string, inGroup: boolean) {
  const saved = saveSourceRecord(db, "c", {
    externalId,
    title: `제목 ${externalId}`,
    body: `${WORD} 합성 ${externalId}`,
    accessScope: null,
  });
  if (saved.status !== "created") throw new Error(saved.status);
  if (inGroup) setSourcesOwner(db, [saved.sourceId], group);
  const versionId = db.all("SELECT max(id) AS id FROM source_versions WHERE source_id = ?", [
    saved.sourceId,
  ])[0]?.id as number;
  return { sourceId: saved.sourceId, versionId };
}

/** An item with one fact citing each version; with an Insight over it when `withInsight`. */
function item(name: string, versionIds: number[], withInsight = false) {
  const id = insertItem(db, { type: "Project", name, ...attrs });
  automatedLifecycle.created(db, { kind: "item", id }, "extraction", null);
  const fact = saveFact(db, { itemId: id, kind: "memo", value: "값", ...attrs }).id;
  automatedLifecycle.created(db, { kind: "fact", id: fact }, "extraction", null);
  const evidenceIds = versionIds.map((sourceVersionId) =>
    addEvidence(db, { target: { factId: fact }, sourceVersionId, start: 0, end: 2, quote: "카나" }),
  );
  if (withInsight) {
    const y = insertItem(db, { type: "System", name: `Y${name}`, ...attrs });
    saveInsight(
      db,
      { rule: "dependency_delay", xItemId: id, yItemId: y },
      { state: "active", summary: `요약 ${name}`, evidenceIds },
    );
  }
  return { id, evidenceIds };
}

type Found = { sources: { id: number; owner: string }[] };

describe("owner label and filter (GRA-C6, C7, C8)", () => {
  it("GRA-C6: a search answers both with their owner keys; the filter keeps one side", async () => {
    const a = source("a", false);
    const b = source("b", true);
    const all = (await call("searchSources", { query: WORD })).body as Found;
    expect(all.sources.map((s) => [s.id, s.owner]).sort()).toEqual(
      [
        [a.versionId, "personal"],
        [b.versionId, group],
      ].sort(),
    );
    const only = async (owner: string) =>
      ((await call("searchSources", { query: WORD, owner })).body as Found).sources.map(
        (s) => s.id,
      );
    expect(await only(group)).toEqual([b.versionId]);
    expect(await only("personal")).toEqual([a.versionId]);
    expect(await only("local:unknown")).toEqual([]);
  });

  it("GRA-C7: ask and the item list narrow by owner; an item of both owners stays under each", async () => {
    const a = source("a", false);
    const b = source("b", true);
    const onlyA = item("only-a", [a.versionId]);
    const both = item("both", [a.versionId, b.versionId]);
    const hitsOf = async (owner: string) => {
      const events: AskEvent[] = [];
      for await (const e of ask(
        { db, registry: defaultReadRegistry },
        { question: WORD, answer: false, owner },
      )) {
        events.push(e);
      }
      return events.flatMap((e) => (e.type === "hits" ? e.hits : []));
    };
    expect((await hitsOf(group)).map((h) => [h.versionId, h.owner])).toEqual([
      [b.versionId, group],
    ]);

    const items = async (owner?: string) =>
      (
        (await call("exploreItems", owner === undefined ? {} : { owner })).body as {
          items: { id: number; owners: string[] }[];
        }
      ).items;
    expect((await items(group)).map((i) => i.id)).toEqual([both.id]);
    expect((await items("personal")).map((i) => i.id).sort()).toEqual([onlyA.id, both.id].sort());
    const listed = await items();
    expect(listed.find((i) => i.id === both.id)?.owners).toEqual(["personal", group]);
    expect(listed.find((i) => i.id === onlyA.id)?.owners).toEqual(["personal"]);
  });

  it("GRA-C8: assigning an original changes no unfiltered read; the evidence view shows the owner", async () => {
    const a = source("a", false);
    const made = item("x", [a.versionId], true);
    const reads = async () => [(await call("insights")).body, unreadCount(db, defaultReadRegistry)];
    const before = await reads();
    const evidence = (): Promise<{ body: unknown }> =>
      call("evidenceSource", { evidenceId: made.evidenceIds[0] });
    expect(
      ((await evidence()).body as { sourceVersion: { owner: string } }).sourceVersion.owner,
    ).toBe("personal");
    setSourcesOwner(db, [a.sourceId], group);
    expect(await reads()).toEqual(before);
    expect(
      ((await evidence()).body as { sourceVersion: { owner: string } }).sourceVersion.owner,
    ).toBe(group);
  });
});
