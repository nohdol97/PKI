// GRA-R7 on the real bootBackend: a registration's group directory is asked once after the start, the start
// does not wait for it and does not fail when it throws, and the refresh route asks it again.
import { routes } from "@pki/contracts";
import { send } from "@pki/testkit";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootBackend } from "./boot.ts";
import { NO_SECRET_STORE } from "./secret-sources.ts";
import type { SiteRegistration } from "./site-registration.ts";

const TOKEN = "u".repeat(43);
let dir: string;
let booted: Awaited<ReturnType<typeof bootBackend>> | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-boot-owner-"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  await booted?.server.close();
  booted?.db.close();
  booted = undefined;
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const boot = async (site?: SiteRegistration) =>
  (booted = await bootBackend({
    dataDir: dir,
    token: TOKEN,
    allowedOrigins: [],
    secrets: NO_SECRET_STORE,
    providers: [],
    ...(site ? { site } : {}),
  }));
const get = async () => {
  const port = booted?.server.port as number;
  const headers = { host: `127.0.0.1:${port}`, authorization: `Bearer ${TOKEN}` };
  return (await send(port, routes.ownerGroups.path, headers)).body as {
    directory: { state: string; reason?: string };
    groups: { id: string; state: string }[];
  };
};

describe("start-time directory sync (GRA-R7)", () => {
  it("fills the site groups after the start without the start waiting for the answer", async () => {
    let release: (v: { id: string; name: string }[]) => void = () => undefined;
    const memberships = vi.fn(
      () => new Promise<{ id: string; name: string }[]>((resolve) => (release = resolve)),
    );
    await boot({ ownerGroups: { memberships } });
    // the start returned while the directory had not answered
    expect((await get()).directory.state).toBe("unavailable");
    await vi.waitFor(() => expect(memberships).toHaveBeenCalledTimes(1));
    release([{ id: "g1", name: "합성 하나" }]);
    await vi.waitFor(async () => expect((await get()).directory.state).toBe("ready"));
    expect((await get()).groups.map((g) => g.id)).toEqual(["site:g1"]);
  });

  it("starts when the directory throws, and says unavailable", async () => {
    await boot({
      ownerGroups: {
        memberships: async () => {
          throw new Error("down");
        },
      },
    });
    await vi.waitFor(async () =>
      expect((await get()).directory).toMatchObject({ reason: "directory-failed" }),
    );
  });

  it("without a registration the directory is local", async () => {
    await boot();
    expect((await get()).directory).toEqual({ state: "local" });
  });
});
