// DBE-R4, the shell's half: the database key lives in `db-key.json` only as OS-protected ciphertext (T1 implements it).
import type { DatabaseKeySource } from "@pki/contracts";
import type { Cipher } from "./secret-store.ts";

export const DATABASE_KEY_FILE = "db-key.json";

export function createDatabaseKeyStore(options: {
  file: string;
  cipher: Cipher;
  randomKey?: () => Uint8Array;
}): DatabaseKeySource;
export function createDatabaseKeyStore(): DatabaseKeySource {
  throw new Error("not implemented: DBE-T1");
}
