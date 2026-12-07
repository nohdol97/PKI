// RAW-C8 (R9..R11) in the browser: a synthetic mail and messenger JSONL is imported on the 원본 screen; the
// 「메일·메신저 원문」 section lists the mail with its raw MIME text, and a messenger message shows its thread
// in time order. The page sends no request outside its own origin.
import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer, type ViteDevServer } from "vite";
import { webConfig } from "../dev/dev-server.ts";

const FIXTURE = resolve(import.meta.dirname, "../../../fixtures/raw-view.jsonl");

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createNetServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

let dir: string;
let vite: ViteDevServer;
let port: number;

test.beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "pki-e2e-raw-"));
  port = await freePort();
  writeFileSync(join(dir, "empty.jsonl"), "");
  vite = await createServer({
    ...webConfig({ port, dataDir: join(dir, "data"), fixtures: join(dir, "empty.jsonl") }),
    configFile: false,
    logLevel: "warn",
  });
  await vite.listen();
});
test.afterEach(async () => {
  await vite.close();
  rmSync(dir, { recursive: true, force: true });
});

test("shows a mail's raw text and a messenger thread in the raw section, with no outside request", async ({
  page,
}) => {
  const origin = `http://127.0.0.1:${port}`;
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith("data:")) outside.push(r.url());
  });

  await page.goto(origin);
  await page.getByRole("navigation").getByRole("button", { name: "원본" }).click();
  await page.getByLabel("JSONL 파일 가져오기").setInputFiles(FIXTURE);
  const section = page.getByRole("region", { name: "메일·메신저 원문" });
  await expect(section.getByText("이 PC에 최근에 들어온 순")).toBeVisible();

  await section.getByRole("button", { name: "메일", exact: true }).click();
  await expect(
    section.getByRole("list", { name: "메일·메신저 목록" }).getByRole("listitem"),
  ).toHaveCount(1);
  await section.getByRole("button", { name: "[RAW] 배포 일정 공유 원문 보기" }).click();
  await expect(section.getByLabel("본문", { exact: true })).toContainText(
    "배포는 금요일 오후에 진행합니다.",
  );
  await expect(section.getByLabel("원문", { exact: true })).toContainText(
    "Subject: [RAW] 배포 일정 공유",
  );
  await expect(section.getByLabel("원문", { exact: true })).toContainText(
    "Content-Type: text/plain",
  );

  await section.getByRole("button", { name: "메신저", exact: true }).click();
  await expect(
    section.getByRole("list", { name: "메일·메신저 목록" }).getByRole("listitem"),
  ).toHaveCount(2);
  await section.getByRole("button", { name: "배포 채널 첫 메시지 원문 보기" }).click();
  await expect(section.getByText("수집기가 원문을 넘기지 않았습니다.")).toBeVisible();
  const thread = section.getByRole("list", { name: "같은 스레드" });
  await expect(thread.getByRole("listitem")).toHaveText([
    /배포 채널 첫 메시지.*보는 중/,
    /배포 채널 답변/,
  ]);

  expect(outside).toEqual([]);
});
