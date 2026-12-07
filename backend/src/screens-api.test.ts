// V01-R3: the routes behind Sources, Activity and Settings answer from the
// canonical DB and the configured data directory, never from fixed values.
import { ErrorResponseSchema, routes } from "@pki/contracts";
import { applyTombstone } from "@pki/knowledge-engine";
import { createCallRecorder } from "@pki/providers";
import {
  findSourceId,
  identityKey,
  canonicalTransaction,
  listInvalidations,
  migrations,
  registerConnectorInstance,
  saveSourceRecord,
  type SqlDriver,
} from "@pki/storage";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { send } from "@pki/testkit";
import {
  CANONICAL_DB_FILE,
  openCanonicalDb,
  productAdapters,
  productEgress,
} from "./composition.ts";
import type { ConnectorManager } from "./connectors.ts";
import { startServer, type RunningServer } from "./server.ts";

const TOKEN = "w".repeat(43);
const DATA_DIR = mkdtempSync(join(tmpdir(), "pki-screens-"));
let db: SqlDriver;
const connectors: ConnectorManager = { list: () => [], sync: async () => ({ error: "not-found" }) };
let server: RunningServer;
let valid: Record<string, string>;

beforeAll(async () => {
  db = openCanonicalDb(DATA_DIR);
  registerConnectorInstance(db, "fixtures", "test-fixtures");
  saveSourceRecord(db, "fixtures", {
    externalId: "x1",
    title: "합성 등대 일지",
    body: "합성 자료",
  });
  // the history writer the Broker uses, so Activity shows what it writes
  const recorder = createCallRecorder(db, () => new Date("2026-11-21T00:00:00Z"));
  recorder.record({
    requestId: "r1",
    attempt: 1,
    providerId: "claude-code",
    taskKind: "connection-test",
    classification: "synthetic",
    outcome: "ok",
    destination: "vendor:claude-code",
    policyVersion: "p1",
    durationMs: 5,
  });
  recorder.record({
    requestId: "r1",
    attempt: 2,
    providerId: "claude-code",
    taskKind: "connection-test",
    classification: "synthetic",
    outcome: "blocked",
    reason: "no-consent",
  });
  server = await startServer({
    token: TOKEN,
    allowedOrigins: [],
    connectors,
    db,
    dataDirectory: DATA_DIR,
    databaseFile: join(DATA_DIR, CANONICAL_DB_FILE),
    egress: productEgress(db),
    ...productAdapters(DATA_DIR),
  });
  valid = { host: `127.0.0.1:${server.port}`, authorization: `Bearer ${TOKEN}` };
});
afterAll(async () => {
  await server.close();
  db.close();
  rmSync(DATA_DIR, { recursive: true, force: true });
});

const call = (path: string, method = "GET", body?: unknown) =>
  send(server.port, path, valid, method, body);

describe("screen routes", () => {
  it("lists stored sources", async () => {
    const res = await call(routes.sources.path);
    expect(res.body).toEqual({
      sources: [
        {
          id: 1,
          connectorId: "fixtures",
          namespace: "",
          externalId: "x1",
          title: "합성 등대 일지",
          owner: "personal",
        },
      ],
    });
  });

  it("searches stored sources by keyword", async () => {
    const { path, method } = routes.searchSources;
    expect((await call(path, method, { query: "등대" })).body).toMatchObject({
      sources: [{ externalId: "x1" }],
    });
    expect((await call(path, method, { query: "없는말" })).body).toEqual({ sources: [] });
  });

  it.each([{ query: "" }, { query: "x".repeat(201) }, { query: "등대", extra: 1 }, {}])(
    "rejects the search body %j",
    async (body) => {
      const { path, method } = routes.searchSources;
      const res = await call(path, method, body);
      expect(res.status).toBe(400);
      expect(ErrorResponseSchema.parse(res.body)).toEqual({ error: "bad-request" });
    },
  );

  it("lists the provider call history, a CLI call labelled external, a blocked one with its reason", async () => {
    expect((await call(routes.activity.path)).body).toEqual({
      calls: [
        {
          requestId: "r1",
          attempt: 2,
          provider: "claude-code",
          egress: "external",
          destination: null,
          taskKind: "connection-test",
          classification: "synthetic",
          policyVersion: null,
          outcome: "blocked",
          reason: "no-consent",
          durationMs: null,
          createdAt: "2026-11-21T00:00:00.000Z",
        },
        {
          requestId: "r1",
          attempt: 1,
          provider: "claude-code",
          egress: "external",
          destination: "vendor:claude-code",
          taskKind: "connection-test",
          classification: "synthetic",
          policyVersion: "p1",
          outcome: "ok",
          reason: null,
          durationMs: 5,
          createdAt: "2026-11-21T00:00:00.000Z",
        },
      ],
    });
  });

  it("reads the settings, the encryption state read from the canonical file", async () => {
    expect((await call(routes.settings.path)).body).toEqual({
      dataDirectory: DATA_DIR,
      schemaVersion: migrations.length, // the latest migration, whatever its number
      databaseEncryption: "not-applied",
      openaiCompatible: { baseUrl: null, model: null, host: null, keyName: null, key: null },
    });
  });

  it("grants and revokes consent, which the consent list then shows", async () => {
    const grant = await call(routes.grantConsent.path, "POST", {
      providerId: "claude-code",
      allowedClasses: ["synthetic"],
      destination: "vendor:claude-code",
      policyVersion: productEgress(db).policyVersion(),
    });
    expect(grant.status).toBe(200);
    const listed = await call(routes.consents.path);
    expect(listed.body).toMatchObject({
      providers: expect.arrayContaining([
        expect.objectContaining({
          providerId: "claude-code",
          egress: "external",
          consent: expect.objectContaining({ allowedClasses: ["synthetic"], state: "valid" }),
        }),
      ]),
    });
    const revoked = await call(routes.revokeConsent.path, "POST", { providerId: "claude-code" });
    expect(revoked.body).toMatchObject({
      providers: expect.arrayContaining([
        expect.objectContaining({ providerId: "claude-code", consent: null }),
      ]),
    });
  });

  // V02-R12: the Sources screen's delete request, recorded as user-deleted
  it("deletes a source on request, after which it is neither listed nor found", async () => {
    saveSourceRecord(db, "fixtures", {
      externalId: "gone",
      title: "지울 합성 일지",
      body: "등대 합성",
    });
    const { path, method } = routes.deleteSource;
    const res = await call(path, method, {
      connectorId: "fixtures",
      namespace: "",
      externalId: "gone",
    });
    expect(res).toMatchObject({ status: 200, body: { outcome: "deleted" } });
    expect(db.all("SELECT reason FROM tombstones")).toEqual([{ reason: "user-deleted" }]);
    expect((await call(routes.sources.path)).body).toEqual({
      sources: [expect.objectContaining({ externalId: "x1" })],
    });
    expect((await call(routes.searchSources.path, "POST", { query: "등대" })).body).toEqual({
      sources: [expect.objectContaining({ externalId: "x1" })],
    });
    const again = await call(path, method, {
      connectorId: "fixtures",
      namespace: "",
      externalId: "gone",
    });
    expect(again).toMatchObject({ status: 200, body: { outcome: "already-deleted" } });
  });

  // I04-T13 (tombstone.ui-delete, C2): the screen's delete goes through applyTombstone in
  // a canonical transaction: reason user-deleted, no revision, the source purged, one propagation.
  const tombstoneOf = (externalId: string) => {
    const sourceId = findSourceId(db, "fixtures", "", externalId) ?? 0;
    return db.all(
      `SELECT reason, last_revision AS lastRevision, lifted_at AS liftedAt FROM tombstones WHERE source_id = ?`,
      [sourceId],
    );
  };
  const versionCount = (externalId: string) =>
    db.all("SELECT count(*) AS n FROM source_versions WHERE source_id = ?", [
      findSourceId(db, "fixtures", "", externalId) ?? 0,
    ])[0]?.n;
  const deleteUi = (externalId: string) =>
    call(routes.deleteSource.path, routes.deleteSource.method, {
      connectorId: "fixtures",
      namespace: "",
      externalId,
    });

  it("tombstone.ui-delete: a live source's delete is user-deleted without a revision, purges it and propagates once", async () => {
    saveSourceRecord(db, "fixtures", {
      externalId: "live",
      title: "합성 화면 삭제",
      body: "봉화 합성",
    });
    expect(versionCount("live")).toBe(1);
    const before = listInvalidations(db, 100).length;
    expect(await deleteUi("live")).toMatchObject({ status: 200, body: { outcome: "deleted" } });
    expect(tombstoneOf("live")).toEqual([
      { reason: "user-deleted", lastRevision: null, liftedAt: null },
    ]);
    expect(versionCount("live")).toBe(0);
    expect(listInvalidations(db, 100).length).toBe(before + 1);
    expect((await deleteUi("live")).body).toEqual({ outcome: "already-deleted" });
    expect(listInvalidations(db, 100).length).toBe(before + 1);
  });

  // the user's deletion wins over a source's: where the old V02 path answered
  // already-deleted, the entry rewrites the reason, with no revision
  it("tombstone.ui-delete: over a source's tombstone the reason becomes user-deleted and the revision is cleared", async () => {
    saveSourceRecord(db, "fixtures", {
      externalId: "ui",
      title: "합성 화면 삭제",
      body: "봉화 합성",
    });
    canonicalTransaction(db, (tx) =>
      applyTombstone(tx, {
        identity: { connectorInstanceId: "fixtures", namespace: "", externalId: "ui" },
        reason: "source-deleted",
        lastRevision: 5,
        at: "2026-11-22T00:00:00.000Z",
      }),
    );
    const before = listInvalidations(db, 100).length;
    expect(await deleteUi("ui")).toMatchObject({ status: 200, body: { outcome: "deleted" } });
    expect(tombstoneOf("ui")).toEqual([
      { reason: "user-deleted", lastRevision: null, liftedAt: null },
    ]);
    expect(listInvalidations(db, 100).length).toBe(before + 1);
    expect((await deleteUi("ui")).body).toEqual({ outcome: "already-deleted" });
  });

  it.each([
    [404, "not-found", { connectorId: "fixtures", namespace: "", externalId: "nope" }],
    [404, "not-found", { connectorId: "fixtures", namespace: "other", externalId: "x1" }],
    // a request naming no namespace is ambiguous once namespaces differ: refused (review B-S1)
    [400, "bad-request", { connectorId: "fixtures", externalId: "x1" }],
    [400, "bad-request", { connectorId: "", namespace: "", externalId: "x1" }],
    [400, "bad-request", { connectorId: "fixtures", namespace: "", externalId: "x1", extra: 1 }],
  ])("answers a delete request with %i %s", async (status, error, body) => {
    const { path, method } = routes.deleteSource;
    const res = await call(path, method, body);
    expect(res.status).toBe(status);
    expect(ErrorResponseSchema.parse(res.body)).toEqual({ error });
  });

  // I01-R8, review B-S1: one external id in two namespaces is two listed sources,
  // each deleted by its own identity, the other left as it was.
  it("lists and deletes each of two sources sharing an external id in different namespaces", async () => {
    for (const namespace of ["space-a", "space-b"]) {
      saveSourceRecord(db, "fixtures", {
        namespace,
        externalId: "shared",
        title: `합성 ${namespace}`,
        body: "공유 합성",
      });
    }
    const listed = async () =>
      ((await call(routes.sources.path)).body as { sources: Record<string, unknown>[] }).sources
        .filter((s) => s.externalId === "shared")
        .map((s) => [s.namespace, s.title]);
    expect(await listed()).toEqual([
      ["space-b", "합성 space-b"],
      ["space-a", "합성 space-a"],
    ]);
    const found = (await call(routes.searchSources.path, "POST", { query: "공유" })).body as {
      sources: { namespace: string }[];
    };
    expect(found.sources.map((s) => s.namespace).sort()).toEqual(["space-a", "space-b"]);

    const { path, method } = routes.deleteSource;
    const del = (namespace: string) =>
      call(path, method, { connectorId: "fixtures", namespace, externalId: "shared" });
    expect((await del("")).status).toBe(404);
    expect((await del("space-b")).body).toEqual({ outcome: "deleted" });
    expect(await listed()).toEqual([["space-a", "합성 space-a"]]);
    expect((await del("space-a")).body).toEqual({ outcome: "deleted" });
    expect(await listed()).toEqual([]);
    // both purged rows hold their keyed hash, one each (I04-R7)
    const hashes = ["space-a", "space-b"]
      .map((namespace) => identityKey(db, "fixtures", namespace, "shared"))
      .sort();
    expect(
      db.all(
        `SELECT s.namespace FROM tombstones t JOIN sources s ON s.id = t.source_id
          WHERE s.namespace IN (?, ?) ORDER BY s.namespace`,
        hashes,
      ),
    ).toEqual(hashes.map((namespace) => ({ namespace })));
  });
});
