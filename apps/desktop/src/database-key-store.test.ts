// DBE-C5 (R4): the shell's half of the database key. The key file holds only the OS cipher's output, is never
// overwritten, and nothing is written without OS protection. A cipher double, never the real keychain.
// Strict `it.fails` marker (DBE T0 scaffold, ADR 067): DBE-T1 removes it.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseKeyRead } from "@pki/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATABASE_KEY_FILE, createDatabaseKeyStore } from "./database-key-store.ts";
import type { Cipher } from "./secret-store.ts";

const KEY_A = new Uint8Array(32).fill(0x11);
const KEY_B = new Uint8Array(32).fill(0x22);

/** Reversible and visibly not the plaintext: XOR with a fixed byte, behind a marker (as secret-store.test.ts). */
function doubleCipher(available = true): Cipher {
  return {
    available: async () => available,
    async encrypt(text) {
      return Buffer.concat([Buffer.from("ENC1"), Buffer.from(text, "utf8").map((b) => b ^ 0x5a)]);
    },
    async decrypt(data) {
      if (!data.subarray(0, 4).equals(Buffer.from("ENC1"))) throw new Error("bad ciphertext");
      return {
        text: Buffer.from(data.subarray(4).map((b) => b ^ 0x5a)).toString("utf8"),
        reEncrypt: false,
      };
    },
  };
}

/** A read with the key as hex, so Buffer and Uint8Array compare alike. */
const view = (read: DatabaseKeyRead) =>
  read.state === "present"
    ? { state: read.state, key: Buffer.from(read.key).toString("hex") }
    : read;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "pki-dbe-key-store-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("database key store (DBE-R4)", () => {
  it.fails(
    "DBE-C5 the key file holds only ciphertext, is never overwritten, and nothing is written without OS protection",
    async () => {
      const file = join(dir, "data", DATABASE_KEY_FILE);
      const present = { state: "present", key: Buffer.from(KEY_A).toString("hex") };
      const store = createDatabaseKeyStore({
        file,
        cipher: doubleCipher(),
        randomKey: () => KEY_A,
      });
      expect(await store.read()).toEqual({ state: "missing" });
      expect(view(await store.create())).toEqual(present);
      expect(view(await store.read())).toEqual(present);
      const bytes = readFileSync(file);
      for (const raw of [
        Buffer.from(KEY_A),
        Buffer.from(Buffer.from(KEY_A).toString("hex")),
        Buffer.from(Buffer.from(KEY_A).toString("base64")),
      ]) {
        expect(bytes.includes(raw)).toBe(false);
      }

      // a second create never replaces the key
      const again = createDatabaseKeyStore({
        file,
        cipher: doubleCipher(),
        randomKey: () => KEY_B,
      });
      expect(view(await again.create())).toEqual(present);
      expect(readFileSync(file).equals(bytes)).toBe(true);

      // no OS protection: unavailable, and no file is written
      const bare = join(dir, "bare", DATABASE_KEY_FILE);
      const off = createDatabaseKeyStore({
        file: bare,
        cipher: doubleCipher(false),
        randomKey: () => KEY_A,
      });
      expect(await off.create()).toEqual({ state: "unavailable" });
      expect(existsSync(bare)).toBe(false);

      // a key file that cannot be read stays as it is
      const broken = join(dir, "broken", DATABASE_KEY_FILE);
      mkdirSync(join(dir, "broken"));
      writeFileSync(broken, "not json");
      const damaged = createDatabaseKeyStore({
        file: broken,
        cipher: doubleCipher(),
        randomKey: () => KEY_A,
      });
      expect(await damaged.read()).toEqual({ state: "unavailable" });
      expect(await damaged.create()).toEqual({ state: "unavailable" });
      expect(readFileSync(broken, "utf8")).toBe("not json");
    },
  );
});
