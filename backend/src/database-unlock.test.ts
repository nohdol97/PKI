// DBE-C6 (R5): `unlockDatabase` answers the table of R5 on real data folders. A key is created only for a
// profile without encrypted data. Strict `it.fails` marker (DBE T0 scaffold, ADR 067): DBE-T1 removes it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BEFORE_RESTORE_FILE } from "@pki/storage";
import { DatabaseLockedError, unlockDatabase } from "./database-unlock.ts";
import { fakeKeySource } from "./dbe.test-support.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-unlock-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function folder(name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  return dir;
}
/** A non-empty file that does not start with the plain SQLite header: what an encrypted file looks like. */
const encryptedLooking = () => Buffer.alloc(4096, 0xa7);
const plainLooking = () =>
  Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(4080)]);

/** The code of the `DatabaseLockedError` a call rejects with; anything else is named. */
async function lockedCode(call: () => Promise<unknown>): Promise<string> {
  try {
    await call();
  } catch (error) {
    return error instanceof DatabaseLockedError ? error.code : `other: ${String(error)}`;
  }
  return "no error";
}

describe("unlockDatabase (DBE-R5)", () => {
  it.fails("DBE-C6 a key is created only for a profile without encrypted data", async () => {
    // fresh + missing: one create, a 32-byte key
    const fresh = fakeKeySource("missing-then-create");
    const made = await unlockDatabase({
      dataDir: folder("fresh"),
      keys: fresh,
      build: "production",
    });
    expect(made).toMatchObject({ profile: "fresh", created: true });
    expect(made.key).toHaveLength(32);
    expect(fresh.calls.create).toBe(1);

    // plain data + missing: also created (the migration will use the key)
    const plain = folder("plain");
    writeFileSync(join(plain, "pki.sqlite"), plainLooking());
    const plainKeys = fakeKeySource("missing-then-create");
    expect(
      await unlockDatabase({ dataDir: plain, keys: plainKeys, build: "production" }),
    ).toMatchObject({
      profile: "plaintext",
      created: true,
    });
    expect(plainKeys.calls.create).toBe(1);

    // encrypted data (any of the three canonical-side names) + missing: locked, and create() is never called
    const encrypted = folder("encrypted");
    writeFileSync(join(encrypted, BEFORE_RESTORE_FILE), encryptedLooking());
    const missing = fakeKeySource({ state: "missing" });
    expect(
      await lockedCode(() =>
        unlockDatabase({ dataDir: encrypted, keys: missing, build: "production" }),
      ),
    ).toBe("db-key-missing");
    expect(missing.calls.create).toBe(0);
    const unavailable = fakeKeySource({ state: "unavailable" });
    expect(
      await lockedCode(() =>
        unlockDatabase({ dataDir: encrypted, keys: unavailable, build: "production" }),
      ),
    ).toBe("db-key-unavailable");
    expect(unavailable.calls.create).toBe(0);

    // no key source: a production build is locked, a test build on a fresh profile runs in plain
    expect(
      await lockedCode(() =>
        unlockDatabase({ dataDir: folder("fresh2"), keys: undefined, build: "production" }),
      ),
    ).toBe("db-key-unavailable");
    expect(
      await unlockDatabase({ dataDir: folder("fresh3"), keys: undefined, build: "test" }),
    ).toMatchObject({
      key: "plaintext",
      profile: "fresh",
      created: false,
    });
  });
});
