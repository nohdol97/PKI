// Words for the 그룹 자산 tab and the owner picker (GRA-R13..R15). The API sends codes; each gets a fixed text here.
import type { OwnerDirectory, OwnerGroupError } from "@pki/contracts";

export const GROUPS_LOCAL_ONLY =
  "그룹 자산은 이 PC에만 저장됩니다. 다른 구성원과 주고받는 기능은 없습니다.";
export const GROUPS_SITE_MANAGED = "그룹은 배포처가 관리합니다.";
export const GROUPS_REFRESH = "새로 고침";
export const GROUPS_EMPTY = "아직 그룹이 없습니다.";
export const GROUPS_PERSONAL = "개인 원본";
export const GROUPS_CREATE_LABEL = "새 그룹 이름";
export const GROUPS_CREATE = "만들기";
export const GROUPS_RENAME_LABEL = "그룹 이름";
export const GROUPS_RENAME = "이름 바꾸기";
export const GROUPS_REMOVE = "그룹 지우기";
export const GROUPS_REMOVE_CONFIRM_YES = "지우기";
export const GROUPS_REMOVE_CONFIRM_NO = "취소";
export const GROUPS_SOURCES_EMPTY = "이 목록에 원본이 없습니다.";
export const GROUPS_TO_PERSONAL = "개인 자산으로";
export const GROUPS_ASSIGN_TARGET = "넣을 그룹";
export const GROUPS_ASSIGN = "그룹에 넣기";
export const GROUPS_INSTANCE_HEAD = "수집기의 기본 그룹";
export const GROUPS_INSTANCE_OWNER = "기본 소유";
export const OWNER_FILTER_LABEL = "소유";
export const OWNER_FILTER_ALL = "전체";
export const OWNER_FILTER_PERSONAL = "개인";

export const ORIGIN_TEXT = { local: "로컬", site: "배포처" } as const;
export const INACTIVE_TEXT = "소속 아님";

export const directoryNoticeText = (directory: OwnerDirectory): string | null =>
  directory.state === "ready"
    ? GROUPS_SITE_MANAGED
    : directory.state === "unavailable"
      ? `${GROUPS_SITE_MANAGED} ${
          directory.reason === "directory-invalid"
            ? "배포처 그룹 목록의 모양이 올바르지 않아 그룹을 갱신하지 못했습니다. 저장된 그룹은 그대로입니다."
            : "배포처 그룹 목록을 읽지 못했습니다. 저장된 그룹은 그대로입니다."
        }`
      : null;

const REFUSAL_TEXT: Record<OwnerGroupError, string> = {
  "site-managed": GROUPS_SITE_MANAGED,
  "group-inactive": "소속이 아닌 그룹에는 원본을 넣을 수 없습니다.",
  "group-unknown": "그 그룹을 찾을 수 없습니다.",
  "name-invalid": "그룹 이름이 올바르지 않습니다.",
  "name-taken": "같은 이름의 그룹이 이미 있습니다.",
};
export const refusalText = (code: string): string =>
  (REFUSAL_TEXT as Record<string, string | undefined>)[code] ?? `처리하지 못했습니다: ${code}`;

export const removeConfirmText = (sources: number) =>
  `원본 ${sources}개가 개인 자산으로 돌아갑니다. 그룹을 지울까요?`;
export const removedText = (reverted: number) =>
  `그룹을 지웠습니다. 원본 ${reverted}개가 개인 자산으로 돌아갔습니다.`;
