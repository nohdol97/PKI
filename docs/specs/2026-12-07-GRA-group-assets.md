# 스펙: 그룹 자산(GRA) — 원본의 소유 구분(개인·그룹), 「그룹 자산」 탭, 프로그램 전체의 표시와 걸러 보기, 배포처 그룹 디렉터리

- 날짜: 2026-12-07 / 상태: **확정** — 결정 D1~D12는 잠정 결정(사용자 확인 전, 「바꾸려면」 열대로 바꿀 수 있음)
- 관련: [ADR 0028](../adr/0028-owner-groups-as-source-label.md)(이 스펙의 구조 결정), [ADR 0018](../adr/0018-fork-registration-at-build-time.md)(포크 등록), [I04 spec](2026-11-21-I04-invalidation.md)(계보와 `visible`), [I05 spec](2026-11-22-I05-site-connector-registration.md)(`SiteRegistration`), [site-setup.md](../site-setup.md) S50·S21, [ownership.md](../ownership.md)
- 번호: 요구사항 `GRA-R<n>`, 완료 기준 `GRA-C<n>`, 결정 `GRA-D<n>`, 작업 `T0`~`T3`
- 기준 코드: `origin/main` `49028203`. 합성 데이터만 쓴다.

| 말 | 뜻 |
|---|---|
| 자산 | 원본(`sources`)과 거기서 만들어진 것(근거, 항목·사실·관계, Insight, 위키·점검 투영, 알림) |
| 소유 구분 | 원본 하나가 **개인** 것인지 **어느 그룹** 것인지. 원본에만 적는다. 파생물은 적지 않고 계보의 원본에서 그때그때 읽는다 |
| 그룹 | 소유 구분의 한 값. 코드 이름은 `ownerGroup`이다. 이미 있는 "묶음(항목 합치기, `entity-groups.ts`)"과 다른 것이다 |
| 소유 키 | `"personal"` 또는 그룹 ID(`local:<값>`, `site:<값>`) 문자열 하나 |
| 로컬 그룹 | 사용자가 탭에서 직접 만든 그룹(`origin = local`) |
| 배포처 그룹 | 배포처의 그룹 디렉터리가 알려 준 그룹(`origin = site`) |
| 그룹 디렉터리 | 포크 등록의 새 선택 필드 `ownerGroups`. "지금 이 PC의 사용자가 속한 그룹"을 답한다 |
| 소속 아님 | 디렉터리의 최근 답에 없는 배포처 그룹의 상태(`inactive`) |

## 배경

지금 자산에는 "누구 것인가"를 적는 칸이 없다. 접근을 가르는 축은 `sources.access_scope` 하나이고, 이것은 "원 시스템에서 누가 볼 수 있는가"이지 "개인 자료인가 팀 자료인가"가 아니다. 사용자는 그룹별 자산을 관리하는 탭과, 그룹 자산이 개인 자산과 함께 프로그램 전체에서 쓰이기를 요청했다. 조직을 어떻게 나누는지는 배포처가 정한다.

## 목표

1. 원본마다 소유 구분(개인 또는 그룹 하나)을 가진다. 파생물은 계보로 물려받는다.
2. 새 탭 「그룹 자산」에서 그룹과 그룹별 원본을 보고, 원본을 그룹에 넣고 빼며, 수집기의 기본 그룹을 정한다.
3. 그룹 자산은 지금의 모든 읽기(홈·알림·위키·점검·질문·탐색·지식 검토·근거 보기)에 개인 자산과 함께 나온다. 원본이 보이는 자리에는 소유 구분이 표시되고, 원본 찾기·질문·탐색은 "전체 / 개인 / 그룹 하나"로 걸러 볼 수 있다.
4. 그룹이 무엇인지는 공용 저장소가 정하지 않는다. 배포처는 그룹 디렉터리 하나를 등록해 그룹 목록을 준다. 등록이 없으면 사용자가 로컬 그룹을 만들어 쓴다(오프라인과 시험에서 동작).

## 하지 않는 것

- **그룹 자산을 구성원의 PC 사이에 주고받기(공유 저장소, 동기화, 묶음 내보내기·가져오기).** 그룹 자산은 이 PC의 정본 DB에만 있다. 탭이 이 사실을 문장으로 알린다(R14). 다시 볼 조건은 ADR 0028.
- **소유 구분으로 접근을 막기.** 소유 구분은 표시이고 걸러 보기의 기준이다. 보여도 되는지는 지금처럼 `access_scope`와 `ScopePolicy`(S21)만 정한다(D2).
- **한 PC의 여러 사용자, 로그인, 사용자별 권한.** 한 PC 한 사람 전제는 그대로다.
- **원본 하나가 여러 그룹에 속하기, 그룹의 계층.** 원본 하나에 소유 키 하나다(D4).
- **수집기가 레코드마다 그룹을 알려 주는 규격 변경**(Connector SDK). 수집기 인스턴스의 기본 그룹(R6)까지만 한다.
- **그룹을 지우면서 그 원본을 함께 지우기.** 원본 삭제는 지금의 「원본」 삭제 길 하나뿐이다.
- **Insight·위키·점검·알림 카드마다의 소유 표시와 걸러 보기.** 이 자산들의 소유는 근거 보기에서 원본의 표시로 드러난다(D6).
- **소유 구분에 따른 Provider 전송 등급의 차이.** 등급은 지금처럼 `access_scope`에서만 나온다(D10).

## 확인된 사실 (이 작업 트리에서 읽은 것, 2026-12-07)

- F1. `storage/src/migrations.ts`에 소유·사용자·그룹 칸이 없다(`lease_owner`는 작업 임대). 최신 스키마는 v33이다.
- F2. `ScopePolicy.allows(scopes, purpose)`는 보는 사람을 받지 않는다(`storage/src/derivatives.ts`). "보는 사람이 그룹에 속하는가"를 이 규칙에 실으려면 서명을 바꾸거나 범위 값에 그룹 표식을 섞어야 하고, 섞은 값은 `ScopeGrading`이 모르는 범위로 보아 가장 엄격한 등급을 준다. 그래서 소유 구분은 범위와 다른 칸에 둔다(D2, D3).
- F3. 모든 읽기는 `DerivativeRegistry.visible(db, refs, purpose)`를 지난다. 질문은 `createAskReads(db, registry)`, 탐색은 `createExploreReads(db, registry, gate)`, 원본 찾기는 `createReadGate(db, registry)`가 같은 등록부를 받는다. 등록부를 한 번 감싸면 세 길이 모두 걸러진다(D5).
- F4. `apps/desktop/src/data-removal.ts`는 데이터 폴더를 통째로 지운다(표식 `pki.sqlite`). 백업은 정본 파일 전체의 사본이다. 정본의 새 테이블·칸은 둘 다에 저절로 들어가며 따로 고칠 것이 없다.
- F5. `site-setup.md`의 가장 큰 항목 번호는 S49다(I06S). 새 항목은 S50이다.
- F6. 메뉴 화면은 `apps/web/src/App.tsx`의 `SCREENS`에 있고, `apps/web/src/shell.test.tsx`와 `apps/web/e2e/a11y.e2e.ts`(`STACK_A`, `MENU_LENGTH`)가 화면 이름을 낱낱이 센다. 새 탭은 둘에 더해야 한다.
- F7. `sources` 행을 만드는 곳은 셋이다(`storage/src/sources.ts`, `storage/src/identity.ts`의 두 곳). 마이그레이션에는 이미 트리거가 쓰인다.
- F8. `SiteRegistration`(`backend/src/site-registration.ts`)의 모든 필드는 선택이고, 위반은 등록이 쓴 내용을 싣지 않는 고정 코드로만 알린다.

## 결정 (모두 잠정)

| 번호 | 결정 | 이유 | 바꾸려면 |
|---|---|---|---|
| D1 | 로컬 우선을 유지한다. 그룹 자산도 같은 정본 DB에 있고, 공유 저장소나 여러 사용자 실행은 없다 | 지금 구조 전체(백업, 삭제, 암호화, 전송 동의)가 한 PC 한 사람 위에 서 있다 | ADR 0028의 "다시 볼 조건". 전송 통로를 포크 등록의 새 필드로 더한다 |
| D2 | 소유 구분은 **표시**이고 접근 통제가 아니다. 소속 아님이 된 그룹의 자산도 계속 보인다 | 자료는 이 사용자가 자기 권한으로 가져와 자기 PC에 있다. 숨겨도 보호가 되지 않는다. 권한을 잃은 자료를 거두는 길은 이미 있다(`access_scope`·`ScopePolicy`, 권한 상실 tombstone) | 배포처가 "그룹을 떠나면 못 보게"를 원하면 S21의 규칙과 수집기의 권한 상실 통지로 한다. 공용 쪽에서 막으려면 R9를 "소속 아님 그룹의 원본은 `visible`에서 뺀다"로 고치고 감싼 등록부(D5)에 조건 하나를 더한다 |
| D3 | 소유 키는 `sources.owner_group_id`(NULL = 개인) 한 칸에 둔다. `access_scope`에 섞지 않는다 | F2. 파생물은 계보로 읽으므로 원본을 옮겨도 다시 만들 것이 없다 | — |
| D4 | 원본 하나에 소유 키 하나 | 여럿이면 수·걸러 보기·옮기기의 뜻이 모두 갈린다. 요청에 없다 | 이음 테이블로 바꾸는 마이그레이션. 소유 키 배열은 응답에 이미 있다(R10) |
| D5 | 걸러 보기는 등록부를 감싼 것 하나로 한다: `visible`의 답에서 "계보의 원본 가운데 하나라도 그 소유 키인 것"만 남긴다 | F3. 읽는 길마다 조건을 넣지 않는다. 범위 판정을 지난 것만 거르므로 가려진 것을 드러내지 못한다 | 계보 전부가 그 소유여야 남기려면 감싼 함수의 `some`을 `every`로 |
| D6 | 표시는 원본이 보이는 자리(「원본」 목록·찾기, 질문의 출처, 탐색의 항목 목록·원본 보기, 근거 보기)에만 한다. 걸러 보기는 원본 찾기·질문·탐색 셋 | 카드마다 응답 모양을 바꾸면 계약 변경이 화면 수만큼 는다. 근거 보기가 모든 파생물의 소유를 이미 보여 준다 | 화면별 후속 이슈로 응답에 `owners`를 더한다 |
| D7 | 그룹을 지우면 그 원본은 **개인으로 돌아간다**. 지워지는 원본은 없다 | 지우기 한 번이 자료를 잃게 하면 안 된다 | 함께 지우기는 별도 spec(삭제 장부·tombstone을 지나야 한다) |
| D8 | 디렉터리가 등록되면 로컬 그룹을 새로 만들거나 이름을 바꿀 수 없다(`site-managed`). 이미 있는 로컬 그룹은 남고 지울 수 있다. 원본을 넣고 빼는 것은 언제나 사용자가 한다 | 조직의 구분은 배포처가 정한다. 무엇이 그룹 자료인지는 가져온 사람이 안다 | 등록 필드에 `allowLocalGroups` 같은 값을 더한다(지금은 요구가 없다) |
| D9 | 디렉터리는 시작 뒤에 한 번, 그리고 탭의 "새로 고침"으로만 묻는다. 실패하면 `unavailable`로 알리고 저장된 그룹은 그대로 둔다 | 디렉터리가 꺼져도 시작과 오프라인 읽기가 막히면 안 된다 | 주기 작업으로 묻게 하려면 `schedules`에 종류 하나 |
| D10 | 소유 구분은 전송 등급·동의에 영향을 주지 않는다 | 등급의 근거는 `access_scope` 하나여야 한다(F2) | `ScopeGrading`의 입력을 넓히는 별도 spec |
| D11 | 수집기 인스턴스의 기본 그룹은 **새로 생기는 원본에만** 적용한다 | 이미 있는 원본을 조용히 옮기지 않는다 | 탭에 "이 수집기의 원본 모두 옮기기"를 더한다 |
| D12 | 걸러 보기의 선택은 화면마다의 상태이고 저장하지 않는다. 기본은 전체 | 설정 키와 그 마이그레이션을 만들지 않는다 | `settings`에 키 하나 |

## 공개 인터페이스

```mermaid
flowchart LR
  DIR["그룹 디렉터리 (포크 등록 ownerGroups)"] -->|"소속 그룹 목록"| GROUPS["owner_groups 표"]
  TAB["그룹 자산 탭"] -->|"만들기·이름·지우기"| GROUPS
  TAB -->|"넣기·빼기"| SRC["sources.owner_group_id"]
  INST["connector_instances.owner_group_id"] -->|"새 원본의 기본값"| SRC
  GROUPS -->|"이름·상태"| LABEL["소유 표시"]
  SRC -->|"계보로 읽음"| LABEL
  SRC -->|"계보로 읽음"| WRAP["걸러 보는 등록부 (visible 뒤)"]
  WRAP --> READS["원본 찾기·질문·탐색"]
  LABEL --> READS
```

### 저장 (마이그레이션 v35)

- `owner_groups(id TEXT PRIMARY KEY, name TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('local','site')), state TEXT NOT NULL CHECK (state IN ('active','inactive')), created_at TEXT NOT NULL)`
- `sources.owner_group_id TEXT REFERENCES owner_groups(id)` — NULL이 개인. 있던 원본은 모두 NULL.
- `connector_instances.owner_group_id TEXT REFERENCES owner_groups(id)` — 새 원본의 기본값.
- `owner_group_state(id INTEGER PRIMARY KEY CHECK (id = 1), directory_state TEXT NOT NULL, reason TEXT, synced_at TEXT)` — 디렉터리의 마지막 결과.

### 계약 (`packages/contracts/src/owner-groups.ts`, `routes`에 등록)

```ts
/** "personal", 또는 그룹 ID("local:…", "site:…"). */
export const OwnerKeySchema = z.string().min(1).max(200);

export const OwnerGroupSchema = z.object({
  id: z.string(), name: z.string(),
  origin: z.enum(["local", "site"]), state: z.enum(["active", "inactive"]),
  /** 지금 보여도 되는(`visible`, display) 원본의 수. */
  sources: z.int().nonnegative(),
});
export const OwnerDirectorySchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("local") }),                       // 디렉터리 없음: 로컬 그룹을 쓴다
  z.object({ state: z.literal("ready"), syncedAt: z.string() }),
  z.object({ state: z.literal("unavailable"),
             reason: z.enum(["directory-failed", "directory-invalid"]),
             syncedAt: z.string().nullable() }),
]);
export const OwnerGroupsResponseSchema = z.object({
  directory: OwnerDirectorySchema,
  groups: z.array(OwnerGroupSchema),
  personalSources: z.int().nonnegative(),
  instances: z.array(z.object({ connectorId: z.string(), owner: OwnerKeySchema })),
});
export const OWNER_GROUP_ERRORS =
  ["site-managed", "group-inactive", "group-unknown", "name-invalid", "name-taken"] as const;
```

| 이름 | 방식·경로 | 요청 | 답 |
|---|---|---|---|
| `ownerGroups` | GET `/api/owner-groups` | — | `OwnerGroupsResponse` |
| `refreshOwnerGroups` | POST `/api/owner-groups/refresh` | — | `OwnerGroupsResponse`(디렉터리를 다시 물은 뒤) |
| `createOwnerGroup` | POST `/api/owner-groups/create` | `{ name }` | `{ id }` |
| `renameOwnerGroup` | POST `/api/owner-groups/rename` | `{ id, name }` | `{}` |
| `removeOwnerGroup` | POST `/api/owner-groups/remove` | `{ id }` | `{ reverted }`(개인으로 돌아간 원본 수) |
| `assignOwner` | POST `/api/owner-groups/assign` | `{ sourceIds: int[1..200], owner }` | `{ assigned }` |
| `setInstanceOwner` | POST `/api/owner-groups/instance` | `{ connectorId, owner }` | `{}` |
| `ownerSources` | POST `/api/owner-groups/sources` | `{ owner, after? }` | `{ sources: SourceSummary[], next }`(쪽 50) |

있는 계약의 변경: `SourceSummary`에 `owner: OwnerKey`. `SourceSearchRequest`·`AskRequest`·`ExploreItemsRequest`에 선택 필드 `owner: OwnerKey`(없으면 전체). 질문의 출처(hit)와 탐색의 원본 보기·근거 보기의 원본에 `owner`, 탐색 항목 목록의 줄에 `owners: OwnerKey[]`(개인이 먼저, 그다음 그룹 ID 순).

### 배포처 등록 (`backend/src/site-registration.ts`)

```ts
/** 이 PC의 사용자가 지금 속한 그룹. 그룹이 무엇인지는 배포처가 정한다(S50). */
export interface OwnerGroupDirectory {
  /** 거절·예외·10초 넘김은 `directory-failed`, 모양이 틀리면 `directory-invalid`: 저장된 그룹은 그대로 둔다. */
  memberships(): Promise<readonly { id: string; name: string }[]>;
}
export interface SiteRegistration {
  // …있는 필드…
  /** 그룹 디렉터리(S50). 없으면 로컬 그룹을 쓴다. */
  readonly ownerGroups?: OwnerGroupDirectory;
}
```

### 저장 계층 (`storage/src/owner-groups.ts`)

그룹의 만들기·이름·지우기, 넣기·빼기, 인스턴스 기본값, 디렉터리 답의 반영, `ownersOfVersions(db, versions): OwnerKey[]`(계보의 원본들의 소유 키), `withOwner(registry, owner): DerivativeRegistry`(D5의 감싼 등록부).

## 요구사항

### 저장과 관리 (T1)

- **GRA-R1 스키마.** 마이그레이션 v35가 위 표와 칸을 더한다. 있던 원본과 인스턴스는 모두 개인(NULL)이다. 옛 마이그레이션은 고치지 않는다.
- **GRA-R2 로컬 그룹.** 디렉터리가 등록되지 않았으면 `createOwnerGroup`이 `local:` ID의 그룹을 만든다. 이름은 앞뒤 공백을 뗀 1~80자이고(`name-invalid`), 활성 그룹 사이에서 겹치지 않는다(`name-taken`). `renameOwnerGroup`도 같은 규칙이다.
- **GRA-R3 지우기.** `removeOwnerGroup`은 한 트랜잭션에서 그 그룹의 원본을 개인으로 돌리고, 그 그룹을 기본값으로 둔 인스턴스의 기본값을 비우고, 그룹 행을 지운다. 원본·version·tombstone은 건드리지 않는다. 응답의 `reverted`는 그 그룹의 원본 중 범위 정책의 `display` 판정이 보여 주는 것의 수다(숨겨진 원본과 지워진 원본도 개인으로 돌아가지만 세지 않는다). 지울 수 있는 것은 로컬 그룹과 소속 아님인 배포처 그룹이다. 활성 배포처 그룹은 `site-managed`.
- **GRA-R4 넣기·빼기.** `assignOwner`는 `sourceIds`(「원본」 목록이 보여 주는 ID) 가운데 지금 보이는(`visible`, display) 원본의 소유 키를 바꾸고 바꾼 수를 답한다. 보이지 않거나 없는 ID는 조용히 건너뛴다(있고 없음을 알리지 않는다). 대상 그룹이 없으면 `group-unknown`, 소속 아님이면 `group-inactive`. `"personal"`로는 언제나 옮길 수 있다. 무효화·재추출·투영 재구축을 일으키지 않는다.
- **GRA-R5 수와 목록.** `ownerGroups`의 수와 `ownerSources`의 목록은 `visible`(display)이 보여 주는 원본만 센다. tombstone으로 덮인 원본과 범위 규칙이 거부한 원본은 수에도 목록에도 없다.
- **GRA-R6 인스턴스 기본 그룹.** `setInstanceOwner`가 정한 그룹은 그 인스턴스에 **새로 생기는** 원본의 소유 키가 된다(`sources` 행을 만드는 모든 길). 이미 있는 원본은 그대로다. 소속 아님 그룹은 기본값이 될 수 없고(`group-inactive`), 기본값이던 그룹이 소속 아님이 되면 기본값을 비운다.
- **GRA-R7 그룹 디렉터리.** 등록에 `ownerGroups`가 있으면 백엔드는 시작이 끝난 뒤 한 번, 그리고 `refreshOwnerGroups`마다 `memberships()`를 부른다. 시작은 그 답을 기다리지 않고 실패해도 뜬다. 답의 항목은 `id`가 `[A-Za-z0-9._:-]{1,128}`, `name`이 1~80자, 500개 이하, `id` 중복 없음이어야 하고, 하나라도 어긋나면 답 전체가 `directory-invalid`다. 받아들인 답은 `site:<id>` 그룹으로 반영한다: 새 것은 만들고, 이름이 바뀌었으면 고치고, 답에 없는 배포처 그룹은 소속 아님으로, 다시 나타난 것은 활성으로.
- **GRA-R8 디렉터리의 실패.** `directory-failed`·`directory-invalid`일 때 저장된 그룹과 원본의 소유 키는 하나도 바뀌지 않고, `ownerGroups`의 `directory`가 `unavailable`과 이유를 답한다. 로그에는 고정 코드와 수만 남기고 디렉터리가 준 글은 남기지 않는다.
- **GRA-R9 배포처 관리.** 디렉터리가 등록된 실행에서 `createOwnerGroup`·`renameOwnerGroup`은 `site-managed`로 거절된다. 소속 아님 그룹의 원본은 그대로 보이고 표시되며, 그 그룹으로는 새로 넣을 수 없다.

### 프로그램 전체 (T2)

- **GRA-R10 표시.** 원본의 답(`SourceSummary`, 질문의 출처, 탐색의 원본 보기, 근거 보기의 원본)은 그 원본의 소유 키를 싣는다. 탐색의 항목 목록 줄은 계보 원본들의 소유 키를 겹치지 않게 싣는다.
- **GRA-R11 걸러 보기.** `searchSources`·`ask`·`exploreItems`의 `owner`가 있으면, 범위 판정을 지난 것 가운데 계보의 원본이 하나라도 그 소유 키인 것만 답한다. 원본 version은 계보가 자기 하나이므로 정확히 그 소유의 것만 남는다. 모르는 그룹 ID는 빈 답이다. `owner`가 없으면 지금과 같은 답이다.
- **GRA-R12 그대로인 것.** 원본을 그룹에 넣거나 빼도 `owner` 없는 읽기(홈의 Insight, 알림의 수, 위키, 점검, 지식 검토)의 답은 표시 칸 말고는 달라지지 않는다. 걸러 보기와 표시는 `visible`이 숨긴 것을 답하지 않는다.

### 화면 (T3)

- **GRA-R13 탭.** 메뉴에 「그룹 자산」이 생긴다(`SCREENS`의 `groups`). 화면은 ① 그룹 목록(이름, 로컬/배포처, 소속 아님 표시, 원본 수)과 개인 원본 수 ② 고른 그룹의 원본 목록("더 보기")과 줄마다 "개인 자산으로" ③ 개인 원본을 골라 그 그룹에 넣기 ④ 수집기마다의 기본 그룹 고르기 ⑤ 로컬 그룹 만들기·이름 바꾸기·지우기(지우기 전에 "원본 N개가 개인 자산으로 돌아갑니다"를 확인받는다)를 가진다. 문구는 `owner-groups-text.ts`에 둔다.
- **GRA-R14 알림 문장.** 탭은 언제나 "그룹 자산은 이 PC에만 저장됩니다. 다른 구성원과 주고받는 기능은 없습니다."를 보인다. 디렉터리가 등록된 실행에서는 만들기·이름 바꾸기 자리에 "그룹은 배포처가 관리합니다."를, `unavailable`이면 이유별 문장과 "새로 고침"을 보인다. 조용히 빈 목록으로 보이지 않는다.
- **GRA-R15 걸러 보기와 표시.** 「원본」의 찾기, 「질문」, 「탐색」에 같은 고르기(전체 / 개인 / 활성·소속 아님 그룹)가 있다. 그룹이 하나도 없으면 고르기를 그리지 않는다. 원본 줄·출처·근거 보기에는 그룹 이름 표시가 붙는다(개인은 표시 없음). 이름은 글자로만 그린다.

### 문서 (T1)

- **GRA-R16.** `ARCHITECTURE.md` 4절(표 목록)과 8절 "접근 범위를 넘는 연결" 줄에 소유 구분을 한 문장씩 더하고, `connector-sdk.md` 7장의 등록 필드 표에 `ownerGroups`를, `site-setup.md` "빌드할 때 정해지는 것" 표에 그 줄을 더한다. S50은 이 스펙과 함께 들어간다.

## 완료 기준 (테스트 가능한 형태)

### T1

- **GRA-C1**(R1) v34의 정본에 원본 둘이 있을 때 마이그레이션을 돌리면, `user_version`이 35이고 두 원본의 `owner_group_id`가 NULL이며 `owner_groups`가 비어 있다.
- **GRA-C2**(R2·R3·R4·R5) 그룹을 만들고 원본 둘을 넣으면 `ownerGroups`가 그 그룹의 수 2를 답한다. 그 그룹을 지우면 답이 `reverted: 2`이고, 두 원본과 그 version이 그대로 있으며 소유 키가 `personal`이다.
- **GRA-C3**(R6) 인스턴스의 기본 그룹을 정한 뒤 그 인스턴스로 새 원본 하나를 저장하면 그 원본의 소유 키가 그 그룹이고, 먼저 있던 원본은 `personal`이다.
- **GRA-C4**(R7·R8·R9) 그룹 둘을 답하는 가짜 디렉터리로 시작하면 두 `site:` 그룹이 활성으로 나오고 `createOwnerGroup`이 `site-managed`다. 디렉터리가 하나만 답한 뒤 새로 고치면 다른 하나가 소속 아님이 되고, 그 그룹의 원본은 그대로 그 소유 키로 보이며, 그 그룹으로 넣기는 `group-inactive`다. 디렉터리가 예외를 던진 뒤 새로 고치면 `directory`가 `unavailable`·`directory-failed`이고 그룹 목록이 직전과 같다.
- **GRA-C5**(R5, 보호 기준) 한 범위를 거부하는 시험용 범위 규칙을 걸고 거부되는 원본을 그룹에 넣어 둔 정본에서, `ownerGroups`의 수와 `ownerSources`의 목록에 그 원본이 없고, 그 ID를 `assignOwner`에 넣으면 `assigned: 0`이다. (테스트 간략화 규칙 5의 변이 대상: `visible` 조건을 빼면 이 시험이 실패해야 한다.)

### T2

- **GRA-C6**(R10·R11) 같은 낱말을 가진 개인 원본 A와 그룹 G의 원본 B가 있을 때, `searchSources`는 `owner` 없이 둘을 각자의 소유 키와 함께, `owner: G`로 B만, `owner: "personal"`로 A만 답한다.
- **GRA-C7**(R11) 같은 정본에서 `ask`(`answer: false`, `owner: G`)의 출처는 B의 version뿐이다. `exploreItems`(`owner: G`)에는 A에서만 나온 항목이 없고, A와 B 둘에서 나온 항목은 `owner`가 무엇이든 나오며 `owners`가 `["personal", G]`다.
- **GRA-C8**(R12) 원본 하나를 그룹에 넣기 전과 뒤에 홈의 Insight 목록과 알림의 읽지 않은 수가 같고, 그 Insight의 근거 보기에서 원본의 소유 키가 그 그룹이다.

### T3

- **GRA-C9**(R13·R14, 단위·가짜 API) 탭이 그룹과 수를 그리고, 만들기와 넣기가 각각 `createOwnerGroup`·`assignOwner`를 부른다. `directory`가 `ready`이면 만들기 입력이 없고 "그룹은 배포처가 관리합니다."가 보인다. `unavailable`이면 이유 문장과 "새로 고침"이 보인다. R14의 첫 문장은 세 경우 모두 보인다.
- **GRA-C10**(R13·R15, 브라우저 E2E 하나) 「그룹 자산」에서 그룹을 만들고 원본 하나를 넣은 뒤, 「원본」 찾기에서 그 그룹으로 걸러 그 원본만 그룹 이름 표시와 함께 보인다. `a11y.e2e.ts`의 화면 목록에 「그룹 자산」이 들어 있고 심각한 위반이 없다.

## 미검증 범위

- 실제 배포처 디렉터리(응답 시간, 그룹 수, ID의 안정성)와 Windows 설치본에서의 동작. S50에서 확인한다.
- "지금 이 PC의 사용자"가 누구인지는 디렉터리 구현이 정한다. 공용 저장소는 사용자를 식별하지 않는다.
- 원본이 매우 많은 정본에서 수를 세는 시간(원본마다 `visible`을 지난다). 재지 않았다.
- 걸러 보기가 켜진 질문에서 벡터 전략의 결과(기본 꺼짐). 감싼 등록부를 지나므로 같은 규칙이 적용될 것으로 보나 시험하지 않는다.

## 작업 분해 (잠정)

| 작업 | 내용(산출물 하나) | 선행 | 완료 기준 | 기대하는 검증 증거 |
|---|---|---|---|---|
| T0 | 이 스펙, ADR 0028, S50, 문서 색인 | — | (문서 시험 통과) | `tooling/docs`의 site-setup 시험 통과 |
| T1 | 저장·계약·백엔드의 그룹 관리: 마이그레이션 v35, `storage/src/owner-groups.ts`, 계약과 여덟 경로, 처리기, 등록의 `ownerGroups`와 반영, 문서(R16) | T0 | C1~C5 | `storage`·`backend`·`contracts`의 해당 단위 시험 출력, C5의 변이 한 번 |
| T2 | 프로그램 전체의 표시와 걸러 보기: `ownersOfVersions`·`withOwner`, 원본 찾기·질문·탐색의 `owner`, 원본 답의 `owner`/`owners` | T1 | C6~C8 | `backend`의 읽기·질문·탐색 시험 출력 |
| T3 | 화면: 「그룹 자산」 탭, 세 화면의 고르기와 표시, 단위 시험, E2E 하나, 접근성 목록 | T1, T2 | C9, C10 | `apps/web` 단위 시험과 `pnpm e2e`(브라우저)의 해당 파일 출력, PR 직전 전체 실행 |

T1은 정본의 마이그레이션을 담는다. 있던 자료를 바꾸지 않고 칸(NULL 기본값)과 표만 더하므로 머지 규칙 5의 "사용자 데이터의 마이그레이션"(있는 자료를 바꾸는 이전)에 들지 않는 것으로 본다(잠정 — 앞선 v15 `schedules`·I07 범위 칸 추가도 세션이 머지함). 있는 행을 고치는 단계가 생기면 멈추고 보고한다.

## 변경 이력

| 날짜 | 변경 | 사유 |
|---|---|---|
| 2026-12-07 | 초안 작성 | 사용자 요청: 그룹별 자산 탭과 프로그램 전체 활용 |
| 2026-12-07 | 확정, 머지 규칙 5 판단 기록 | 오케스트레이터가 잠정 결정을 검토해 확정(§13-0) |
| 2026-12-07 | T1 구현 메모: 다섯 오류 코드는 공용 `ErrorResponse`의 코드로 응답한다(409 `site-managed`·`group-inactive`·`name-taken`, 404 `group-unknown`, 400 `name-invalid`). 디렉터리가 등록됐고 아직 한 번도 답하지 않았으면 `directory`는 `unavailable`·`directory-failed`·`syncedAt: null`이다. 인스턴스 기본값은 `sources` 삽입 트리거로 모든 삽입 길에 적용한다 | 구현 중 정한 최소 선택 |
| 2026-12-07 | T2 구현 메모: 탐색 항목 목록은 게이트 전체가 아니라 항목 하나의 판정에만 감싼 등록부를 쓴다(별칭 사실은 원래 게이트로 판정). 질문은 검색·답변 판정과 조회 모두 감싼 등록부로 돌린다. 근거 보기·탐색 원본 보기는 `sourceVersion.owner`로 소유 키를 싣는다 | 구현 중 정한 최소 선택 |
| 2026-12-07 | T3 구현 메모: 그룹 목록은 앱 틀이 한 번 읽고 화면이 바뀔 때마다 다시 읽어 세 화면의 고르기와 이름 표시가 같은 목록을 쓴다. 「그룹 자산」의 원본 목록은 한 번에 하나씩 넣는다("넣을 그룹" 고르기 뒤 줄마다 "그룹에 넣기"). 탐색의 항목 줄은 `owners`의 그룹 이름을, 근거 보기·탐색의 원본 보기는 원본의 이름을 붙인다 | 구현 중 정한 최소 선택 |
| 2026-12-07 | 리뷰 반영: R3의 `reverted`는 raw 변경 수가 아니라 `display`가 보여 주는 원본 수. C5에 열린 원본 하나와 거절된 원본 하나를 가진 그룹을 지우면 `reverted: 1`을 추가. `owner_groups`·`owner_group_state`는 파생물 적용 범위표에서 operational로 분류 | 독립 리뷰 F1, 전체 시험 실패 |
| 2026-12-07 | 마이그레이션 번호를 v34에서 v35로 다시 매김: RAW(#382 원문 조회)가 먼저 머지돼 `source_versions.raw`가 v34가 됐고, GRA의 표·칸·트리거는 그 뒤 v35다. SQL은 그대로, C1은 v34 DB에서 v35로 올리는 기준으로 바뀜 | RAW 머지 선행(번호 공간 규칙) |
