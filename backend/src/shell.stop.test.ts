// Backend shutdown through the shell entry (V01-T10 handoff 7; review A-D3): the real
// `shell.ts` runs under Node's fork, as the shell starts it, with a fake CLI on its
// PATH whose version query hangs, ignores SIGTERM and leaves a grandchild. A
// connection test starts that query; "stop" must end the whole CLI tree before the
// backend exits (closeProviders in stop()), though the tree runs in its own process
// group and would otherwise outlive the backend. The data directory's run root is
// left empty too.
import { routes } from "@pki/contracts";
import { answerDatabaseKey, installFakeCli, send, type FakeCli } from "@pki/testkit";
import { fork, type ChildProcess } from "node:child_process";
import { request } from "node:http";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ENTRY = fileURLToPath(new URL("./shell.ts", import.meta.url));
const TOKEN = "s".repeat(43);

let dir: string;
let fake: FakeCli;
let child: ChildProcess | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-shell-stop-"));
  fake = installFakeCli({ versionMode: "hang", auth: "logged-in" });
});
afterEach(async () => {
  child?.kill("SIGKILL");
  child = undefined;
  try {
    // leak check: what the backend left is killed here, and fails the test
    expect(await fake.leftovers()).toEqual([]);
  } finally {
    fake.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

function start(): Promise<{ port: number; exited: Promise<number | null> }> {
  const proc = fork(ENTRY, ["--data-dir", join(dir, "data")], {
    env: { PATH: fake.bin, HOME: dir },
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  child = proc;
  const exited = new Promise<number | null>((resolve) => proc.once("exit", resolve));
  return new Promise((resolve, reject) => {
    proc.on("message", (m: { type?: string; port?: number }) => {
      if (answerDatabaseKey(proc, m)) return;
      if (m.type === "ready" && m.port) resolve({ port: m.port, exited });
      if (m.type === "failed") reject(new Error("backend failed to start"));
    });
    proc.send({ type: "start", token: TOKEN });
  });
}

/** A connection test whose version query hangs; resolves once the fake CLI runs it. */
async function hungQuery(port: number): Promise<void> {
  const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}` };
  const post = (path: string, body: unknown) => send(port, path, headers, "POST", body);
  await post(routes.setDefaultProvider.path, { providerId: "codex" });
  const { policyVersion } = (await send(port, routes.consents.path, headers)).body as {
    policyVersion: string;
  };
  await post(routes.grantConsent.path, {
    providerId: "codex",
    allowedClasses: ["synthetic"],
    destination: "vendor:codex",
    policyVersion,
  });
  // consented: the Broker queries the CLI's version, which hangs. The raw request is
  // dropped once the query runs, so no HTTP connection holds the server open.
  const req = request({
    host: "127.0.0.1",
    port,
    path: routes.connectionTest.path,
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
  });
  req.on("error", () => undefined);
  req.end(JSON.stringify({ acknowledgeUnverified: false }));
  const end = Date.now() + 15_000;
  while (fake.spawned().length === 0 && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 25));
  }
  expect(fake.spawned()).toHaveLength(1);
  req.destroy();
}

async function noneLeft(): Promise<void> {
  // gone by the time the backend exited: nothing to wait for
  expect(await fake.leftovers(0)).toEqual([]);
  expect(readdirSync(join(dir, "data", "cli-runs"))).toEqual([]);
}

describe("shell entry: stop", () => {
  it("ends a CLI query tree still running before the backend exits", async () => {
    const { port, exited } = await start();
    await hungQuery(port);
    child?.send({ type: "stop" });
    expect(await exited).toBe(0);
    await noneLeft();
  }, 60_000);

  it("stops the same way when the parent goes away (disconnect)", async () => {
    const { port, exited } = await start();
    await hungQuery(port);
    child?.disconnect();
    expect(await exited).toBe(0);
    await noneLeft();
  }, 60_000);

  it("stops once when the parent sends stop and then disconnects", async () => {
    const { port, exited } = await start();
    await hungQuery(port);
    child?.send({ type: "stop" });
    child?.disconnect();
    expect(await exited).toBe(0);
    await noneLeft();
  }, 60_000);
});
