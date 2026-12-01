// DBE-R4, the backend's half: asks the shell for the key over its channel (`db-key-request` / `db-key`); T1 implements it.
import type { DatabaseKeySource } from "@pki/contracts";

export function channelDatabaseKey(
  post: (message: unknown) => void,
  timeoutMs?: number,
): { source: DatabaseKeySource; deliver(message: unknown): boolean };
export function channelDatabaseKey(): {
  source: DatabaseKeySource;
  deliver(message: unknown): boolean;
} {
  throw new Error("not implemented: DBE-T1");
}
