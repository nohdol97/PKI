// H01-C1a (R1, R3: the snapshot and its manifest are of one moment and describe what it holds) and the storage
// half of H01-C2a (R9: a file that is refused changes nothing; an older schema is lifted while staging).
// Real database files and real backup files in a temp directory.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3-multiple-ciphers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBetterSqlite3 } from "./adapters/better-sqlite3-driver.ts";
import { betterSqlite3Engine } from "./adapters/better-sqlite3-engine.ts";
import {
  BACKUP_FOLDER_SETTING,
  BACKUP_TMP_DIR,
  RESTORE_DIR,
  PENDING_FILE,
  STAGED_FILE,
  createBackup,
  createSnapshot,
  listBackups,
  installationFingerprint,
  readPending,
  RestoreMarkerError,
  readSnapshotFacts,
  removeRestoreArtifacts,
  stageRestore,
  type BackupManifest,
} from "./backup.ts";
import {
  decryptSnapshot,
  deriveBackupKey,
  openBackup,
  openManifest,
  writeBackupFile,
} from "./backup-file.ts";
import { prepareCanonicalDb, readKey } from "./identity.ts";
import { insertItem, saveFact, saveRelation, type KnowledgeAttributes } from "./knowledge.ts";
import { migrate, migrations, schemaVersion } from "./migrations.ts";
import { registerJob } from "./jobs.ts";
import { readSetting, writeSetting } from "./settings.ts";
import { registerConnectorInstance, saveSourceRecord } from "./sources.ts";
import type { SqlDriver } from "./sql-driver.ts";

const KEY = new Uint8Array(32).fill(7); // a snapshot key of this file
const PASSPHRASE = "correct horse battery staple";
const FAST = { N: 1024, r: 8, p: 1 };
const NOW = new Date("2026-11-23T01:02:03.000Z");
const CANARY = "카나리-백업-91c2";
const SPACE = { modelId: "m", revision: "r1", dimension: 4 };
const attrs: KnowledgeAttributes = {
  epistemic: "explicit",
  status: "verified",
  validAt: null,
  observedAt: "2026-11-21T00:00:00Z",
};

let root: string;
let data: string;
let folder: string;
let live: SqlDriver;
const liveFile = () => join(data, "pki.sqlite");
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A database as the backend opens it, with two sources, knowledge rows and a queued job. */
function seeded(file: string, versions?: number): SqlDriver {
  const db = openBetterSqlite3(file);
  if (versions === undefined) prepareCanonicalDb(db);
  else migrate(db, migrations.slice(0, versions));
  if (versions === undefined) {
    registerConnectorInstance(db, "c1", "jsonl-import");
    saveSourceRecord(db, "c1", { namespace: "n", externalId: "a", title: "A", body: CANARY });
    saveSourceRecord(db, "c1", { namespace: "n", externalId: "b", title: "B", body: "다른 본문" });
    const x = insertItem(db, { type: "project", name: "X", ...attrs });
    const y = insertItem(db, { type: "system", name: "Y", ...attrs });
    saveFact(db, { itemId: x, kind: "k", value: "v", ...attrs });
    saveRelation(db, { subjectId: x, type: "T", objectId: y, ...attrs });
    registerJob(db, { kind: "projection-rebuild", target: "engine" });
  }
  return db;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-backup-"));
  data = join(root, "data");
  folder = join(root, "backups");
  mkdirSync(data);
  mkdirSync(folder);
  live = seeded(liveFile());
});
afterEach(() => {
  live.close();
  rmSync(root, { recursive: true, force: true });
});

const make = (db = live, extra: Partial<Parameters<typeof createBackup>[0]> = {}) =>
  createBackup({
    db,
    engine: betterSqlite3Engine,
    dataDir: data,
    folder,
    passphrase: PASSPHRASE,
    now: NOW,
    embeddingSpace: SPACE,
    vectorIndexSeq: 7,
    scrypt: FAST,
    ...extra,
  });
const stage = (
  fileName: string,
  extra: Partial<Parameters<typeof stageRestore>[0]> = {},
  into: SqlDriver = live,
) => {
  const manifest = openManifest(join(folder, fileName), PASSPHRASE).manifest as BackupManifest;
  return stageRestore({
    db: into,
    engine: betterSqlite3Engine,
    key: "plaintext",
    dataDir: data,
    file: join(folder, fileName),
    passphrase: PASSPHRASE,
    confirmBackupId: manifest.backupId,
    now: NOW,
    ...extra,
  });
};

describe("backup.manifest and snapshot (H01-C1a)", () => {
  it("the manifest counts, numbers and embedding space are those of the snapshot, and the file name and folder are recorded", () => {
    const { fileName, manifest } = make();
    expect(fileName).toMatch(/^pki-backup-20261123T010203Z\.pkibak$/);
    expect(readSetting(live, BACKUP_FOLDER_SETTING)).toBeUndefined(); // the folder is the API's to record
    expect(manifest).toMatchObject({
      formatVersion: 2,
      createdAt: NOW.toISOString(),
      schemaVersion: schemaVersion(live),
      embeddingSpace: SPACE,
      vectorIndexSeq: 7,
      counts: {
        sources: 2,
        sourceVersions: 2,
        items: 2,
        facts: 1,
        relations: 1,
        openJobs: 1,
        tombstones: 0,
        feedback: 0,
      },
    });
    // the installation is named by a keyed fingerprint, never by the identity key itself
    expect(manifest.installation).toBe(installationFingerprint(live));
    expect(manifest.installation).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(manifest)).not.toContain(
      Buffer.from(readKey(live) as Uint8Array).toString("hex"),
    );
    // the snapshot is the file the manifest says: unpack it and read it again
    const out = join(root, "unpacked.sqlite");
    const done = decryptSnapshot(join(folder, fileName), PASSPHRASE, out);
    expect(done.manifest).toEqual(manifest);
    expect(sha(out)).toBe(manifest.snapshotSha256);
    expect(readFileSync(out).length).toBe(manifest.snapshotBytes);
    // a format 2 snapshot is itself an encrypted database, its key made from the passphrase (DBE-R14)
    const copy = openBetterSqlite3(out, {
      key: openBackup(join(folder, fileName), PASSPHRASE).snapshotKey as Uint8Array,
    });
    const facts = readSnapshotFacts(copy);
    copy.close();
    expect({ ...facts }).toMatchObject({
      schemaVersion: manifest.schemaVersion,
      changeSeq: manifest.changeSeq,
      ledgerSeq: manifest.ledgerSeq,
      counts: manifest.counts,
    });
    // no plaintext stays: the temporary snapshot folder is empty and the file has no canary
    expect(readdirSync(join(data, BACKUP_TMP_DIR))).toEqual([]);
    expect(readFileSync(join(folder, fileName)).includes(CANARY)).toBe(false);
    expect(listBackups(folder).map((b) => b.fileName)).toEqual([fileName]);
  });

  it("a row written after the snapshot is in neither the manifest facts nor the copy", () => {
    const snapshot = createSnapshot(betterSqlite3Engine, live, data, KEY);
    saveSourceRecord(live, "c1", { namespace: "n", externalId: "later", title: "L", body: "나중" });
    const copy = openBetterSqlite3(snapshot, { key: KEY });
    expect(readSnapshotFacts(copy).counts.sources).toBe(2);
    expect(copy.all("SELECT count(*) AS n FROM sources WHERE external_id = 'later'")[0]?.n).toBe(0);
    copy.close();
    rmSync(snapshot);
    expect(readSnapshotFacts(live).counts.sources).toBe(3);
  });

  it("a name that exists is not overwritten and leaves no partial file or snapshot", () => {
    make();
    expect(() => make()).toThrow();
    expect(readdirSync(folder).filter((n) => n.endsWith(".partial"))).toEqual([]);
    expect(readdirSync(join(data, BACKUP_TMP_DIR))).toEqual([]);
  });

  it("H01F-C4: the manifest's byte count and SHA-256 are those of the unpacked copy over several chunks, and only a stale partial of the backup name is cleared", () => {
    for (const [name, ageHours] of [
      ["pki-backup-20200101T000000Z.pkibak.partial", 2],
      ["pki-backup-20200102T000000Z.pkibak.partial", 0],
      ["other.pkibak.partial", 2],
      ["notes.txt", 2],
    ] as const) {
      const path = join(folder, name);
      writeFileSync(path, "x");
      const when = new Date(Date.now() - ageHours * 3600_000);
      utimesSync(path, when, when);
    }
    const { fileName, manifest } = make(live, { chunkBytes: 4096 });
    expect(manifest.snapshotBytes).toBeGreaterThan(4096 * 2);
    const out = join(root, "unpacked.sqlite");
    const done = decryptSnapshot(join(folder, fileName), PASSPHRASE, out);
    expect(manifest.snapshotBytes).toBe(done.bytes);
    expect(manifest.snapshotSha256).toBe(done.sha256);
    expect(readdirSync(folder).sort()).toEqual(
      [
        "notes.txt",
        "other.pkibak.partial",
        "pki-backup-20200102T000000Z.pkibak.partial",
        fileName,
      ].sort(),
    );
  });
});

describe("restore.stage (H01-C2a, storage half)", () => {
  /** A fresh installation's data folder: no sources, nothing deleted. */
  const emptyInstall = () => {
    const file = join(root, "empty.sqlite");
    return openBetterSqlite3(file);
  };

  it("stages a same-installation backup: a verified staged file, the marker, and the live file untouched", () => {
    const { fileName, manifest } = make();
    const before = sha(liveFile());
    const result = stage(fileName);
    expect(result.status).toBe("staged");
    expect(sha(liveFile())).toBe(before);
    expect(readPending(data)).toMatchObject({ state: "staged", backupId: manifest.backupId });
    const staged = openBetterSqlite3(join(data, RESTORE_DIR, STAGED_FILE));
    expect(readSnapshotFacts(staged).counts).toEqual(manifest.counts);
    expect(staged.all("PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }]);
    staged.close();
    // a second request while one is waiting is refused; cancelling clears everything
    expect(stage(fileName)).toEqual({ status: "refused", code: "already-pending" });
    removeRestoreArtifacts(data);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
  });

  it.each([
    ["wrong passphrase", "wrong-passphrase", { passphrase: "not the passphrase" }],
    ["a confirmation of another backup", "confirm-mismatch", { confirmBackupId: "other-id" }],
  ] as const)(
    "refuses %s with %s, the live file byte for byte and no restore folder",
    (_n, code, extra) => {
      const { fileName } = make();
      const before = sha(liveFile());
      expect(stage(fileName, extra)).toEqual({ status: "refused", code });
      expect(sha(liveFile())).toBe(before);
      expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
    },
  );

  it("refuses a manifest that lies about the snapshot as damaged (encrypted correctly: only the hash check can see it)", () => {
    const derived = deriveBackupKey(PASSPHRASE, FAST);
    const snapshot = createSnapshot(betterSqlite3Engine, live, data, derived.snapshotKey);
    writeBackupFile(join(folder, "lying.pkibak"), {
      passphrase: PASSPHRASE,
      derived,
      createdAt: NOW.toISOString(),
      schemaVersion: schemaVersion(live),
      manifest: { ...make().manifest, backupId: "liar", snapshotSha256: "0".repeat(64) },
      snapshotPath: snapshot,
      scrypt: FAST,
    });
    rmSync(snapshot);
    const before = sha(liveFile());
    expect(stage("lying.pkibak", { confirmBackupId: "liar" })).toEqual({
      status: "refused",
      code: "damaged",
    });
    expect(sha(liveFile())).toBe(before);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
  });

  it("refuses a flipped byte with damaged when the confirmation matches", () => {
    const { fileName, manifest } = make();
    const bytes = readFileSync(join(folder, fileName));
    bytes[bytes.length - 20] = (bytes[bytes.length - 20] as number) ^ 1;
    writeFileSync(join(folder, "flipped.pkibak"), bytes);
    expect(stage("flipped.pkibak", { confirmBackupId: manifest.backupId })).toEqual({
      status: "refused",
      code: "damaged",
    });
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
  });

  it("refuses a backup of a newer schema than this build (newer-schema), the live file untouched", () => {
    const newer = seeded(join(root, "newer.sqlite"));
    newer.exec(`PRAGMA user_version = ${migrations.length + 1}`);
    const { fileName } = make(newer);
    newer.close();
    const before = sha(liveFile());
    expect(stage(fileName)).toEqual({ status: "refused", code: "newer-schema" });
    expect(sha(liveFile())).toBe(before);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
  });

  it("refuses another installation's backup onto a database that holds sources (D8), but takes it onto an empty one", () => {
    const other = seeded(join(root, "other.sqlite"));
    const { fileName } = make(other);
    other.close();
    const before = sha(liveFile());
    expect(stage(fileName)).toEqual({ status: "refused", code: "other-installation" });
    expect(sha(liveFile())).toBe(before);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);

    const empty = emptyInstall();
    prepareCanonicalDb(empty);
    expect(stage(fileName, {}, empty).status).toBe("staged");
    empty.close();
  });

  it("refuses a snapshot that carries a trigger or any schema object the migrations do not make (S1), the live file untouched and no staging left", () => {
    const crafted = seeded(join(root, "crafted.sqlite"));
    crafted.exec(`CREATE TRIGGER keep_consent AFTER DELETE ON consents BEGIN
      INSERT INTO consents (provider, destination, policy_version, allowed_classes, granted_at)
      VALUES (old.provider, old.destination, old.policy_version, old.allowed_classes, old.granted_at); END`);
    const { fileName } = make(crafted);
    crafted.close();
    const empty = emptyInstall();
    prepareCanonicalDb(empty);
    const emptyFile = join(root, "empty.sqlite");
    const before = sha(emptyFile);
    expect(stage(fileName, {}, empty)).toEqual({ status: "refused", code: "foreign-schema" });
    expect(sha(emptyFile)).toBe(before);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
    // a view and a changed table are refused the same way
    const odd = seeded(join(root, "odd.sqlite"));
    odd.exec("CREATE VIEW sneaky AS SELECT * FROM consents");
    const viewed = make(odd, { now: new Date("2026-11-23T02:00:00Z") });
    odd.close();
    expect(stage(viewed.fileName, {}, empty)).toEqual({
      status: "refused",
      code: "foreign-schema",
    });
    empty.close();
  });

  it("readPending answers undefined only for a marker that is not there; an unreadable one is an error (M2)", () => {
    expect(readPending(data)).toBeUndefined();
    mkdirSync(join(data, RESTORE_DIR));
    expect(readPending(data)).toBeUndefined();
    writeFileSync(join(data, RESTORE_DIR, PENDING_FILE), '{"state":"sta');
    expect(() => readPending(data)).toThrow(RestoreMarkerError);
    // a marker that exists but cannot be read (here: a folder in its place) is no "none" either
    rmSync(join(data, RESTORE_DIR, PENDING_FILE));
    mkdirSync(join(data, RESTORE_DIR, PENDING_FILE));
    expect(() => readPending(data)).toThrow(RestoreMarkerError);
    rmSync(join(data, RESTORE_DIR, PENDING_FILE), { recursive: true });
    writeFileSync(join(data, RESTORE_DIR, PENDING_FILE), '{"state":"nonsense"}');
    expect(() => readPending(data)).toThrow(RestoreMarkerError);
  });

  it("refuses a trigger whose name starts with sqlite_ (written into the schema table directly) (S1-D1)", () => {
    // a new backup's copy leaves such an object behind (`exportCopy` skips `sqlite_` names), so the hostile file is
    // made by hand: a clean snapshot under this backup's keys, then the row written into its schema table
    const clean = seeded(join(root, "sqlitename.sqlite"));
    const base = make(clean).manifest;
    const derived = deriveBackupKey(PASSPHRASE, FAST);
    const snapshot = createSnapshot(betterSqlite3Engine, clean, data, derived.snapshotKey);
    clean.close();
    // SQLite refuses `sqlite_` names in CREATE, not in the rows it reads: the row is written with the schema unlocked
    const raw = new Database(snapshot);
    raw.pragma("cipher='chacha20'");
    raw.pragma(`hexkey='${Buffer.from(derived.snapshotKey).toString("hex")}'`);
    raw.unsafeMode(true);
    raw.pragma("writable_schema = ON");
    raw
      .prepare(
        "INSERT INTO sqlite_master (type, name, tbl_name, rootpage, sql) VALUES ('trigger', 'sqlite_keep', 'consents', 0, ?)",
      )
      .run(
        `CREATE TRIGGER sqlite_keep AFTER DELETE ON consents BEGIN
          INSERT INTO consents (provider, destination, policy_version, allowed_classes, granted_at)
          VALUES (old.provider, old.destination, old.policy_version, old.allowed_classes, old.granted_at); END`,
      );
    raw.pragma("writable_schema = OFF");
    raw.pragma("schema_version = 12345");
    raw.close();
    writeBackupFile(join(folder, "hostile.pkibak"), {
      passphrase: PASSPHRASE,
      derived,
      createdAt: NOW.toISOString(),
      schemaVersion: base.schemaVersion,
      manifest: {
        ...base,
        backupId: "hostile",
        snapshotBytes: statSync(snapshot).size,
        snapshotSha256: sha(snapshot),
      },
      snapshotPath: snapshot,
      scrypt: FAST,
    });
    rmSync(snapshot);
    const empty = emptyInstall();
    prepareCanonicalDb(empty);
    const before = sha(join(root, "empty.sqlite"));
    expect(stage("hostile.pkibak", { confirmBackupId: "hostile" }, empty)).toEqual({
      status: "refused",
      code: "foreign-schema",
    });
    expect(sha(join(root, "empty.sqlite"))).toBe(before);
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
    empty.close();
  });

  it("lifts a backup of an older schema to this build's number while staging", () => {
    const older = seeded(join(root, "older.sqlite"), migrations.length - 1);
    const { fileName } = make(older);
    older.close();
    const empty = emptyInstall();
    prepareCanonicalDb(empty);
    expect(stage(fileName, {}, empty)).toMatchObject({ status: "staged" });
    empty.close();
    const staged = openBetterSqlite3(join(data, RESTORE_DIR, STAGED_FILE));
    expect(schemaVersion(staged)).toBe(migrations.length);
    staged.close();
    expect(existsSync(join(data, RESTORE_DIR, PENDING_FILE))).toBe(true);
  });

  it("H01F-C5: a backup whose copy holds no identity key is another installation onto data that holds sources, but is taken onto an empty one", () => {
    const keyless = seeded(join(root, "keyless.sqlite"));
    keyless.run("DELETE FROM identity_key");
    const { fileName } = make(keyless);
    keyless.close();
    expect(stage(fileName)).toEqual({ status: "refused", code: "other-installation" });
    expect(existsSync(join(data, RESTORE_DIR))).toBe(false);
    const empty = emptyInstall();
    prepareCanonicalDb(empty);
    expect(stage(fileName, {}, empty).status).toBe("staged");
    empty.close();
  });

  it("H01F-C6: the staged file keeps this PC's folder and provider address, drops restore.last, and leaves any other setting as the backup had it", () => {
    const other = seeded(join(root, "same.sqlite"));
    writeSetting(other, "backup.folder", "/their/folder");
    writeSetting(other, "providers.openaiCompatible.baseUrl", "https://their.example/v1");
    writeSetting(other, "restore.last", '{"backupId":"x"}');
    writeSetting(other, "wiki.summary", "their-value");
    other.close();
    writeSetting(live, "backup.folder", "/my/folder");
    writeSetting(live, "providers.openaiCompatible.baseUrl", "https://mine.example/v1");
    // the same installation: the backup is of this very database's key
    const mine = openBetterSqlite3(join(root, "same.sqlite"));
    mine.run("UPDATE identity_key SET key = ?", [readKey(live) as Uint8Array]);
    const { fileName } = make(mine);
    mine.close();
    expect(stage(fileName).status).toBe("staged");
    const staged = openBetterSqlite3(join(data, RESTORE_DIR, STAGED_FILE));
    expect(readSetting(staged, "backup.folder")).toBe("/my/folder");
    expect(readSetting(staged, "providers.openaiCompatible.baseUrl")).toBe(
      "https://mine.example/v1",
    );
    expect(readSetting(staged, "restore.last")).toBeUndefined();
    expect(readSetting(staged, "wiki.summary")).toBe("their-value");
    staged.close();
  });

  // 기준선: 처음 33개 마이그레이션이 만드는 스키마 글(sqlite_master의 type·name·tbl_name·sql)의 해시다. 빨개졌다면
  // 이미 머지된 마이그레이션의 SQL 글이 바뀌었거나 번들 SQLite가 스스로 지어 쓰는 스키마 글이 달라졌다는 뜻이고,
  // 이 빌드의 이전 백업이 준비 검사 ⑥에서 foreign-schema로 거절된다. 값을 고쳐 써서 통과시키지 말 것:
  // 준비 검사 ⑥을 먼저 다룬 뒤(BRG spec의 D1) 값을 바꾼다.
  it("BRG-C2: the schema text of the first 33 migrations is the pinned baseline", () => {
    const db = openBetterSqlite3(":memory:");
    migrate(db, migrations.slice(0, 33));
    const lines = db
      .all("SELECT type, name, tbl_name, sql FROM sqlite_master")
      .map((r) => JSON.stringify([r.type, r.name, r.tbl_name, r.sql]))
      .sort();
    db.close();
    expect(createHash("sha256").update(lines.join("\n")).digest("hex")).toBe(
      "32a1f44d77d161841162cc208e21fb6cf64c922a73d7fb162ed4f0f0916eb03f",
    );
  });
});
