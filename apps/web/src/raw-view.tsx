// The 「메일·메신저 원문」 section of the 「원본」 screen (RAW-R9..R11). Everything shown is imported and untrusted:
// it is drawn as React text nodes inside <bdi> or <pre> only, never as markup, a link or a remote resource.
import type { SourceRecordRow, SourceRecordView, SourceThreadResponse } from "@pki/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, type ApiClient } from "./api.ts";
import { attachmentDetailText, evidenceVersionText, UNTRUSTED_BADGE } from "./evidence-text.ts";
import { SameThread } from "./evidence-view.tsx";
import { MoreButton, usePaged } from "./paged-list.tsx";
import {
  kindLabel,
  NO_ATTACHMENT_FILES,
  RAW_EMPTY,
  RAW_FILTERS,
  RAW_GONE,
  RAW_HAS_RAW,
  RAW_LOADING,
  RAW_NOT_GIVEN,
  RAW_ORDER_NOTE,
  RAW_SECTION_TITLE,
  storedRecordJson,
  type RawFilter,
} from "./raw-view-text.ts";

/** One page of the list: the filter "all" sends no `kind`. */
export async function readRecordPage(api: ApiClient, filter: RawFilter, before?: number) {
  const page = await api("sourceRecords", {
    ...(filter === "all" ? {} : { kind: filter }),
    ...(before === undefined ? {} : { before }),
  });
  return { rows: page.records, next: page.next };
}

export type OpenedRecord =
  | { gone: true }
  | { gone: false; view: SourceRecordView; thread: SourceThreadResponse | undefined };

/** One record by its version row, and its thread when there is one; a hidden or deleted one is `gone`. */
export async function openRecord(api: ApiClient, versionId: number): Promise<OpenedRecord> {
  try {
    const view = await api("sourceRecord", { versionId });
    const thread = await api("sourceThread", { versionId }).catch(() => undefined);
    return { gone: false, view, thread };
  } catch (error) {
    if (error instanceof ApiError && error.code === "not-found") return { gone: true };
    throw error;
  }
}

export function RecordDetail({
  opened,
  onOpen,
}: {
  opened: OpenedRecord;
  onOpen: (versionId: number) => void;
}) {
  if (opened.gone) return <p>{RAW_GONE}</p>;
  const { view: v, thread } = opened;
  const m = v.meta;
  return (
    <div aria-label="원문 보기">
      <p>
        <strong>{UNTRUSTED_BADGE}</strong>
      </p>
      <h4>
        <bdi>{v.title}</bdi>
      </h4>
      <ul>
        <li>종류: {kindLabel(m.sourceType ?? "")}</li>
        {m.author !== undefined && (
          <li>
            보낸 사람: <bdi>{m.author}</bdi>
          </li>
        )}
        {m.participants !== undefined && m.participants.length > 0 && (
          <li>
            참여자: <bdi>{m.participants.join(", ")}</bdi>
          </li>
        )}
        {m.createdAt !== undefined && <li>보낸 시각: {m.createdAt}</li>}
        {m.updatedAt !== undefined && <li>고친 시각: {m.updatedAt}</li>}
        {m.threadId !== undefined && (
          <li>
            스레드: <bdi>{m.threadId}</bdi>
          </li>
        )}
        {m.sourceUrl !== undefined && (
          <li>
            원 주소: <bdi>{m.sourceUrl}</bdi>
          </li>
        )}
        <li>
          수집기: <bdi>{v.connectorId}</bdi> · 식별자:{" "}
          <bdi>{v.namespace ? `${v.namespace} / ${v.externalId}` : v.externalId}</bdi>
        </li>
        <li>{evidenceVersionText(v)}</li>
      </ul>
      <h4>첨부</h4>
      {m.attachments !== undefined && m.attachments.length > 0 && (
        <ul aria-label="첨부 목록">
          {m.attachments.map((a, i) => (
            <li key={i}>
              <bdi>{a.name}</bdi> ({attachmentDetailText(a)})
            </li>
          ))}
        </ul>
      )}
      <p>{NO_ATTACHMENT_FILES}</p>
      <h4>본문</h4>
      <pre aria-label="본문">
        <bdi>{v.body}</bdi>
      </pre>
      {thread && <SameThread thread={thread} currentVersionId={v.versionId} onOpen={onOpen} />}
      <h4>저장된 레코드</h4>
      <pre aria-label="저장된 레코드">
        <bdi>{storedRecordJson(v)}</bdi>
      </pre>
      <h4>수집기가 받은 원문</h4>
      {v.raw ? (
        <>
          <p>
            형식: <bdi>{v.raw.mediaType}</bdi>
          </p>
          <pre aria-label="원문">
            <bdi>{v.raw.text}</bdi>
          </pre>
        </>
      ) : (
        <p>{RAW_NOT_GIVEN}</p>
      )}
    </div>
  );
}

export function RecordList({
  rows,
  onOpen,
}: {
  rows: SourceRecordRow[];
  onOpen: (versionId: number) => void;
}) {
  return (
    <ul aria-label="메일·메신저 목록">
      {rows.map((r) => (
        <li key={r.versionId}>
          {kindLabel(r.kind)} · <bdi>{r.title}</bdi>
          {r.author !== undefined && (
            <>
              {" "}
              · <bdi>{r.author}</bdi>
            </>
          )}{" "}
          · 참여자 {r.participants.length}명{r.createdAt !== undefined && <> · {r.createdAt}</>}
          {r.hasRaw && <> · {RAW_HAS_RAW}</>}{" "}
          <button
            type="button"
            aria-label={`${r.title} 원문 보기`}
            onClick={() => onOpen(r.versionId)}
          >
            열기
          </button>
        </li>
      ))}
    </ul>
  );
}

/** `refresh` changes whenever the screen's stored list was read again (an import or a deletion): the list is read again. */
export function RawRecords({ api, refresh }: { api: ApiClient; refresh: unknown }) {
  const [filter, setFilter] = useState<RawFilter>("all");
  const read = useCallback(
    (before?: number) => {
      void refresh;
      return readRecordPage(api, filter, before);
    },
    [api, filter, refresh],
  );
  const list = usePaged(read);
  const [opened, setOpened] = useState<OpenedRecord>();
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const open = useCallback(
    (versionId: number) => {
      const mine = ++latest.current;
      openRecord(api, versionId).then(
        (r) => {
          if (mine !== latest.current) return;
          setError(undefined);
          setOpened(r);
        },
        (e: unknown) =>
          mine === latest.current && setError(e instanceof Error ? e.message : String(e)),
      );
    },
    [api],
  );
  useEffect(() => {
    setOpened(undefined);
    latest.current++;
  }, [refresh, filter]);

  return (
    <div className="group" role="region" aria-label={RAW_SECTION_TITLE}>
      <h2>{RAW_SECTION_TITLE}</h2>
      <div role="group" aria-label="종류 고르기">
        {RAW_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <p>{RAW_ORDER_NOTE}</p>
      {(list.error ?? error) && <p role="alert">불러오지 못했습니다: {list.error ?? error}</p>}
      {list.loading && !list.shown && <p>{RAW_LOADING}</p>}
      {list.shown?.rows.length === 0 && <p>{RAW_EMPTY}</p>}
      {list.shown && list.shown.rows.length > 0 && (
        <RecordList rows={list.shown.rows} onOpen={open} />
      )}
      <MoreButton
        next={list.shown?.next ?? null}
        loading={list.loading}
        onMore={list.more}
        label="메일·메신저"
      />
      {opened && <RecordDetail opened={opened} onOpen={open} />}
    </div>
  );
}
