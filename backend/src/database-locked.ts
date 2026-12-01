// DBE-R6: why a start was refused because the database cannot be unlocked. Its own module so the failure
// classifier can name the class without importing the unlock's file access.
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
