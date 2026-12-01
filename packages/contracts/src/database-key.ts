// DBE-R4: how the backend asks the shell for the database key. Types only; the shell's store and the
// backend's channel implement it.

export type DatabaseKeyRead =
  { state: "present"; key: Uint8Array } | { state: "missing" } | { state: "unavailable" };

export interface DatabaseKeySource {
  read(): Promise<DatabaseKeyRead>;
  /** Makes and stores a new key. An existing key file is not overwritten: the answer is `read()`'s. */
  create(): Promise<DatabaseKeyRead>;
}
