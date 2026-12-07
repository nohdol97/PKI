// RAW-C6, C7 (R9..R11): the raw view's reads go through the API with the chosen kind, a record is opened by its
// version row, and every imported text (title, body, raw, JSON) reaches the page as text, never as an element.
import type { SourceRecordView } from "@pki/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ApiClient } from "./api.ts";
import { openRecord, readRecordPage, RecordDetail, RecordList } from "./raw-view.tsx";
import { RAW_GONE, RAW_NOT_GIVEN } from "./raw-view-text.ts";

const MARKUP =
  '<img src="https://example.invalid/x.png"><script>alert(1)</script><a href="https://example.invalid">x</a>';
const view = (over: Partial<SourceRecordView> = {}): SourceRecordView => ({
  versionId: 3,
  version: 1,
  latestVersion: 1,
  connectorId: "conn-raw",
  namespace: "",
  externalId: "<raw-1@mail.example.test>",
  revision: null,
  recordSchemaVersion: 2,
  contentHash: "sha256:abc",
  accessScope: ["group:raw-team"],
  title: "[RAW] 배포 일정",
  body: "본문 합성 자료",
  blocks: null,
  meta: {
    sourceType: "mail",
    author: "kim.sample@example.test",
    participants: ["kim.sample@example.test", "team@example.test"],
    createdAt: "2026-12-07T09:00:00+09:00",
    attachments: [{ name: "schedule.pdf", mediaType: "application/pdf", size: 2048 }],
  },
  raw: { mediaType: "message/rfc822", text: "Subject: 원문 머리말\r\n\r\n본문" },
  ...over,
});

describe("raw view reads (RAW-C6)", () => {
  it("sends the chosen kind, and no kind for 전체", async () => {
    const api = vi.fn(async () => ({ records: [], next: null }));
    await readRecordPage(api as unknown as ApiClient, "mail");
    expect(api).toHaveBeenLastCalledWith("sourceRecords", { kind: "mail" });
    await readRecordPage(api as unknown as ApiClient, "all", 9);
    expect(api).toHaveBeenLastCalledWith("sourceRecords", { before: 9 });
  });

  it("opens a record by its version row with its thread; hidden is gone; a thread failure leaves the line out", async () => {
    const api = vi.fn(async (name: string) => {
      if (name === "sourceRecord") return view();
      throw new ApiError("internal-error", 500);
    });
    const opened = await openRecord(api as unknown as ApiClient, 3);
    expect(api).toHaveBeenCalledWith("sourceRecord", { versionId: 3 });
    expect(api).toHaveBeenCalledWith("sourceThread", { versionId: 3 });
    expect(opened).toEqual({ gone: false, view: view(), thread: undefined });

    const hidden = vi.fn(async () => {
      throw new ApiError("not-found", 404);
    });
    const gone = await openRecord(hidden as unknown as ApiClient, 4);
    expect(gone).toEqual({ gone: true });
    expect(renderToStaticMarkup(<RecordDetail opened={gone} onOpen={() => undefined} />)).toContain(
      RAW_GONE,
    );
  });

  it("shows the header, attachments, body, stored JSON and raw; null raw says the Connector gave none", () => {
    const thread = {
      messages: [
        { versionId: 3, title: "첫 메시지" },
        { versionId: 5, title: "답장" },
      ],
      participants: [],
    };
    const html = renderToStaticMarkup(
      <RecordDetail opened={{ gone: false, view: view(), thread }} onOpen={() => undefined} />,
    );
    for (const text of [
      "kim.sample@example.test",
      "schedule.pdf",
      "application/pdf, 2048바이트",
      "본문 합성 자료",
      "message/rfc822",
      "Subject: 원문 머리말",
      "같은 스레드",
      "&quot;contentHash&quot;",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("&quot;raw&quot;");
    expect(html).not.toContain(RAW_NOT_GIVEN);
    const none = renderToStaticMarkup(
      <RecordDetail
        opened={{ gone: false, view: view({ raw: null }), thread: undefined }}
        onOpen={() => undefined}
      />,
    );
    expect(none).toContain(RAW_NOT_GIVEN);
  });
});

describe("raw view draws imported text only as text (RAW-C7)", () => {
  it("makes no img, script, a or iframe element out of title, body, raw or the list row", () => {
    const hostile = view({
      title: MARKUP,
      body: MARKUP,
      meta: {
        sourceType: "mail",
        author: MARKUP,
        sourceUrl: MARKUP,
        attachments: [{ name: MARKUP, mediaType: "x/y", size: 1 }],
      },
      raw: { mediaType: "message/rfc822", text: MARKUP },
    });
    const html =
      renderToStaticMarkup(
        <RecordDetail
          opened={{ gone: false, view: hostile, thread: undefined }}
          onOpen={() => undefined}
        />,
      ) +
      renderToStaticMarkup(
        <RecordList
          rows={[
            {
              versionId: 3,
              kind: "mail",
              title: MARKUP,
              author: MARKUP,
              participants: [],
              hasRaw: true,
            },
          ]}
          onOpen={() => undefined}
        />,
      );
    expect(html).not.toMatch(/<(img|script|a|iframe)[\s>]/i);
    expect(html).toContain("&lt;img src=");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
