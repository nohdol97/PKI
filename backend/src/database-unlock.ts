// DBE-R5, R6: whether this start may open the database, and with which key (T1 implements it).
import type { DatabaseKeySource } from "@pki/contracts";
import type { BuildKind } from "@pki/providers";
import type { CopyProtection } from "@pki/storage";

export type ProfileState = "fresh" | "plaintext" | "encrypted";

export function profileState(dataDir: string): ProfileState;
export function profileState(): ProfileState {
  throw new Error("not implemented: DBE-T1");
}

export type DatabaseLockedCode =
  "db-key-missing" | "db-key-unavailable" | "db-key-wrong" | "db-unreadable";

export class DatabaseLockedError extends Error {
  readonly code: DatabaseLockedCode;
  constructor(code: DatabaseLockedCode) {
    super(code);
    this.name = "DatabaseLockedError";
    this.code = code;
  }
}

export function unlockDatabase(input: {
  dataDir: string;
  keys: DatabaseKeySource | undefined;
  build: BuildKind;
}): Promise<{ key: CopyProtection; profile: ProfileState; created: boolean }>;
export function unlockDatabase(): Promise<{
  key: CopyProtection;
  profile: ProfileState;
  created: boolean;
}> {
  throw new Error("not implemented: DBE-T1");
}
