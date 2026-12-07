// GRA-C10 (R13, R15) in the browser: on 그룹 자산 the user makes a group and puts one original into it; on 원본
// the search filtered by that group shows only that original, with the group's name beside it. One browser flow
// (not in the electron project's testMatch). The data directory is seeded with the V02 fixtures (set "plain").
import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { webConfig } from "../dev/dev-server.ts";
import { freePort, ROOT } from "./v02-screens.ts";

const SEED = join(ROOT, "backend/src/v02-seed.e2e.ts");
const GROUP = "법무팀";
const PUT = "물결 API 일정";
const OTHER = "미리내 프로젝트 구조";

let dir: string;
let vite: ViteDevServer;
let port: number;

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "pki-e2e-owner-groups-"));
  const dataDir = join(dir, "data");
  const seeded = spawnSync(process.execPath, [SEED, "--data-dir", dataDir, "--set", "plain"], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
  });
  expect(seeded.status).toBe(0);
  writeFileSync(join(dir, "empty.jsonl"), "");
  port = await freePort();
  vite = await createServer({
    ...webConfig({ port, dataDir, fixtures: join(dir, "empty.jsonl") }),
    configFile: false,
    logLevel: "warn",
  });
  await vite.listen();
});
test.afterEach(async () => {
  await vite.close();
  rmSync(dir, { recursive: true, force: true });
});

test("owner-groups.e2e: make a group, put one original in it, filter 원본 search by that group", async ({
  page,
}) => {
  const nav = page.getByRole("navigation");
  await page.goto(`http://127.0.0.1:${port}`);

  await nav.getByRole("button", { name: "그룹 자산" }).click();
  await expect(page.getByRole("heading", { name: "그룹 자산", level: 1 })).toBeVisible();
  await expect(page.getByText("그룹 자산은 이 PC에만 저장됩니다.")).toBeVisible();
  await page.getByLabel("새 그룹 이름").fill(GROUP);
  await page.getByRole("button", { name: "만들기" }).click();
  await expect(page.getByRole("list", { name: "그룹 목록" }).getByText(GROUP)).toBeVisible();
  await page.getByRole("button", { name: `${PUT} 그룹에 넣기` }).click();
  await expect(
    page.getByRole("button", { name: new RegExp(`^${GROUP} · 로컬 · 1$`) }),
  ).toBeVisible();

  await nav.getByRole("button", { name: "원본" }).click();
  await page.getByLabel("소유").selectOption({ label: GROUP });
  await page.getByLabel("검색어").fill("물결");
  await page.getByRole("button", { name: "검색" }).click();
  // the stored originals are the rows with a delete button (the connector table has rows too)
  const rows = page.getByRole("row").filter({ has: page.getByRole("button", { name: /삭제$/ }) });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(PUT);
  await expect(rows.first()).toContainText(GROUP);
  await expect(page.getByText(OTHER)).toHaveCount(0);
});
