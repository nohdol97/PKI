# 스펙: 메일·메신저 원문 보기(RAW) — 「원본」 화면의 원문 구역, 저장된 레코드 전체 보기, 수집기가 넘기는 선택 원문(`raw`)

- 날짜: 2026-12-07 / 상태: **확정** — 결정 D1~D11은 잠정 결정(사용자 확인 전, 「바꾸려면」 열대로 바꿀 수 있음)
- 관련: [ADR 0029](../adr/0029-collector-raw-payload-as-text.md)(이 스펙의 구조 결정), [ADR 0008](../adr/0008-security-baseline.md)(가져온 내용은 글자로만), [ADR 0010](../adr/0010-encryption-at-rest.md)(파일 암호화), [ADR 0016](../adr/0016-connector-sdk-v2.md)(수집기 규격), [I02-B spec](2026-11-22-I02-local-file-import.md)(같은 스레드 읽기 R55), [RVS spec](2026-11-24-RVS-read-visibility-followups.md)(목록의 `next` 규칙), [connector-sdk.md](../connector-sdk.md) 3·9장, [site-setup.md](../site-setup.md) S51
- 번호: 요구사항 `RAW-R<n>`, 완료 기준 `RAW-C<n>`, 결정 `RAW-D<n>`, 작업 `T0`~`T3`
- 기준 코드: `origin/main` `49028203`. 합성 데이터만 쓴다.
- **번호 공간**: 같은 날 나란히 진행 중인 [GRA(그룹 자산)](2026-12-07-GRA-group-assets.md) 브랜치가 마이그레이션 v34, ADR 0028, S50을 쓴다. 이 스펙은 **v34, ADR 0029, S51**을 쓴다. 이 스펙이 먼저 머지되므로 v34는 이 스펙의 것이고, GRA가 rebase하면서 v35로 옮긴다(ADR·S 번호는 그대로 둔다).

| 말 | 뜻 |
|---|---|
| 레코드 | 수집기가 제품에 넘기는 원본 한 건(`SourceRecordSchema`). 제목, 정리된 본문, 보낸 사람·참여자·시각·스레드 같은 곁 정보가 들어 있다 |
| 저장된 레코드 | 레코드가 정본 DB의 `source_versions` 한 줄로 남은 것. 제목·본문·block·곁 정보(`meta`)·접근 범위 |
| 원문(`raw`) | 수집기가 원 시스템에서 **받은 그대로의 글자**(메일의 MIME 글, 메신저 API의 JSON 글 등). 수집기가 넘길 때만 있다. 본문은 수집기가 정리한 것이고 원문은 정리하기 전의 것이다 |
| 원문 구역 | 「원본」 화면에 새로 생기는 「메일·메신저 원문」 구역 |

## 배경

사용자는 메신저와 메일의 raw를 볼 수 있는 화면을 요청했다. 지금 제품에는 볼 길이 둘 다 없다.

- **볼 화면이 없다.** 「원본」 화면은 제목 목록과 삭제 단추뿐이고, 본문은 근거나 질문의 출처를 거쳐야만(근거 구간과 함께) 보인다. 보낸 사람·참여자·시각·스레드·첨부 목록은 `meta`에 저장돼 있지만 어떤 API도 돌려주지 않는다(같은 스레드 목록의 제목·보낸 사람·시각만 예외).
- **raw가 없다.** 제품이 저장하는 것은 수집기가 정리한 제목·본문·block과 곁 정보뿐이다. MIME, 머리말, 원 시스템의 JSON은 수집기에서 버려진다.

그래서 이 스펙은 두 가지를 한다. ① 지금 저장된 것을 메일·메신저별로 **모두** 보여 주는 화면을 만든다. ② 수집기가 원문을 **선택으로** 넘길 수 있게 규격에 자리를 만들고, 넘긴 원문을 저장해 같은 화면에서 글자로 보여 준다.

## 목표

1. 「원본」 화면에서 메일·메신저 레코드를 종류별로 훑고, 하나를 열어 머리 정보·본문 전체·첨부 목록·같은 스레드를 본다.
2. 연 레코드의 **저장된 레코드 전체**를 들여 쓴 JSON 글자로 본다.
3. 수집기가 원문을 넘겼으면 그 원문을 받은 그대로 글자로 본다. 넘기지 않았으면 그렇다고 알린다.
4. 원문은 지금의 암호화·백업·삭제에 그대로 실리고, 보이기 판정(`ReadGate`, 목적 `display`)을 지난 것만 보인다.
5. 가져온 글은 어디서도 마크업으로 그려지지 않고, 화면이 외부 자원을 받아 오지 않는다.

## 하지 않는 것

- **HTML로 그리기, 원격 그림 받아 오기, 주소를 누를 수 있는 링크로 만들기.** ADR 0008·0015 그대로다. 원문의 HTML은 꺾쇠까지 글자로 보인다.
- **첨부 파일의 내용.** 제품은 첨부를 받지도 두지도 않는다(connector-sdk.md 3장). 원문에 첨부 본문을 싣지 않는 것은 수집기의 책임이다(R1, S51).
- **원문을 찾기·질문·추출·임베딩·근거에 쓰기.** 원문은 보기 전용이다(R4, D5).
- **이미 저장된 version에 원문 채워 넣기.** 원문은 그 version이 만들어질 때 함께 온 것만 있다(D4).
- **원문 내보내기·내려받기·복사 단추, 원문 고치기.**
- **새 메뉴 탭.** 「원본」 화면 안의 구역이다(D1).
- **위키·로컬 파일을 고르기에 넣기, 원 시스템 시각으로 정렬하기, 종류 고르기를 위한 색인.**(D2, D3)
- **실제 수집기가 원문을 넘기는 일과 그 검토.** 배포처 포크의 일이다(S51).
- **계약 테스트 묶음의 새 위반 코드.** 원문 칸의 모양은 스키마가 본다.

**배포처 후속 항목**(1개)

| 번호 | 항목 |
|---|---|
| S51 | 실제 메일·메신저 수집기가 원문(`raw`)을 넘길지 정하고, 넘긴다면 첨부 본문·자격 증명이 빠졌는지와 크기를 확인해 기록 |

## 확인된 사실 (이 작업 트리에서 읽은 것, 2026-12-07)

- F1. `source_versions`의 칸은 `title`, `body`, `revision`, `record_schema_version`, `meta`(JSON), `blocks`(JSON), `content_hash`다. 원문 칸도, 따로 둔 blob 표도 없다. `meta`는 `knowledge-engine/src/arrival.ts`가 `sourceType`·`sourceUrl`·`author`·`participants`·`threadId`·`createdAt`·`updatedAt`·`metadata`·`attachments`로 만든다.
- F2. 내용 해시는 제목·본문·block만 묶는다(`storage/src/sources.ts` `contentHash`). `meta`는 해시 밖이고, 해시가 같으면 새 version을 만들지 않는다(`unchanged`).
- F3. 원본 삭제와 "이전 version 지우기"는 `source_versions`의 **줄을 지운다**(`knowledge-engine/src/canonical-kinds.ts`의 `DELETE FROM source_versions WHERE id = ?`). 줄에 붙은 칸은 함께 사라진다.
- F4. 키워드 색인(`keyword_index`)은 트리거가 `title`·`body`만 넣는다.
- F5. 읽기는 `ReadGate`를 지난다. `sourceShown(versionId)`는 목적 `display`의 판정이고, 목록은 `sourcesPage`가 `scanned(…, "source", "display", …)`로 가려진 것을 빼고 쪽을 채운다(`backend/src/read-gate.ts`).
- F6. 같은 스레드 읽기는 이미 있다: 경로 `sourceThread`(`POST /api/sources/thread`)가 보이는 메시지만 시각 순으로 답하고, 화면 부품 `SameThread`(`apps/web/src/evidence-view.tsx`)가 그린다.
- F7. JSONL 한 줄은 1 MiB 글자(`MAX_JSONL_LINE_CHARS`)까지다. JSONL의 `source_type`은 `mail`·`wiki`·`messenger` 셋이고 로컬 파일 수집기는 `file`을 쓴다.
- F8. 마이그레이션 배열의 마지막은 v33이다. `site-setup.md`의 가장 큰 번호는 S49, ADR은 0027이다(GRA가 v34·S50·0028을 쓴다).
- F9. 메뉴는 11개 화면이고, 화면 이름을 낱낱이 세는 시험이 둘 있다(`shell.test.tsx`의 `NAMES`, `a11y.e2e.ts`의 `STACK_A`·`MENU_LENGTH`). GRA가 여기에 탭 하나를 더한다.
- F10. 공용 저장소에는 실제 메일·메신저 수집기가 없다. 원문을 실제로 넘길 수 있는지는 여기서 알 수 없다.

## 결정 (모두 잠정)

| 번호 | 결정 | 이유 | 바꾸려면 |
|---|---|---|---|
| D1 | 새 탭을 만들지 않고 「원본」 화면에 구역 「메일·메신저 원문」을 더한다 | 보는 대상이 그 화면의 "저장된 원본"과 같은 것이다. 탭을 더하면 화면을 세는 시험 셋을 GRA와 같은 줄에서 고치게 된다(F9) | `App.tsx`의 `SCREENS`에 화면 하나, `shell.test.tsx`의 `NAMES`와 `a11y.e2e.ts`의 `STACK_A`에 한 줄씩 더하고 구역 부품을 그 화면으로 옮긴다 |
| D2 | 고르기는 `메일`·`메신저`·`전체(둘 다)`다. 위키·파일은 이 구역에 나오지 않는다 | 요청이 메일과 메신저다 | 요청 스키마의 `kind` 열거와 화면의 고르기에 값을 더한다. 저장·읽기는 종류를 가리지 않는다 |
| D3 | 목록은 **이 PC에 최근에 들어온 순**(최신 version 줄 번호 내림차순)이고 화면이 그렇게 적는다. 원 시스템의 보낸 시각은 줄에 보여 주기만 한다 | 있는 쪽 넘김(`before`)과 가림 판정이 줄 번호 위에 서 있다. 시각은 offset이 섞인 글자라 SQL에서 바로 정렬할 수 없다 | `source_versions`에 시각을 정수로 둔 칸과 색인을 더하고 쪽 넘김의 기준을 그 칸으로 바꾼다 |
| D4 | 원문은 `source_versions.raw` 칸 하나에 JSON(`{"mediaType","text"}`)으로 둔다. 내용 해시에 넣지 않는다 | 줄에 붙어 있으면 삭제·"이전 version 지우기"·백업·암호화가 **새 코드 없이** 덮는다(F3). `meta`·`blocks`와 같은 방식이다. 해시에 넣으면 원 시스템이 머리말만 바꿔도 version이 늘어난다 | 원문이 커서 줄 읽기가 느려지면 `source_raw(version_id)` 표로 옮긴다(이때 삭제 종류에 등록해야 한다). 원문만 바뀐 것도 반영하려면 해시에 넣는다 |
| D5 | 원문은 보기 전용이다. 키워드 색인·추출·임베딩·Provider 입력·근거에 들어가지 않는다 | 원문에는 본문에 없는 머리말·경로·다른 사람의 주소가 있다. 외부 전송 판정은 본문 기준으로 서 있다 | 원문을 찾게 하려면 색인 트리거와 외부 전송 등급 판정을 다시 정한다(ADR 0029 "다시 볼 조건") |
| D6 | 원문은 글자만, 262,144자(`MAX_RAW_TEXT_LENGTH`, UTF-16 단위)까지다. 넘는 레코드는 스키마가 거부한다. **넘으면 수집기가 `raw`를 빼고 보낸다** | JSONL 한 줄 한도 1 MiB(F7) 안에 본문과 함께 들어가야 한다. 제품이 조용히 자르면 "받은 그대로"가 거짓이 된다 | 상수 하나. 넘는 원문을 제품이 떼고 표시를 남기게 하려면 `arrival.ts`에 그 가지를 더한다 |
| D7 | 규격 버전은 2 그대로다. `raw`는 선택 칸이다 | 깨지는 변경이 아니다(ADR 0019·0027과 같은 이유) | — |
| D8 | "저장된 레코드" 칸은 서버가 준 답(원문 제외)을 화면이 `JSON.stringify(…, null, 2)`로 만든 글자다 | 저장된 것을 빠짐없이 보이는 가장 짧은 길이고, 새 형식을 만들지 않는다 | 서버가 글자를 만들어 주게 하려면 답에 `storedText`를 더한다 |
| D9 | 같은 스레드는 있는 경로 `sourceThread`와 부품 `SameThread`를 그대로 쓴다. 메시지를 누르면 그 레코드가 구역에서 열린다 | 이미 가림 판정과 시각 순서를 가진 읽기다(F6). 스레드 전체의 본문을 한 번에 펼치는 것은 새 읽기가 필요하다 | 본문을 함께 펼치려면 `sourceThread`의 답에 본문을 싣거나 메시지마다 `sourceRecord`를 부른다 |
| D10 | `SourceSummary`와 있는 경로(`sourcesPage`, `searchSources`)는 고치지 않고 새 경로 둘과 새 답 형식을 만든다 | GRA가 `SourceSummary`에 `owner`를 더한다. 같은 형식을 양쪽에서 고치면 rebase가 뜻으로 충돌한다 | GRA가 머지된 뒤 구역의 줄에 소유 표시가 필요하면 새 답 형식에 `owner`를 더한다 |
| D11 | JSONL 줄에도 선택 칸 `raw`(`{ media_type, text }`)를 둔다 | 공용 저장소에서 원문이 실제로 저장되고 보이는 것을 합성 데이터로 증명할 유일한 길이다(F10) | 줄 형식에서 칸을 뺀다(수집기 규격의 칸은 남는다) |

## 공개 인터페이스

원문이 지나는 길은 한 줄이다: 수집기(또는 JSONL 줄) → 레코드의 `raw` → `arrival.ts` → `source_versions.raw` → `ReadGate` → 경로 `sourceRecord` → 원문 구역.

### 수집기 규격과 JSONL (`packages/contracts`)

```ts
export const MAX_RAW_TEXT_LENGTH = 262_144;

/** 원 시스템에서 받은 그대로의 글자. 첨부 본문과 자격 증명은 싣지 않는다(수집기의 책임). */
export const RawPayloadSchema = z.strictObject({
  mediaType: z.string().min(1).max(MAX_ATTACHMENT_MEDIA_TYPE_LENGTH), // 예: "message/rfc822", "application/json"
  text: z.string().min(1).max(MAX_RAW_TEXT_LENGTH),
});

// SourceRecordSchema에 선택 칸 하나
raw: RawPayloadSchema.optional(),

// ImportRecordSchema에 선택 칸 하나 (attachments와 같은 방식의 snake_case)
raw: z.strictObject({ media_type: …, text: … }).optional(),
```

### 저장 (마이그레이션 v34)

```sql
ALTER TABLE source_versions ADD COLUMN raw TEXT CHECK (raw IS NULL OR json_valid(raw));
```

`saveSourceRecord`의 입력에 `raw?: { mediaType: string; text: string }`를 더하고, 새 version을 넣을 때만 쓴다.

### 읽기 경로 (`packages/contracts/src/source-record.ts`, 새 파일)

| 경로 | 방식·주소 | 요청 | 답 |
|---|---|---|---|
| `sourceRecords` | POST `/api/sources/records` | `{ kind?: "mail" \| "messenger", before?: number }` | `{ records: SourceRecordRow[], next: number \| null }` |
| `sourceRecord` | POST `/api/sources/record` | `{ versionId: number }` | `SourceRecordView`, 없거나 볼 수 없으면 `not-found` |

```ts
SourceRecordRow = {
  versionId: number;          // 그 원본의 최신 version 줄 번호
  kind: "mail" | "messenger";
  title: string;
  author?: string;
  participants: string[];
  createdAt?: string;         // 저장된 글자 그대로
  threadId?: string;
  hasRaw: boolean;
};

SourceRecordView = {
  versionId: number; version: number; latestVersion: number;
  connectorId: string; namespace: string; externalId: string;
  revision: number | null; recordSchemaVersion: number; contentHash: string;
  accessScope: string[] | null;
  title: string; body: string;
  blocks: unknown[] | null;
  meta: {                     // 저장된 곁 정보 그대로. 모든 칸이 선택
    sourceType?: string; sourceUrl?: string; author?: string; participants?: string[];
    threadId?: string; createdAt?: string; updatedAt?: string;
    metadata?: Record<string, unknown>; attachments?: Attachment[];
  };
  raw: { mediaType: string; text: string } | null;
};
```

### 화면

`apps/web/src/raw-view.tsx`의 부품 하나(`RawRecords`)를 `App.tsx`의 `Sources`가 "저장된 원본" 아래에 그린다. 문구는 `raw-view-text.ts`에 둔다.

## 요구사항

### 규격과 저장 (T1)

- **RAW-R1 레코드의 원문 칸.** `SourceRecordSchema`가 선택 칸 `raw`(`RawPayloadSchema`)를 받는다. 빈 글자, `MAX_RAW_TEXT_LENGTH`를 넘는 글자, 모르는 키는 레코드 전체가 스키마 위반이다. 규격 버전은 2 그대로다. `connector-sdk.md` 3장에 칸과 수집기의 책임 셋(받은 그대로의 글자일 것, 첨부 본문과 자격 증명을 싣지 않을 것, 한도를 넘으면 `raw`를 뺄 것)을 적는다.
- **RAW-R2 JSONL.** `ImportRecordSchema`가 선택 칸 `raw`(`{ media_type, text }`)를 받고 `parseJsonl`의 옮김이 레코드의 `raw`로 옮긴다. `connector-sdk.md` 9장의 옮김 표에 한 줄을 더한다.
- **RAW-R3 저장.** 마이그레이션 v34가 `source_versions.raw`를 더한다. 있던 줄은 NULL이다. 옛 마이그레이션은 고치지 않는다. 새 version이 만들어질 때 레코드의 `raw`가 그 줄에 함께 저장된다. 원문은 내용 해시에 들어가지 않는다. 따라서 제목·본문·block이 같은 레코드는 원문이 달라도 `unchanged`이고 저장된 원문은 바뀌지 않는다.
- **RAW-R4 보기 전용.** 원문은 키워드 색인, 추출·임베딩·Provider의 입력, 근거의 인용에 들어가지 않는다. `raw` 칸을 읽는 제품 코드는 R7의 읽기 하나뿐이다. 원문은 로그와 오류 문구에 실리지 않는다(ADR 0008).
- **RAW-R5 삭제.** 원본 삭제와 "이전 version 지우기"가 지운 version의 원문은 DB에 남지 않는다. tombstone은 원문을 갖지 않는다. 새 삭제 코드는 만들지 않는다(F3).

### 읽기 (T2)

- **RAW-R6 목록.** `sourceRecords`는 원본마다 최신 version 하나를, 그 `meta.sourceType`이 `kind`와 같은 것만(없으면 `mail`과 `messenger` 둘 다), 줄 번호 내림차순으로 쪽(`LIST_PAGE_SIZE`)만큼 답한다. `before`가 있으면 그보다 작은 줄만 본다. `next` 규칙은 `sourcesPage`와 같다(RVS-R3: 가려진 줄의 번호를 답하지 않는다).
- **RAW-R7 한 건.** `sourceRecord`는 그 version 줄에 저장된 것을 「공개 인터페이스」의 `SourceRecordView`로 답한다. 원문이 없으면 `raw: null`이다. 최신이 아닌 version도 줄이 남아 있으면 답한다.
- **RAW-R8 가림.** 두 경로 모두 `ReadGate`의 목적 `display` 판정을 지난다. 목록에는 판정이 거부한 원본이 없고, `sourceRecord`는 거부된 version, 지워진 version, 없는 번호에 **구별되지 않는 같은 답**(`not-found`)을 한다.

### 화면 (T3)

- **RAW-R9 구역과 목록.** 「원본」 화면에 제목 「메일·메신저 원문」 구역이 생긴다. 고르기 `전체`·`메일`·`메신저`, "이 PC에 최근에 들어온 순" 안내, 줄마다 제목·보낸 사람·참여자 수·보낸 시각·원문 있음 표시, "더 보기"(`next`가 있을 때), 줄이 없을 때의 문장을 가진다. 같은 화면에서 원본을 지우면 구역의 목록을 다시 읽는다.
- **RAW-R10 한 건 보기.** 줄을 열면 ① 신뢰하지 않는 내용 표시(`UNTRUSTED_BADGE`) ② 머리 정보: 종류, 제목, 보낸 사람, 참여자, 보낸·고친 시각, 스레드, 원 주소, 수집기와 식별자, version ③ 첨부 목록(이름·종류·크기, "제품은 첨부 파일을 갖고 있지 않습니다") ④ 본문 전체 ⑤ 같은 스레드(`sourceThread`, 메시지가 둘 이상일 때. 누르면 그 레코드가 열린다) ⑥ 「저장된 레코드」: 답에서 원문을 뺀 전체의 들여 쓴 JSON ⑦ 「수집기가 받은 원문」: `raw.mediaType`과 `raw.text`, 없으면 "수집기가 원문을 넘기지 않았습니다."를 보인다. `not-found`이면 "지워졌거나 볼 수 없는 원본입니다."를 보인다.
- **RAW-R11 글자로만.** 가져온 글(제목, 이름, 본문, JSON, 원문, 주소)은 React 글자 노드로만, `<bdi>` 또는 `<pre>` 안에 들어간다. 주소는 링크가 아닌 글자다. 구역은 가져온 글에서 `img`·`a`·`iframe`·`script` 요소를 만들지 않고 `dangerouslySetInnerHTML`을 쓰지 않는다. 구역을 여는 일은 자기 출처(API) 밖으로 요청을 보내지 않는다.
- **RAW-R12 문서.** `ARCHITECTURE.md`의 표 목록(`source_versions`)에 원문 칸을 한 문장으로 더하고, `site-setup.md`에 S51을, `docs/README.md`와 `docs/adr/README.md`에 줄을 더한다.

## 완료 기준 (테스트 가능한 형태)

합성 데이터와 표식 단어만 쓴다. 대표 경우 하나둘만 본다(테스트 간략화 규칙).

### T1

- **RAW-C1**(R1·R2, 계약 단위) `raw`가 있는 레코드와 JSONL 줄은 통과하고 줄의 `raw`가 레코드의 `raw`로 옮겨진다. `text`가 `MAX_RAW_TEXT_LENGTH`보다 한 글자 긴 레코드는 거부된다.
- **RAW-C2**(R3·R5, 저장 단위) v33까지 만든 DB에 version 하나를 두고 끝까지 마이그레이션하면 그 줄의 `raw`는 NULL이다. 원문과 함께 저장한 레코드는 그 줄에서 같은 원문으로 읽힌다. 제목·본문이 같고 원문만 다른 레코드를 다시 저장하면 `unchanged`이고 저장된 원문은 처음 것이다. 그 원본을 삭제한 뒤에는 `source_versions`와 `tombstones`의 어느 줄에도 원문의 표식 단어가 없다.
- **RAW-C3**(R4, 저장 단위) 원문에만 있는 표식 단어로 키워드 찾기(`findSources`)를 하면 결과가 없고, 본문에 있는 단어로는 그 원본이 나온다.

### T2

- **RAW-C4**(R6·R7, 백엔드 HTTP) `fixtures/raw-view.jsonl`(원문 있는 메일 하나, 같은 스레드의 메신저 둘, 위키 하나)을 가져온 뒤 `sourceRecords`는 `kind: "mail"`에 메일 하나만(`hasRaw: true`, 보낸 사람·시각과 함께), `kind` 없이는 위키를 뺀 셋을 줄 번호 내림차순으로 답한다. 메일의 `sourceRecord`는 본문·`meta`(참여자, 첨부)·`raw`를 저장한 그대로, 메신저의 것은 `raw: null`로 답한다.
- **RAW-C5**(R8, 보호 기준) 한 범위를 거부하는 시험용 범위 규칙을 건 실행에서, 거부되는 메일은 `sourceRecords`에 없고 그 `versionId`의 `sourceRecord`는 없는 번호와 같은 `not-found`다. (테스트 간략화 규칙 5의 변이 대상: `sourceRecord`에서 `sourceShown` 판정을 빼면 이 시험이 실패해야 한다.)

### T3

- **RAW-C6**(R9·R10, 화면 단위·가짜 API) `메일`을 고르면 `sourceRecords`가 `kind: "mail"`로 불린다. 줄을 열면 머리 정보·첨부·본문·「저장된 레코드」의 JSON·원문이 보이고, `raw: null`인 답에는 "수집기가 원문을 넘기지 않았습니다."가, `not-found`에는 "지워졌거나 볼 수 없는 원본입니다."가 보인다. 같은 스레드의 메시지를 누르면 그 `versionId`로 `sourceRecord`가 불린다.
- **RAW-C7**(R11, 화면 단위) 원문·본문·제목에 `<img src="https://example.invalid/x.png"><script>…</script><a href=…>`가 든 답을 그리면 구역 안에 `img`·`script`·`a`·`iframe` 요소가 하나도 없고 그 글자가 꺾쇠째 보인다.
- **RAW-C8**(R9~R11, E2E 하나, 브라우저) `fixtures/raw-view.jsonl`을 화면으로 가져온 뒤 「원본」의 구역에서 `메일`을 골라 열면 본문과 원문(MIME 머리말 글자)이 보이고, `메신저`를 골라 하나를 열면 같은 스레드에 두 메시지가 시각 순으로 보인다. 그 동안 페이지가 자기 출처 밖으로 보낸 요청이 없다.

## 미검증 범위

- **실제 수집기의 원문.** 공용 저장소에는 실제 메일·메신저 수집기가 없다(F10). 실제 원문의 크기 분포, 첨부 본문과 자격 증명(서명된 주소, 토큰이 든 머리말)이 빠지는지는 S51에서 확인한다. 제품은 원문 안을 들여다보지 않는다.
- **큰 정본에서의 속도.** 종류 고르기는 `json_extract(meta, '$.sourceType')`를 색인 없이 본다. 원본이 많고 메일·메신저가 드문 정본에서 목록이 느린지는 재지 않았다(D2·D3의 "바꾸려면").
- **Chromium userData에 API 답이 캐시되는지**(ADR 0010의 미확인 항목). 원문이 든 답이 하나 늘어난다.
- **Electron 설치본과 Windows.** E2E는 브라우저에서만 돈다. 화면은 셸의 CSP(`default-src 'none'`, 원격 그림 없음) 아래에서 같은 코드다.
- **느린 정규화기 시험(C49·C17)** 은 멈춰 있어 돌리지 않는다.

## 작업 분해 (잠정)

한 PR로 간다(큰 단위 진행). v34는 NULL 칸 하나를 더할 뿐 있는 자료를 바꾸지 않으므로 「Merge rule」 5의 "사용자 데이터의 마이그레이션"에 들지 않는 것으로 본다(잠정 — GRA v34와 같은 판단). 있는 행을 고치는 단계가 생기면 멈추고 보고한다.

| 작업 | 내용(산출물 하나) | 선행 | 완료 기준 | 기대 증거 |
|---|---|---|---|---|
| T0 | 이 스펙, ADR 0029, S51, 문서 색인 두 줄 | — | (문서 시험 통과) | `tooling/docs` 시험 출력 |
| T1 | 원문이 규격에서 정본까지 저장된다: `RawPayloadSchema`와 두 스키마의 칸, JSONL 옮김, `arrival.ts` 전달, 마이그레이션 v34, `saveSourceRecord`, 새 경로 둘의 계약(`source-record.ts`, 경로 표), `fixtures/raw-view.jsonl`, `connector-sdk.md` 3·9장과 `ARCHITECTURE.md` | T0 | C1~C3 | `packages/contracts`·`packages/connector-sdk`·`storage`의 해당 단위 시험 출력 |
| T2 | 가림을 지난 읽기 경로 둘: `storage/src/source-records.ts`(목록·한 건), `ReadGate`의 두 읽기, `server.ts` 처리기 | T1 | C4, C5 | `storage`·`backend`의 해당 시험 출력, C5의 변이 한 번(빨개짐 확인) |
| T3 | 원문 구역: `raw-view.tsx`·`raw-view-text.ts`, `App.tsx`의 한 자리, 단위 시험, E2E 하나 | T1, T2 | C6~C8 | `apps/web` 단위 시험과 `pnpm e2e`의 `raw-view.e2e.ts` 출력, PR 직전 전체 실행 한 번 |

## 변경 이력

| 날짜 | 변경 | 사유 |
|---|---|---|
| 2026-12-07 | 초안 작성 | 사용자 요청: 메신저·메일 raw도 조회할 수 있는 화면 |
| 2026-12-07 | 확정, 머지 규칙 5 판단 기록 | 오케스트레이터가 잠정 결정을 검토해 확정(§13-0) |
| 2026-12-07 | T1 구현: 마이그레이션이 이 브랜치에서 v33 다음이라 **v34**로 넣었다(마이그레이션 배열은 번호가 아니라 순서라 v35로 건너뛸 수 없다). 나중에 머지하는 쪽이 번호를 다시 매긴다는 위 규칙 그대로다. 경로 표의 두 항목은 서버 처리기·`api.contract.test.ts`의 요청 표와 한 묶음이라 T1이 아니라 T2 커밋에 넣었다(T1 커밋이 타입 검사를 통과하게). `source-record.ts`(스키마)는 T1이다 | 마이그레이션 러너는 배열 순서로 번호를 매김, 커밋마다 `pnpm typecheck` 통과 |
| 2026-12-07 | T2 구현: 목록의 `hasRaw`는 `raw IS NOT NULL`로 칸이 비었는지만 본다(글자는 읽지 않는다). R4의 "`raw` 칸을 읽는 제품 코드는 R7 하나뿐"은 글자를 읽는 코드가 `readSourceRecordView` 하나라는 뜻으로 읽는다. 또 `saveSourceRecord`는 `raw`가 있을 때만 그 칸을 INSERT에 적는다(없으면 NULL 그대로) — 옛 스키마 위에서 저장하는 기존 이행 시험이 깨지지 않게 | R6의 `hasRaw`는 칸 유무가 필요함, v34 이전 스키마에 저장하는 시험 보호 |

| 2026-12-07 | T3 구현: 화면 단위 시험(C6·C7)은 이 저장소에 DOM 시험 도구가 없어 기존 방식(`renderToStaticMarkup` + 가짜 API로 읽기 함수 호출)으로 쓴다. "줄을 열면"의 상호작용은 E2E(C8)가 덮는다. 구역은 「저장된 원본」 목록이 다시 읽힐 때(가져오기·삭제·동기화) 같이 다시 읽는다(그 목록의 "더 보기"도 한 번 더 읽는다). 구역 안 목록은 `table`이 아니라 `ul`이고 읽는 중 문구에 `role="status"`를 달지 않는다 — 있는 E2E가 `cell`·`status` 역할을 화면 전체에서 하나로 찾기 때문 | 있는 E2E와 같은 화면에서 겹치지 않게, 새 시험 도구를 들이지 않으려고 |
| 2026-12-07 | 본문의 마이그레이션 번호를 v34로 맞춤, 합성 manifest 재생성 | 독립 리뷰 S1(본문 v35·코드 v34 불일치), 전체 시험의 `synthetic-manifest` 검사 실패(새 fixture 미반영) |
