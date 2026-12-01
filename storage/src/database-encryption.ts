// What Settings shows about the canonical file's encryption (V01-R13, ADR 0010),
// read from the file rather than assumed: a plain SQLite database begins with the
// 16-byte header "SQLite format 3\0"; an encrypted one does not. "applied" is claimed only
// for a file without that header that this start opened with a key (DBE-R8); without
// the header and without a key (or without a file) nothing is claimed either way.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

const PLAIN_HEADER = Buffer.from("SQLite format 3\0", "latin1");

export function databaseEncryption(
  file: string | undefined,
  keyed = false,
): "applied" | "not-applied" | "unknown" {
  if (file === undefined) return "unknown";
  let kind: DatabaseFileKind;
  try {
    kind = classifyDatabaseFile(file);
  } catch {
    return "unknown";
  }
  if (kind === "plaintext") return "not-applied";
  return kind === "encrypted" && keyed ? "applied" : "unknown";
}

/** `absent`: no file or a zero-byte one. Any other file without the plain header is `encrypted` (DBE-A5: closed side). */
export type DatabaseFileKind = "absent" | "plaintext" | "encrypted";

export function classifyDatabaseFile(path: string): DatabaseFileKind {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    throw error;
  }
  try {
    const head = Buffer.alloc(PLAIN_HEADER.length);
    const read = readSync(fd, head, 0, head.length, 0);
    if (fstatSync(fd).size === 0) return "absent";
    return read === head.length && head.equals(PLAIN_HEADER) ? "plaintext" : "encrypted";
  } finally {
    closeSync(fd);
  }
}
