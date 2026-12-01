// DBE-C7, C7a, C8 (R5a, R6, R7, R8): a start that cannot unlock the database changes nothing in the data folder; a keyed
// start on an empty profile encrypts the canonical file and the vector index and reports it. The real
// `bootBackend` on real files with a key source double. Strict `it.fails` markers (DBE T0 scaffold, ADR 067):
// DBE-T1 removes them.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { routes, type DatabaseKeyRead } from "@pki/contracts";
import { classifyDatabaseFile } from "@pki/storage";
import { openBetterSqlite3 } from "@pki/storage/adapters";
import { FakeEmbedder, send } from "@pki/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bootBackend } from "./boot.ts";
import {
  KEY_A,
  KEY_B,
  fakeKeySource,
  plainHeaderFiles,
  seedCanonical,
  treeDigest,
} from "./dbe.test-support.ts";
import { NO_SECRET_STORE } from "./secret-sources.ts";
import { startFailureReport } from "./start-failure.ts";

const TOKEN = "d".repeat(43);
let root: string;
let booted: Awaited<ReturnType<typeof bootBackend>> | undefined;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pki-dbe-boot-"));
});
afterEach(async () => {
  await booted?.server.close();
  booted?.db.close();
  booted = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** A data folder with what an ordinary start would delete (a snapshot, a vector file, a restore leftover). */
function lockedProfile(name: string, canonical: () => void): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "backup-tmp"), { recursive: true });
  mkdirSync(join(dir, "vectors"));
  mkdirSync(join(dir, "restore"));
  canonical();
  writeFileSync(join(dir, "backup-tmp", "x.sqlite"), Buffer.alloc(512, 1));
  writeFileSync(join(dir, "vectors", "index.sqlite"), Buffer.alloc(512, 2));
  writeFileSync(join(dir, "restore", "staged.sqlite"), Buffer.alloc(512, 3));
  return dir;
}

/** The failure reason of a start that was refused; "started" when it was not. */
async function refusedReason(
  dataDir: string,
  keys: ReturnType<typeof fakeKeySource>,
): Promise<string | undefined> {
  try {
    booted = await bootBackend({
      dataDir,
      token: TOKEN,
      allowedOrigins: [],
      secrets: NO_SECRET_STORE,
      databaseKey: keys,
    });
  } catch (error) {
    return startFailureReport(error).reason;
  }
  return "started";
}

describe("a locked start (DBE-R6)", () => {
  it.fails("DBE-C7 a locked start creates, changes and deletes nothing", async () => {
    const missing = lockedProfile(
      "missing",
      () => writeFileSync(join(root, "missing", "pki.sqlite"), Buffer.alloc(4096, 0xa7)), // encrypted-looking
    );
    const before = treeDigest(missing);
    expect(await refusedReason(missing, fakeKeySource({ state: "missing" }))).toBe(
      "db-key-missing",
    );
    expect(treeDigest(missing)).toEqual(before);

    const wrong = lockedProfile("wrong", () =>
      seedCanonical(join(root, "wrong", "pki.sqlite"), "unrelated", KEY_A),
    );
    const answer: DatabaseKeyRead = { state: "present", key: KEY_B };
    const beforeWrong = treeDigest(wrong);
    expect(await refusedReason(wrong, fakeKeySource(answer))).toBe("db-key-wrong");
    expect(treeDigest(wrong)).toEqual(beforeWrong);
  });
});

/**
 * Two data folders holding a crash image of a keyed canonical file: the main file and a hot `-journal`
 * copied while a transaction that created and filled `dbe_probe` was spilling pages (spec F13).
 */
function hotJournalProfiles(): [string, string] {
  const live = join(root, "live");
  mkdirSync(live);
  const file = join(live, "pki.sqlite");
  seedCanonical(file, "unrelated", KEY_A);
  const dirs: [string, string] = [join(root, "crash-right"), join(root, "crash-wrong")];
  const db = openBetterSqlite3(file, { key: KEY_A });
  try {
    db.exec("PRAGMA cache_size = 2");
    expect(() =>
      db.transaction(() => {
        db.exec("CREATE TABLE dbe_probe (body TEXT)");
        for (let i = 0; i < 400; i++) db.run("INSERT INTO dbe_probe VALUES (?)", ["p".repeat(500)]);
        expect(existsSync(`${file}-journal`)).toBe(true);
        for (const dir of dirs) {
          mkdirSync(dir);
          copyFileSync(file, join(dir, "pki.sqlite"));
          copyFileSync(`${file}-journal`, join(dir, "pki.sqlite-journal"));
        }
        throw new Error("crash");
      }),
    ).toThrow("crash");
  } finally {
    db.close();
  }
  return dirs;
}

describe("a start after a crash mid-write (DBE-R5a)", () => {
  it.fails(
    "DBE-C7a a hot journal does not lock the right key and is never played back with a wrong one",
    async () => {
      const [right, wrong] = hotJournalProfiles();
      const beforeWrong = treeDigest(wrong);
      const reason = await refusedReason(wrong, fakeKeySource({ state: "present", key: KEY_B }));
      expect(["db-key-wrong", "db-unreadable"]).toContain(reason);
      expect(treeDigest(wrong)).toEqual(beforeWrong);

      expect(await refusedReason(right, fakeKeySource({ state: "present", key: KEY_A }))).toBe(
        "started",
      );
      expect(existsSync(join(right, "pki.sqlite-journal"))).toBe(false);
      expect(booted?.db.all("SELECT name FROM sqlite_master WHERE name = 'dbe_probe'")).toEqual([]);
    },
  );
});

describe("a keyed start (DBE-R7, R8)", () => {
  it.fails(
    "DBE-C8 a keyed start encrypts the canonical file and the vector index and reports it",
    async () => {
      const dataDir = join(root, "fresh");
      const embedder = new FakeEmbedder();
      await embedder.prepare({ kind: "download" }, new AbortController().signal);
      booted = await bootBackend({
        dataDir,
        token: TOKEN,
        allowedOrigins: [],
        secrets: NO_SECRET_STORE,
        providers: [],
        embedder,
        vectorIndexing: true,
        databaseKey: fakeKeySource("missing-then-create"),
      });
      expect(classifyDatabaseFile(join(dataDir, "pki.sqlite"))).toBe("encrypted");
      expect(classifyDatabaseFile(join(dataDir, "vectors", "index.sqlite"))).toBe("encrypted");
      const { port } = booted.server;
      const settings = await send(port, routes.settings.path, {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${TOKEN}`,
      });
      expect(settings.body).toMatchObject({ databaseEncryption: "applied" });
      expect(plainHeaderFiles(dataDir)).toEqual([]);
    },
  );
});
