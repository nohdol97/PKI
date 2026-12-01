// DBE-R4, the shell's half: the database key lives in `db-key.json` only as OS-protected ciphertext (DBE-D3).
// A file of its own, not `secrets.json`: a screen's delete and the host clean-up edit that one, and the key must
// not go with them. A key file that exists is never overwritten, readable or not: a new key would make the
// data already written under the old one unreadable without anyone seeing why. With the OS protection
// unavailable nothing is written and every answer says so (no plaintext fallback).
import type { DatabaseKeyRead, DatabaseKeySource } from "@pki/contracts";
import { DATABASE_KEY_BYTES, ensureDataDirectory } from "@pki/storage";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { Cipher } from "./secret-store.ts";

export const DATABASE_KEY_FILE = "db-key.json";

const KeyFileSchema = z.strictObject({ version: z.literal(1), key: z.base64() });
const KEY_HEX = new RegExp(`^[0-9a-f]{${DATABASE_KEY_BYTES * 2}}$`);

const UNAVAILABLE: DatabaseKeyRead = { state: "unavailable" };
const MISSING: DatabaseKeyRead = { state: "missing" };

export function createDatabaseKeyStore(options: {
  file: string;
  cipher: Cipher;
  randomKey?: () => Uint8Array;
}): DatabaseKeySource {
  const { file, cipher, randomKey = () => randomBytes(DATABASE_KEY_BYTES) } = options;

  async function read(): Promise<DatabaseKeyRead> {
    if (!(await cipher.available())) return UNAVAILABLE;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? MISSING : UNAVAILABLE;
    }
    try {
      const parsed = KeyFileSchema.safeParse(JSON.parse(text));
      if (!parsed.success) return UNAVAILABLE;
      const { text: hex } = await cipher.decrypt(Buffer.from(parsed.data.key, "base64"));
      return KEY_HEX.test(hex)
        ? { state: "present", key: new Uint8Array(Buffer.from(hex, "hex")) }
        : UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  }

  /** A new owner-only file beside the key file, flushed, then renamed into place. */
  function write(content: string): boolean {
    const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      ensureDataDirectory(dirname(file));
      const fd = openSync(temp, "wx", 0o600);
      try {
        writeSync(fd, content);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, file);
      return true;
    } catch {
      rmSync(temp, { force: true });
      return false;
    }
  }

  async function create(): Promise<DatabaseKeyRead> {
    if (!(await cipher.available())) return UNAVAILABLE;
    // any file there, readable or not, is answered as it reads: it is never replaced
    if (existsSync(file)) return read();
    let sealed: string;
    try {
      const key = randomKey();
      if (key.length !== DATABASE_KEY_BYTES) return UNAVAILABLE;
      sealed = (await cipher.encrypt(Buffer.from(key).toString("hex"))).toString("base64");
    } catch {
      return UNAVAILABLE;
    }
    if (!write(JSON.stringify({ version: 1, key: sealed }))) return UNAVAILABLE;
    return read();
  }

  // One operation at a time, so two creates cannot both find no file (the shell holds the one store).
  let tail: Promise<unknown> = Promise.resolve();
  function exclusive<T>(run: () => Promise<T>): Promise<T> {
    const result = tail.then(run);
    tail = result.catch(() => undefined);
    return result;
  }

  return { read: () => exclusive(read), create: () => exclusive(create) };
}
