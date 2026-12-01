// A test that forks the real backend shell entry plays the desktop shell, which answers the backend's start-time
// request for the database key (DBE-R4): a source run is a production build and refuses to start without one.
import { Buffer } from "node:buffer";

/** The fixed key every such test answers with; synthetic. A test that reads the database the shell's backend wrote opens it with this. */
export const SHELL_DATABASE_KEY = new Uint8Array(32).fill(0x77);
const SHELL_KEY = Buffer.from(SHELL_DATABASE_KEY).toString("base64");

/** Answers `message` on `proc` when it is the backend's key request and returns true; false for any other message. */
export function answerDatabaseKey(
  proc: { send(message: unknown): unknown },
  message: unknown,
): boolean {
  const { type, id } = (message ?? {}) as { type?: unknown; id?: unknown };
  if (type !== "db-key-request") return false;
  proc.send({ type: "db-key", id, state: "present", key: SHELL_KEY });
  return true;
}
