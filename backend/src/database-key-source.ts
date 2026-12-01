// DBE-R4, the backend's half: asks the shell for the database key over its channel and takes the answer. The key
// never rests here: a start asks, uses it and keeps it in the opened connections only.
//   backend -> shell: {type: "db-key-request", id, mode: "read" | "create"}
//   shell -> backend: {type: "db-key", id, state: "present", key: <base64 of 32 bytes>} | {type: "db-key", id, state: "missing" | "unavailable"}
// No answer in time is "unavailable"; a late or malformed answer is dropped.
import type { DatabaseKeyRead, DatabaseKeySource } from "@pki/contracts";
import { DATABASE_KEY_BYTES } from "@pki/storage";

const UNAVAILABLE: DatabaseKeyRead = Object.freeze({ state: "unavailable" });
type Mode = "read" | "create";

/** A key answer is exactly its state, plus a base64 key of 32 bytes for `present`; anything else is undefined. */
function parseAnswer(rest: Record<string, unknown>): DatabaseKeyRead | undefined {
  const keys = Object.keys(rest).sort().join(",");
  if ((rest.state === "missing" || rest.state === "unavailable") && keys === "state") {
    return { state: rest.state };
  }
  if (rest.state === "present" && keys === "key,state" && typeof rest.key === "string") {
    const key = Buffer.from(rest.key, "base64");
    // an answer that does not decode to exactly the key's length is no key
    return key.length === DATABASE_KEY_BYTES && key.toString("base64") === rest.key
      ? { state: "present", key: new Uint8Array(key) }
      : undefined;
  }
  return undefined;
}

export function channelDatabaseKey(
  post: (message: unknown) => void,
  timeoutMs = 10_000,
): { source: DatabaseKeySource; deliver(message: unknown): boolean } {
  const pending = new Map<number, (answer: DatabaseKeyRead) => void>();
  let next = 1;

  function ask(mode: Mode): Promise<DatabaseKeyRead> {
    const id = next++;
    return new Promise<DatabaseKeyRead>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(UNAVAILABLE);
      }, timeoutMs);
      pending.set(id, (answer) => {
        clearTimeout(timer);
        pending.delete(id);
        resolve(answer);
      });
      post({ type: "db-key-request", id, mode });
    });
  }

  /** True when `message` was the answer to a pending request (and is consumed). */
  function deliver(message: unknown): boolean {
    if (typeof message !== "object" || message === null) return false;
    const { type, id, ...rest } = message as Record<string, unknown>;
    if (type !== "db-key" || typeof id !== "number") return false;
    const settle = pending.get(id);
    const answer = settle && parseAnswer(rest);
    if (!settle || !answer) return false;
    settle(answer);
    return true;
  }

  return { source: { read: () => ask("read"), create: () => ask("create") }, deliver };
}
