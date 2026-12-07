// Wording of the 「원본」 screen's raw view (RAW-R9, R10): provisional, held here so the screen has labels only.
import type { SourceRecordView } from "@pki/contracts";

export const RAW_SECTION_TITLE = "메일·메신저 원문";
export const RAW_ORDER_NOTE = "이 PC에 최근에 들어온 순으로 보입니다.";
export const RAW_EMPTY = "저장된 메일·메신저 레코드가 없습니다.";
export const RAW_LOADING = "메일·메신저 레코드를 불러오는 중입니다.";
export const RAW_NOT_GIVEN = "수집기가 원문을 넘기지 않았습니다.";
export const RAW_GONE = "지워졌거나 볼 수 없는 원본입니다.";
export const RAW_HAS_RAW = "원문 있음";
export const NO_ATTACHMENT_FILES = "제품은 첨부 파일을 갖고 있지 않습니다.";

export type RawFilter = "all" | "mail" | "messenger";
export const RAW_FILTERS: readonly { value: RawFilter; label: string }[] = [
  { value: "all", label: "전체" },
  { value: "mail", label: "메일" },
  { value: "messenger", label: "메신저" },
];

export const kindLabel = (kind: string): string =>
  kind === "mail" ? "메일" : kind === "messenger" ? "메신저" : kind;

/** The stored record as the server gave it, without the Connector's raw text (RAW-D8). */
export const storedRecordJson = (view: SourceRecordView): string =>
  JSON.stringify({ ...view, raw: undefined }, null, 2);
