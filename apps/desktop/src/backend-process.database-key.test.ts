// DBE-R4: the shell answers the backend's database key request over the parent channel, the key as base64 to
// that child only, and "unavailable" where no key source is given.
import type { DatabaseKeyRead } from "@pki/contracts";
import { describe, expect, it } from "vitest";
import { startBackendProcess, type BackendChild, type ForkBackend } from "./backend-process.ts";

const KEY = new Uint8Array(32).fill(0x33);

function fakeChild() {
  const posted: unknown[] = [];
  let onMessage: (message: unknown) => void = () => undefined;
  const child: BackendChild = {
    pid: 1,
    postMessage(message) {
      posted.push(message);
      if ((message as { type?: string }).type === "start") {
        queueMicrotask(() => onMessage({ type: "ready", port: 4000 }));
      }
    },
    on: (_event, listener) => void (onMessage = listener),
    once: () => undefined,
    kill: () => true,
  };
  const fork: ForkBackend = () => child;
  return { fork, posted, send: (m: unknown) => onMessage(m) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

async function answered(source: Parameters<typeof startBackendProcess>[0]["databaseKey"]) {
  const child = fakeChild();
  await startBackendProcess({
    fork: child.fork,
    entry: "x",
    origin: "app://pki",
    userData: "/u",
    scopePolicy: undefined,
    databaseKey: source,
  });
  child.send({ type: "db-key-request", id: 1, mode: "create" });
  await settle();
  return child.posted.at(-1);
}

describe("the shell's answer to a database key request (DBE-R4)", () => {
  it("passes the source's answer, the key as base64, and asks it to create only when the backend asked to", async () => {
    const calls: string[] = [];
    const present: DatabaseKeyRead = { state: "present", key: KEY };
    expect(
      await answered({
        read: async () => (calls.push("read"), { state: "missing" }),
        create: async () => (calls.push("create"), present),
      }),
    ).toEqual({
      type: "db-key",
      id: 1,
      state: "present",
      key: Buffer.from(KEY).toString("base64"),
    });
    expect(calls).toEqual(["create"]);
  });

  it("answers unavailable without a source, and when the source throws", async () => {
    expect(await answered(undefined)).toEqual({ type: "db-key", id: 1, state: "unavailable" });
    expect(
      await answered({
        read: async () => ({ state: "missing" }),
        create: async () => {
          throw new Error("keychain locked");
        },
      }),
    ).toEqual({ type: "db-key", id: 1, state: "unavailable" });
  });
});
