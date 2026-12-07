// RAW-C4 (R6, R7): the two stored-record reads over a real server, on fixtures/raw-view.jsonl imported through
// the import route. RAW-C5 (R8, protection): a version the read gate hides is absent from the list and answers
// `sourceRecord` as a number nothing is stored under. Mutation check of C5 (the `sourceShown` verdict removed from
// `sourceRecord`) is in the PR. All data is synthetic.
import { routes, type RouteName } from "@pki/contracts";
import { createProductRegistry } from "@pki/knowledge-engine";
import {
  createDerivativeRegistry,
  defaultScopePolicy,
  userDecisions,
  type DerivativeRegistry,
  type SqlDriver,
} from "@pki/storage";
import { dirTemplate, send } from "@pki/testkit";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openCanonicalDb, productAdapters, productEgress, productImporter } from "./composition.ts";
import type { ConnectorManager } from "./connectors.ts";
import { startServer, type RunningServer } from "./server.ts";

const seedDataDir = dirTemplate((path) => openCanonicalDb(path).close());
const TOKEN = "t".repeat(43);
const connectors: ConnectorManager = { list: () => [], sync: async () => ({ error: "not-found" }) };
const NOT_FOUND = { status: 404, body: { error: "not-found" } };
const FIXTURE = readFileSync(resolve(import.meta.dirname, "../../fixtures/raw-view.jsonl"), "utf8");
const hidingSecret = (): DerivativeRegistry =>
  createDerivativeRegistry({
    kinds: createProductRegistry({ policy: defaultScopePolicy }).kinds,
    policy: {
      ...defaultScopePolicy,
      allows: (scopes) => !scopes.some((s) => s?.includes("secret")),
    },
  });

let dir: string;
let db: SqlDriver;
let server: RunningServer | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-source-records-"));
  seedDataDir(dir);
  db = openCanonicalDb(dir);
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(name: RouteName, body: unknown, registry?: DerivativeRegistry) {
  server ??= await startServer({
    token: TOKEN,
    allowedOrigins: ["http://localhost:5173"],
    connectors,
    db,
    dataDirectory: dir,
    egress: productEgress(db),
    ...productAdapters(dir),
    decisions: userDecisions,
    importer: productImporter(db),
    ...(registry ? { registry } : {}),
  });
  const valid = { host: `127.0.0.1:${server.port}`, authorization: `Bearer ${TOKEN}` };
  return send(server.port, routes[name].path, valid, routes[name].method, body);
}
const importText = async (text: string, registry?: DerivativeRegistry) => {
  const res = await call("importJsonl", { text }, registry);
  expect(res.status).toBe(200);
  expect(routes.importJsonl.response.parse(res.body)).toMatchObject({ created: 4, errorCount: 0 });
};
const list = async (body: object = {}) => {
  const res = await call("sourceRecords", body);
  expect(res.status).toBe(200);
  return routes.sourceRecords.response.parse(res.body);
};

describe("sources.records (RAW-C4)", () => {
  it("lists mail alone for kind mail, and mail with messengers newest arrival first without kind, never the wiki", async () => {
    await importText(FIXTURE);
    const mail = await list({ kind: "mail" });
    expect(mail.next).toBeNull();
    expect(mail.records).toEqual([
      expect.objectContaining({
        kind: "mail",
        title: "[RAW] 배포 일정 공유",
        author: "kim.sample@example.test",
        createdAt: "2026-12-07T09:00:00+09:00",
        hasRaw: true,
      }),
    ]);
    const all = await list();
    expect(all.records.map((r) => r.kind)).toEqual(["messenger", "messenger", "mail"]);
    const ids = all.records.map((r) => r.versionId);
    expect(ids).toEqual([...ids].sort((a, b) => b - a));
    expect(all.records.map((r) => r.hasRaw)).toEqual([false, false, true]);
  });

  it("answers one record as stored: body, meta and raw for the mail, raw null for a messenger", async () => {
    await importText(FIXTURE);
    const [m2, , mail] = (await list()).records;
    const shown = await call("sourceRecord", { versionId: mail?.versionId });
    expect(shown.status).toBe(200);
    const view = routes.sourceRecord.response.parse(shown.body);
    expect(view).toMatchObject({
      version: 1,
      latestVersion: 1,
      namespace: "conn-raw-mail",
      title: "[RAW] 배포 일정 공유",
      body: "합성 자료입니다. 배포는 금요일 오후에 진행합니다.\n",
      accessScope: ["group:raw-team"],
      meta: {
        sourceType: "mail",
        participants: ["kim.sample@example.test", "team-raw@example.test"],
        threadId: "thr-raw-mail",
        attachments: [{ name: "schedule.pdf", mediaType: "application/pdf", size: 2048 }],
      },
    });
    expect(view.raw?.mediaType).toBe("message/rfc822");
    expect(view.raw?.text).toContain("Message-ID: <raw-view-1@mail.example.test>");
    const chat = routes.sourceRecord.response.parse(
      (await call("sourceRecord", { versionId: m2?.versionId })).body,
    );
    expect(chat.raw).toBeNull();
  });
});

describe("sources.records gate (RAW-C5)", () => {
  it("leaves a hidden mail out of the list and answers its number as a missing one", async () => {
    const hiddenMail = FIXTURE.replace('"group:raw-team"', '"secret"');
    await importText(hiddenMail, hidingSecret());
    const shown = await list();
    expect(shown.records.map((r) => r.kind)).toEqual(["messenger", "messenger"]);
    expect(JSON.stringify(shown)).not.toContain("배포 일정 공유");
    expect((await list({ kind: "mail" })).records).toEqual([]);
    // version 1 is the mail the policy hides
    const hidden = await call("sourceRecord", { versionId: 1 });
    expect(hidden).toEqual(NOT_FOUND);
    expect(hidden).toEqual(await call("sourceRecord", { versionId: 99_999 }));
    expect((await call("sourceRecord", { versionId: 2 })).status).toBe(200);
  });
});
