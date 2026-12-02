# 스펙: 로컬 SQLite 파일 암호화(DBE) — 정본·벡터 DB, safeStorage 키, 평문 전환, 백업 호환, Windows 실측

- 날짜: 2026-12-01 / 상태: **확정(T0)** — 결정 D1~D12는 잠정. A3은 macOS 스파이크로 확인(F10·F11)
- 관련: 이슈 #370(에픽), #32(H01), #270. [ADR 0010](../adr/0010-encryption-at-rest.md)(이 스펙으로 개정), [ADR 0004](../adr/0004-embedded-storage.md)(SQL 드라이버 포트), [ADR 0013](../adr/0013-failure-recovery.md), [ADR 0026](../adr/0026-vector-index-generations.md), [H01 spec](2026-11-23-H01-backup-restore.md), [H01F spec](2026-11-24-H01F-followups.md), [BRG spec](2026-11-24-BRG-backup-restore-guards.md), [H01-C3 spec](2026-11-24-H01-C3-vector-index.md)
- 번호: 요구사항 `DBE-R<n>`, 완료 기준 `DBE-C<n>`, 결정 `DBE-D<n>`, 작업 `T0`~`T4`(이슈 #370의 태스크)
- 기준 코드: `origin/main` `76a0c56e`. 합성 데이터만 쓴다.

| 말 | 뜻 |
|---|---|
| 키 | 정본·벡터 DB 파일을 암호화하는 32바이트 무작위 값. 암호구가 아니다 |
| 평문 머리말 | 암호화되지 않은 SQLite 파일의 첫 16바이트 `SQLite format 3\0` |
| 정본 쪽 파일 | `pki.sqlite`, `pki.sqlite.before-restore`, 그리고 복원 표식이 `staged`일 때의 `restore/staged.sqlite`. 사용자의 정본 데이터가 들어 있을 수 있는 파일. 표식이 `staged`가 아닌 `staged.sqlite`는 준비하다 꺼진 반쪽 파일일 수 있어 세지 않는다 |
| 작업 파일 | 전환 중에 만드는 `<파일>.encrypting`. 언제든 버려도 되는 사본이다 |
| 표식 | 테스트가 본문에 넣는 합성 단어. 파일 바이트에서 찾아 평문이 남았는지 본다(`@pki/testkit` `findCanaries`) |
| 잠김 | 키를 쓸 수 없어 시작을 거절한 상태. 백엔드가 뜨지 않으므로 API가 없고, 생성·쓰기·삭제가 모두 일어나지 않는다 |

## 배경

ADR 0010은 정본 SQLite를 평문으로 시작하고 H01 뒤에 암호화 드라이버를 조사해 다시 판단하기로 했다. 지금 평문으로 디스크에 놓이는 것은 정본(`pki.sqlite`와 저널), 벡터 색인(`vectors/index.sqlite`), 백업을 만드는 동안의 사본(`backup-tmp/*.sqlite`), 복원을 준비한 사본(`restore/staged.sqlite`)이다. 이 스펙은 네 곳을 모두 SQL 드라이버 포트 뒤에서 암호화한다.

## 목표

1. 정본 DB와 벡터 색인 DB가 디스크에 암호문으로만 놓인다. 키는 Electron `safeStorage`가 보호한다.
2. 키를 쓸 수 없으면 조용히 평문으로 넘어가지 않고 시작을 거절한다.
3. 있던 평문 DB는 암호화 작업 파일로 새로 복사해 검증한 뒤에만 바꾼다. 중간에 꺼져도 원본이 남는다.
4. 옛 백업은 계속 복원되고, 새 백업은 원래 PC의 키 없이 암호구만으로 새 프로필에 복원된다.
5. 전환·백업·복원이 데이터 폴더에 평문 사본을 남기지 않는다.

## 하지 않는 것

- **키 교체(rekey), 사용자 암호구로 DB 잠그기, 키 내보내기·복구 화면.** 키를 잃으면 백업 파일과 암호구로 복구한다(D4).
- **DB 밖 파일의 암호화**(삭제 장부, 모델 캐시, CLI 실행 폴더, Chromium userData). 보호 범위만 문서로 적는다(R18).
- **지워진 평문 파일이 디스크의 빈 자리에 남긴 흔적의 소거.** 파일 시스템 수준의 일이다(ADR 0010 "보호 범위").
- **잠긴 상태의 읽기 전용 화면.** 잠기면 시작 실패 문구만 보인다(D5).
- **벡터 색인의 전환.** 평문 색인은 지우고 다시 만든다(D7).
- **Linux·macOS 설치본 검증, 암호 방식의 성능 측정, 암호화 드라이버 둘 이상의 지원.**

## 확인된 사실과 검증할 가정

### 확인된 사실 (사용자 사전 검증 — Windows, 합성 데이터)

- F1. Node 24와 Electron 45.4.1이 `better-sqlite3-multiple-ciphers@13.2.0`을 로드했다.
- F2. 올바른 키로 재시작한 뒤 FTS5 검색이 됐다.
- F3. 키가 없거나 틀리면 읽기가 실패했다.
- F4. **빈 키를 명시적으로 넘기면 드라이버가 오류 없이 평문 DB를 만들었다.** 그래서 빈 키와 평문 여부는 어댑터가 직접 막고 확인한다(R2, R3).

### 확인된 사실 (이 작업 트리에서 읽은 것, 2026-12-01)

- F5. npm 등록 정보: `better-sqlite3-multiple-ciphers@13.2.0`은 `license: MIT`, `engines.node: >=22`, 의존성은 `node-addon-api` 하나, `gypfile: false`, 파일 69개다. 지금 쓰는 `better-sqlite3@13.2.0`과 의존성·파일 수·`gypfile`이 같다(크기는 35.5MB 대 27.8MB).
- F6. 설치된 `better-sqlite3@13.2.0`은 `prebuilds/`에 `win32-x64.node`·`darwin-arm64.node` 등 8개를 싣고, `new Database(Buffer)`(메모리로 읽기)와 `serialize()`를 가진다.
- F7. 드라이버를 여는 제품 코드는 `backend/src/composition.ts`의 세 줄(`openCanonicalDb`, `openSqlFile`, `SqliteVectorIndex`)뿐이다. 그 밖은 포트 형식만 받는다.

### 확인된 사실 (macOS 스파이크, 2026-12-01 — 저장소 밖 임시 폴더, 합성 데이터)

`npm install better-sqlite3-multiple-ciphers@13.2.0`(Node 26.5.0, darwin-arm64)이 설치 스크립트 없이 미리 빌드된 바이너리를 로드했다. 판: `sqlite_version()` 3.54.1, `sqlite3mc_version()` "SQLite3 Multiple Ciphers 2.7.1".

- F8. `PRAGMA cipher='chacha20'` 뒤 `PRAGMA hexkey='<64자 16진>'`으로 만든 파일은 첫 16바이트가 평문 머리말이 아니고 표식 바이트가 없다. 같은 키로 다시 열면 FTS5 검색이 된다. 키 없이 열거나 틀린 키로 열면 첫 읽기가 `file is not a database`로 실패한다.
- F9. **빈 `hexkey`(`''`)는 오류 없이 평문 파일을 만든다**(F4 재현). 2자 16진 키(1바이트)는 암호화한다. 즉 길이 검사는 드라이버가 해 주지 않는다.
- F10. **평문 → 암호화 복사(A3)**: 평문 연결(파일 또는 `new Database(Buffer)`의 메모리 DB)에서 `unsafeMode(true)` 뒤 `ATTACH DATABASE '<작업 파일>' AS enc KEY x'<16진>'`을 하고, `sqlite_master`의 표를 `enc.`에 만들고(가상 표가 FTS5 보조 표를 만든다) 일반 표(FTS5 보조 표 포함)를 `INSERT … SELECT`로 그대로 옮긴 뒤 색인·트리거를 만들고 `user_version`을 옮기면, 결과는 `integrity_check` ok, 스키마 글 같음, FTS5 검색 같음, FTS5 설정(`secure-delete`) 유지, 표식 바이트 없음이다. `unsafeMode` 없이는 보조 표 쓰기가 `may not be modified`로 거절된다.
- F11. **암호화 → 다른 키**: 키로 연 연결의 `VACUUM INTO '<경로>'`는 **같은 키**로 암호화된 사본을 만든다. 그 사본을 같은 키로 열어 `PRAGMA hexrekey='<새 키>'`를 하면 새 키로만 열린다. `sqlcipher_export()`는 없고, `VACUUM INTO`·`ATTACH`의 URI 인자(`file:…?cipher=…`)는 URI가 꺼져 있어 열리지 않는다.
- F12. `ATTACH … KEY x'…'`로 만든 파일은 `PRAGMA hexkey`로 같은 바이트를 준 연결에서 열린다. 두 길 모두 바이트를 **암호구**로 받아 chacha20의 KDF를 거친다(원시 키를 KDF 없이 주는 길은 확인하지 않았다).

- F13. **미완료 저널이 남은 암호화 DB**(쓰다 만 트랜잭션의 파일과 `-journal`을 복사한 충돌 이미지): 맞는 키로 읽기 전용 열기는 `SQLITE_READONLY_ROLLBACK`으로 실패하고 저널이 남는다. 맞는 키로 읽기·쓰기 열기는 되살리고(커밋된 행만 남음) 저널을 지운다. **틀린 키로 읽기·쓰기 열기는 `SQLITE_CORRUPT`로 실패하면서 본 파일을 바꾼다**(저널은 남아 뒤에 맞는 키로 열면 되살아났다). 그래서 키 확인은 원본에 읽기·쓰기로 하지 않는다(R5).

### 검증할 가정 (확인 전에는 "된다"고 적지 않는다)

| # | 가정 | 확인하는 곳 | 틀리면 |
|---|---|---|---|
| A1 | 후보 패키지가 Windows 바이너리를 싣고 설치 스크립트 없이 로드된다. macOS(Node 26)는 스파이크에서 확인했다(F8). 저장소 고정 Node 24와 Electron 45의 ABI는 미확인 | T1(Node 24 저장소 시험), T4(Electron·Windows) | `pnpm-workspace.yaml`의 `allowBuilds`와 빌드 절차를 다시 정한다 |
| A2 | 암호 방식을 이름으로 고정할 수 있다(F8로 확인). 32바이트 무작위 키는 16진 암호구로 주며 KDF를 거친다(F12). 여는 시간에 드는 KDF 비용은 미측정 | T1 | KDF 반복을 낮추는 설정을 더한다. 인터페이스는 그대로다 |
| A3 | **스파이크로 확인됨(F10, F11).** `exportCopy`는 평문 원본이면 F10의 ATTACH 복사, 암호화 원본이면 F11의 `VACUUM INTO` + `hexrekey`로 만든다. 남은 가정: 제품 스키마 전체(트리거·뷰·FTS5 여러 개)에서 같은 결과가 나오는지 | T1 (C2, C9) | 표 단위 복사의 순서를 고친다. 인터페이스는 그대로다 |
| A4 | 암호화 DB의 롤백 저널도 암호화된다 | T1 (C4) | 저널 방식을 다시 정한다 |
| A5 | 틀린 키와 "DB가 아닌 파일"을 드라이버 오류로 가를 수 없다(둘 다 `SQLITE_NOTADB`). 그래서 평문 머리말이 아닌 파일은 모두 "암호화"로 본다 | T1 | 영향 없음(닫힌 쪽으로 판정) |
| A6 | 후보 드라이버가 번들한 SQLite 판이 달라도 스키마 글이 같아 준비 검사 ⑥(BRG-R2 기준선)이 그대로 통과한다 | T1 (기존 `storage` 테스트) | BRG-R2 기준선을 판에 맞춰 갱신한다 |
| A7 | Windows에서 닫힌 파일 위로 `renameSync`가 원자적으로 바꾼다(지금 복원 교체도 같은 가정이다) | T4 | 교체를 두 번의 rename과 표식으로 바꾼다 |
| A8 | 실제 DPAPI(`safeStorage`)가 재시작 뒤 같은 키를 돌려준다 | T4 | ADR 0010 "지켜볼 것"의 `Local State` 항목과 같이 판단한다 |
| A9 | 실제 Windows 설치본에 후보 드라이버가 들어가 로드된다(서명·Smart App Control 포함) | T4 | 에픽을 닫지 않는다 |
| A10 | 후보 패키지에 든 구성요소(SQLite3 Multiple Ciphers, 암호 구현)의 라이선스 글이 MIT와 양립한다 | T4 (패키지의 LICENSE 파일 읽기) | 구성요소 목록에 적고 사용자에게 보고한다 |

## 결정 (모두 잠정)

| # | 결정 | 이유 | 바꾸려면 |
|---|---|---|---|
| D1 | `better-sqlite3`를 `better-sqlite3-multiple-ciphers@13.2.0`으로 **바꾼다**(둘을 함께 두지 않는다). 어댑터 파일 이름과 `openBetterSqlite3`는 그대로다 | 설치본의 네이티브 저장 모듈이 하나로 남는다(ADR 0004). 키를 주지 않으면 평문 파일도 여는 같은 API라 전환과 테스트가 한 모듈로 된다 | `storage/package.json`, `storage/src/adapters/`, `apps/desktop/build/bundle.ts`·`build.ts`의 패키지 이름 |
| D2 | 키는 무작위 32바이트이고 드라이버에는 64자 16진(`hexkey`)으로 준다(F12). 암호 방식은 어댑터가 이름으로 고정한다: `chacha20`(SQLite3MC 기본, 인증 포함) | 길이를 어댑터가 직접 검사해야 빈 키·짧은 키가 막힌다(F9). 기본값에 기대면 판이 오를 때 조용히 바뀐다 | 어댑터 상수. 이미 암호화된 파일은 `exportCopy`로 다시 쓴다 |
| D3 | 키는 셸이 데이터 폴더의 `db-key.json`에 `safeStorage` 암호문으로 둔다. `secrets.json`과 **다른 파일**이다 | `secrets.json`은 화면의 삭제·호스트 정리(`deleteOthers`)가 고친다. DB 키가 그 길에 지워지면 안 된다 | `apps/desktop/src/database-key-store.ts` |
| D4 | **키를 새로 만들 수 있는 것은 정본 쪽 파일 가운데 암호화된 것이 하나도 없는 프로필뿐이다.** 빈 프로필과, 평문 DB만 있어 전환할 프로필이 여기에 든다. 암호화된 파일이 하나라도 있으면 만들지 않는다 | 새 키를 만들면 있던 암호문을 영영 못 읽는데 그 사실이 가려진다 | `backend/src/database-unlock.ts`의 판정 표 |
| D5 | 잠기면 **시작을 거절한다**(사유 `db-key-missing`·`db-key-unavailable`·`db-key-wrong`·`db-unreadable`). 평문 DB만 있는 프로필도 OS 보호를 쓸 수 없으면 시작하지 않는다(평문으로 계속 쓰지 않는다) | "제품 빌드는 키 없이 정본을 열지 않는다"는 한 문장으로 남는다. 평문 원본은 그대로 있어 잃는 것이 없다 | 같은 파일. 평문 프로필을 읽기 전용으로 여는 길을 더한다 |
| D6 | 키 없는 시작(평문)은 **개발·테스트 빌드에서만** 된다. 브라우저 개발 진입(`dev.ts`)은 셸이 없어 평문이고 설정 화면이 "적용 안 됨"을 보인다. 이 진입만 `bootBackend`에 `developmentEntry: true`를 넘기고(키 풀기가 개발 빌드 규칙을 쓴다), 셸 진입(`shell-main.ts`)과 번들 진입은 넘기지 않는다(`entries.swap.test.ts`가 지킨다). 제품 빌드는 키 출처가 없으면 `db-key-unavailable`이다 | 기존 테스트 180여 파일과 브라우저 개발이 그대로 돈다. 평문은 `"plaintext"`라는 글자를 명시해야만 나온다 | `unlockDatabase`의 빌드 분기 |
| D7 | 벡터 색인은 전환하지 않는다. 평문이거나 지금 키로 못 여는 색인 파일은 지우고 기존 재구축 작업이 다시 만든다 | 투영이다(ADR 0026). 정본이 그 키로 열린 뒤에만 이 자리에 오므로 키가 틀린 경우가 아니다 | `SqliteVectorIndex`의 "다른 파일" 판정 |
| D8 | **전환을 복원보다 먼저 한다.** 평문인 정본 쪽 파일을 제자리에서 하나씩 암호화한 뒤에 복원 적용(`restore-boot`)을 돌린다. 이슈의 잠정 흐름(복원 먼저)을 뒤집었다 | 평문을 여는 코드가 전환 모듈 하나에만 남고, 복원 코드는 한 형식만 본다. 저널은 전환이 그 파일의 형식(평문)으로 먼저 되살린다 | `boot.ts`의 호출 순서와 C13 |
| D9 | 교체는 **한 번의 rename**(작업 파일 → 원래 이름)이다. 평문 원본을 따로 덮어쓰지 않는다 | 어느 순간에 꺼져도 그 이름에는 온전한 파일 하나가 있다. 덮어쓰기는 SSD·복사 쓰기 파일 시스템에서 보장이 없다 | `encryptPlaintextFile`의 교체 단계 |
| D10 | 새 백업(형식 2)은 **백업마다 다른 키로 암호화한 사본**을 싣는다. 그 키는 암호구에서 나온 파일 키로 계산한다(`HMAC-SHA256(파일 키, "pki-backup-snapshot-v2")`) | 사본이 디스크에 평문으로 놓이지 않고, 조각 단위로 읽어 메모리가 일정하다(H01F-R4). 키를 어디에도 적지 않으니 화면에 새어 나갈 필드가 없다. 메모리 직렬화는 DB 전체를 메모리에 올린다 | `storage/src/backup-file.ts`의 형식 번호와 키 계산 |
| D11 | 옛 백업(형식 1, 평문 사본)은 **메모리에서만** 풀어 로컬 키의 파일로 내보낸다 | 평문 사본을 디스크에 쓰지 않는 유일한 길이다. 옛 백업은 한 번 복원하면 끝이라 메모리 비용(사본 크기의 약 2배)을 받아들인다 | `stageRestore`의 형식 1 분기 |
| D12 | 준비한 사본(`staged.sqlite`)과 이전 사본(`before-restore`)은 로컬 키로 암호화된 파일이다. "이전 사본이 온전한가"는 평문 머리말이 아니라 **주어진 여는 함수로 열리는가**로 본다 | 재시작을 건너는 파일은 로컬 키로만 읽혀야 한다 | `restore-boot.ts`의 `looksLikeDatabase` |

## 공개 인터페이스

테스트가 부르는 것만 적는다. `(신규)`는 새 파일이다.

```ts
// storage/src/sql-driver.ts
export type DatabaseKey = Uint8Array;            // 정확히 32바이트
export const DATABASE_KEY_BYTES = 32;
/** 사본을 무엇으로 지킬지. 평문은 이 글자를 명시해야만 나온다. */
export type CopyProtection = DatabaseKey | "plaintext";
export interface SqlDriverOptions {
  // 기존 필드 그대로
  /** 주면: 새 파일은 이 키로 암호화해 만들고, 있는 파일은 이 키로 암호화돼 있어야 한다. 빼면 평문. */
  key?: DatabaseKey;
}
/** 암호화 드라이버가 포트에 더하는 것. 포트 위 코드는 이것만 받는다. */
export interface SqlEngine {
  open: OpenSqlDriver;
  /** `source`의 일관된 전체 사본을 `targetPath`(없어야 한다)에 만든다. 실패하면 대상 파일을 남기지 않는다. */
  exportCopy(source: SqlDriver, targetPath: string, protection: CopyProtection): void;
  /** 평문 SQLite 파일의 바이트를 메모리 DB로 연다. 디스크에 쓰지 않는다. */
  openBytes(bytes: Uint8Array): SqlDriver;
}

// storage/src/database-key.ts (신규)
export type DatabaseKeyErrorCode = "key-invalid" | "key-wrong" | "not-encrypted";
export class DatabaseKeyError extends Error { readonly code: DatabaseKeyErrorCode; constructor(code: DatabaseKeyErrorCode); }
/** 키를 묶은 여는 함수. 키가 32바이트가 아니면 묶는 순간 `key-invalid`. */
export function withDatabaseKey(open: OpenSqlDriver, key: DatabaseKey): OpenSqlDriver;

// storage/src/database-encryption.ts
export type DatabaseFileKind = "absent" | "plaintext" | "encrypted";   // absent: 없거나 0바이트
export function classifyDatabaseFile(path: string): DatabaseFileKind;

// storage/src/adapters/better-sqlite3-driver.ts — openBetterSqlite3가 options.key를 지킨다
// storage/src/adapters/better-sqlite3-engine.ts (신규)
export const betterSqlite3Engine: SqlEngine;

// storage/src/encrypt-migration.ts (신규)
export const ENCRYPTING_SUFFIX = ".encrypting";
export type MigrationStep = "journal-settled" | "copied" | "verified" | "swapped";
export class MigrationCrash extends Error { readonly step: MigrationStep; }
export type MigrationErrorCode = "copy-failed" | "verify-failed" | "journal-left";
export class MigrationError extends Error { readonly code: MigrationErrorCode; }
export interface MigrationHooks { crashAfter?: MigrationStep; }   // 제품은 주지 않는다
export function encryptPlaintextFile(input: {
  path: string; key: DatabaseKey; engine: SqlEngine; hooks?: MigrationHooks;
}): "encrypted" | "already";   // already: 파일이 없거나 평문이 아님

// storage/src/backup.ts — `open` 자리에 `engine`, 복원 준비에 `key`
export interface CreateBackupInput { /* 기존 필드 */ engine: SqlEngine; }
export interface StageInput { /* 기존 필드 */ engine: SqlEngine; key: CopyProtection; }
// storage/src/backup-file.ts
export const BACKUP_FORMAT = 2;          // 읽기는 1과 2를 받는다

// packages/contracts/src/database-key.ts (신규)
export type DatabaseKeyRead =
  | { state: "present"; key: Uint8Array } | { state: "missing" } | { state: "unavailable" };
export interface DatabaseKeySource {
  read(): Promise<DatabaseKeyRead>;
  /** 새 키를 만들어 저장한다. 키 파일이 이미 있으면 덮어쓰지 않고 `read()`와 같은 답을 한다. */
  create(): Promise<DatabaseKeyRead>;
}
// SettingsResponseSchema.databaseEncryption: "applied" | "not-applied" | "unknown"

// apps/desktop/src/database-key-store.ts (신규)
export const DATABASE_KEY_FILE = "db-key.json";
export function createDatabaseKeyStore(options: {
  file: string; cipher: Cipher; randomKey?: () => Uint8Array;
}): DatabaseKeySource;

// backend/src/database-key-source.ts (신규) — 셸에 묻는 통로(`db-key-request` / `db-key`)
export function channelDatabaseKey(post: (message: unknown) => void, timeoutMs?: number):
  { source: DatabaseKeySource; deliver(message: unknown): boolean };

// backend/src/database-unlock.ts (신규)
export type ProfileState = "fresh" | "plaintext" | "encrypted";
export function profileState(dataDir: string): ProfileState;
export type DatabaseLockedCode = "db-key-missing" | "db-key-unavailable" | "db-key-wrong" | "db-unreadable";
export class DatabaseLockedError extends Error { readonly code: DatabaseLockedCode; }
export function unlockDatabase(input: {
  dataDir: string; keys: DatabaseKeySource | undefined; build: BuildKind;
}): Promise<{ key: CopyProtection; profile: ProfileState; created: boolean }>;

// backend/src/database-migration.ts (신규)
export function encryptPlaintextProfile(input: {
  dataDir: string; key: DatabaseKey; engine: SqlEngine; hooks?: MigrationHooks;
}): { migrated: string[] };   // 데이터 폴더 기준 상대 경로

// backend/src/boot.ts — BootOptions.databaseKey?: DatabaseKeySource
// backend/src/start-failure.ts — StartFailureReason에 "db-key-missing" | "db-key-unavailable" | "db-key-wrong" | "db-unreadable" | "db-migration-failed"
// backend/src/composition.ts — openCanonicalDb(dir?: string, open?: OpenSqlDriver)
```

## 시작 순서

저널은 그 저널을 쓴 형식으로 먼저 되살린다. 평문 파일의 저널은 전환이 평문으로 열어 되살리고, 암호화 파일의 저널은 그 뒤의 여는 함수가 키로 되살린다.

```mermaid
flowchart TD
  S["앱 시작"] --> U{"키를 풀 수 있는가? 암호화된 정본 쪽 파일마다 키 확인(저널이 있으면 데이터 폴더 밖 사본에서)"}
  U -->|"암호화된 파일이 있는데 키가 없거나 못 읽거나 맞지 않거나 사본이 안 열림"| B["시작 거절: db-key-missing, db-key-unavailable, db-key-wrong 또는 db-unreadable. 파일을 만들지도 바꾸지도 지우지도 않는다"]
  U -->|"키가 모든 암호화 파일을 연다, 또는 암호화된 파일이 없어 새로 만듦"| W["남은 작업 파일을 버린다"]
  W --> P{"평문인 정본 쪽 파일이 있는가?"}
  P -->|"예"| JR["평문으로 열어 미완료 저널을 되살린다"]
  JR --> M["암호화 작업 파일로 복사"]
  M --> V{"무결성과 검색 결과가 같은가?"}
  V -->|"아니오"| KP["작업 파일 폐기, 평문 원본 유지, 시작 거절: db-migration-failed"]
  V -->|"예"| SW["한 번의 rename으로 교체"]
  SW --> P
  P -->|"아니오"| R["복원 대기 적용: restore-boot, 키로 연다"]
  R --> F["정본을 키로 열기, 스키마 마이그레이션, 삭제 장부 재적용, 복원 마무리"]
  F --> VX["벡터 색인을 같은 키로 연다. 평문이거나 못 여는 색인은 지우고 다시 만든다"]
```

## 요구사항

### 드라이버와 키 (T1)

- **R1 포트.** `SqlDriverOptions.key`를 주면 어댑터는 새 파일을 그 키로 암호화해 만들고, 있는 파일은 그 키로 암호화된 것만 연다. 포트 위의 코드는 드라이버 이름을 모른다(`SqlEngine`만 받는다).
- **R2 빈 키 차단.** 옵션에 `key` 속성이 있는데 값이 32바이트 `Uint8Array`가 아니면(빈 배열, `undefined`, 다른 길이) 파일을 만들거나 건드리기 전에 `DatabaseKeyError("key-invalid")`. `:memory:`에 키를 주면 `not-encrypted`. `exportCopy`의 `protection`도 같은 검사를 받는다.
- **R3 열고 난 뒤의 확인.** 키로 연 파일은 ① 디스크의 첫 16바이트가 평문 머리말이 아니고 ② 스키마 표가 읽혀야 한다. 새 파일은 첫 쪽을 디스크에 쓴 뒤 ①을 본다(그래서 암호화 DB 파일은 0바이트가 아니다). 평문 파일에 키를 주면 `not-encrypted`, 키가 맞지 않으면 `key-wrong`. **어느 경우에도 파일을 바꾸지 않고, 키 없이 다시 열지 않는다.**
- **R4 키 저장소.** 셸이 `db-key.json`에 `safeStorage` 암호문만 둔다(새 파일을 쓰고 rename, 소유자 전용). 키 파일이 있으면 읽히든 아니든 덮어쓰지 않는다. OS 보호를 쓸 수 없거나 파일을 읽지 못하면 `unavailable`이고 아무것도 쓰지 않는다. 백엔드는 시작할 때 셸에 `db-key-request`로 묻고, 답이 제때 없으면 `unavailable`이다.
- **R5 키 풀기.** `profileState`는 정본 쪽 파일(위 표: `staged.sqlite`는 표식이 `staged`일 때만)을 `classifyDatabaseFile`로 본다: 암호화된 것이 하나라도 있으면 `encrypted`, 아니고 평문이 있으면 `plaintext`, 아니면 `fresh`. `unlockDatabase`의 판정:

  | 프로필 | 키 읽기 | 결과 |
  |---|---|---|
  | `fresh`·`plaintext` | `present` | 그 키를 쓴다(앞선 시작이 만들고 꺼진 키) |
  | `fresh`·`plaintext` | `missing` | `create()` 한 번. `present`가 아니면 `db-key-unavailable` |
  | `fresh`·`plaintext` | `unavailable` | `db-key-unavailable` |
  | `encrypted` | `present` | 암호화된 정본 쪽 파일마다 키를 확인한다(아래 R5a). 하나라도 `db-key-wrong`·`db-unreadable`이면 그 사유로 거절. 모두 통과하면 그 키를 쓴다 |
  | `encrypted` | `missing` | `db-key-missing`. **`create()`를 부르지 않는다** |
  | `encrypted` | `unavailable` | `db-key-unavailable` |
  | 키 출처 없음(`keys: undefined`) | — | 제품 빌드: `db-key-unavailable`. 개발·테스트 빌드: `encrypted` 프로필이면 `db-key-unavailable`, 아니면 `"plaintext"` |

- **R5a 키 확인(원본을 바꾸지 않는다, F13).** 암호화된 정본 쪽 파일마다 두 단계로 본다. 원본과 원본의 저널에는 쓰지 않는다.
  1. **키 대조**: 본 파일을 그 키로 읽기 전용으로 열어 스키마 표를 읽는다. 옆에 `-journal`이 있으면 원본 대신 **본 파일만의 사본**(데이터 폴더 밖 OS 임시 폴더, 암호문 그대로)으로 한다(원본 읽기 전용 열기는 `SQLITE_READONLY_ROLLBACK`). `SQLITE_NOTADB`이면 `db-key-wrong`이고 여기서 끝난다(틀린 키는 첫 쪽의 인증에서 늘 실패한다, F8). **그 밖의 결과는 이 단계에서 판정하지 않는다**: 저널이 있는 파일은 쓰다 만 스키마 변경 때문에 본 파일만의 사본이 `SQLITE_CORRUPT`로 보일 수 있으므로 2단계로 넘어간다. 저널이 없는 파일의 다른 실패는 `db-unreadable`이다.
  2. **저널 되살리기 확인**(`-journal`이 있을 때만, 1단계가 `SQLITE_NOTADB`가 아니면 결과와 관계없이): 본 파일과 저널을 함께 임시 폴더에 복사해 사본을 읽기·쓰기로 열고 스키마 표를 읽는다. 실패하면 `db-unreadable`.
  - 그 밖의 실패는 모두 `db-unreadable`이고 **`db-key-wrong`으로 알리지 않는다**(키 분실 안내를 따라 백업으로 되돌려 최근 데이터를 잃지 않게). 사본은 OS 임시 폴더의 `pki-dbe-probe-` 접두 폴더에 두고 성공·실패와 관계없이 지운다. 시작할 때 그 접두로 남은 폴더(앞선 시작이 꺼지며 남긴 암호문 사본)를 먼저 지운다. 통과한 원본의 저널은 그 뒤의 키 묶은 읽기·쓰기 열기가 되살린다.
- **R6 잠김.** `DatabaseLockedError`(네 사유 모두 키 풀기 단계에서 난다. `db-key-wrong`·`db-unreadable`도 R5a에서 정해지며 정본을 여는 뒤 단계로 미루지 않는다)는 시작을 거절한다(`StartFailureReason` 네 가지, 셸의 문구는 `start-failure-text.ts`). 키 풀기는 데이터 폴더의 다른 모든 일(백업 임시 폴더 지우기, 전환, 복원 적용, 벡터 폴더 지우기)보다 앞서고, 거절된 시작은 데이터 폴더의 파일을 **만들지도 바꾸지도 지우지도 않는다.**
- **R7 벡터 색인.** `SqliteVectorIndex`는 정본과 같은 키의 여는 함수를 받는다. 평문 색인 파일과 그 키로 열리지 않는 색인 파일은 "다른 파일"로 보아 지우고 빈 색인으로 시작한다(D7).
- **R8 표시.** 키로 시작했고 정본 파일이 암호화돼 있으면 설정 응답의 `databaseEncryption`이 `applied`("적용됨")다.
- **R9 구성요소.** 네이티브 저장 모듈은 하나다(D1). `EXTERNAL_PACKAGES`, 네이티브 진입 설정, `allowBuilds`, SBOM이 새 이름을 싣는다.

### 평문 → 암호화 전환 (T2)

- **R10 파일 하나의 전환**(`encryptPlaintextFile`). 순서: ① 평문으로 한 번 열어 스키마 표를 읽고 닫는다(미완료 `-journal`·`-wal`이 평문 형식으로 되살아난다) ② `exportCopy`로 `<파일>.encrypting`에 복사 ③ 검증(R11) ④ 두 연결을 닫고, 원본 옆에 `-journal`이 없음을 확인한 뒤(있으면 `journal-left`) 작업 파일을 원본 이름으로 rename. 시작할 때 남아 있던 작업 파일과 그 저널은 먼저 지운다.
- **R11 검증.** 작업 파일을 키로 열어 ① `integrity_check`가 `ok`, `foreign_key_check`의 위반 수가 원본보다 많지 않음(원본이 이미 가진 위반 때문에 시작이 영영 거절되지 않게 한다) ② 스키마 글이 원본과 같음 ③ 표마다 행 수가 원본과 같음 ④ **검색 결과**: FTS5 표마다 원본 색인의 단어에서 고른 표본(최대 40개)으로 양쪽에서 검색한 rowid 목록이 같음. 하나라도 다르면 `verify-failed`.
- **R12 실패와 중단.** 복사·검증이 실패하면 작업 파일을 연 연결을 **먼저 닫고**(Windows는 열린 파일 삭제를 `EPERM`으로 거절한다) 작업 파일을 지우고 평문 원본은 그대로 두며 시작을 `db-migration-failed`로 거절한다(평문으로 계속 돌지 않는다). rename 전의 어느 순간에 꺼져도 원본은 바이트까지 그대로이고, 다음 시작이 처음부터 다시 한다.
- **R13 시작 순서**(`boot.ts`, 위 그림). 키 풀기(R5a의 키 확인 포함) → `encryptPlaintextProfile`(`pki.sqlite`, `pki.sqlite.before-restore`, 그리고 복원 표식이 `staged`일 때의 `restore/staged.sqlite`를 차례로. 표식 없이 남은 `staged.sqlite`는 건드리지 않고 복원 코드가 지운다) → 복원 적용 → 정본 열기. 이전 버전이 남긴 복원 대기와 미완료 저널은 이 순서로 처리된다.

### 백업·복원과 평문 잔여 (T3)

- **R14 새 백업(형식 2).** `createBackup`은 `exportCopy`로 `backup-tmp/`에 **백업 전용 키로 암호화한 사본**을 만들고(D10), 그 바이트를 지금과 같은 조각 암호화로 `.pkibak`에 싣는다. 머리말의 `format`은 2다. 사본은 성공하든 실패하든 지운다.
- **R15 복원 준비.** 형식 2: 조각을 `restore/` 아래에 풀고(백업 전용 키로 암호화된 채) 그 키로 열어 기존 검사 ①~⑥과 설정 보존을 한 뒤, `exportCopy`로 `staged.sqlite`를 `key`(로컬 키)로 만든다. 형식 1: 조각을 메모리에서 풀어 `openBytes`로 열고 같은 검사 뒤 같은 방법으로 내보낸다(D11). 원래 PC의 DB 키는 어디에도 필요하지 않다. 읽기는 형식 1과 2를 받고 그 밖은 `unsupported-format`이다.
- **R16 복원 적용.** `restore-boot`는 키를 묶은 여는 함수를 받는다. 이전 사본의 확인은 그 함수로 열리는가로 한다(D12). 평문 이전 사본은 키를 묶은 함수로는 열리지 않으므로 `restore-previous-unverified`다.
- **R17 평문 잔여 없음.** 전환·백업·복원이 끝난 뒤, 그리고 `exportCopy`가 돌아온 각 시점에 데이터 폴더(DB, `-journal`, 작업 파일, `backup-tmp/`, `restore/`)의 어떤 파일 바이트에도 표식이 없다. 예외는 전환이 끝나기 전의 평문 원본 하나뿐이다.
- **R18 보호 범위 문서.** DB 밖에 쓰는 경로(삭제 장부, 모델 캐시, CLI 실행 폴더, `secrets.json`, `db-key.json`, 잠금 파일, 로그, 임시 폴더, Electron userData)의 보호 범위를 ADR 0010 "보호 범위" 절에 둔다. 데이터 폴더에 새 경로를 더하면 그 표에 줄을 더한다.

### Windows 설치본 (T4)

- **R19 실측.** 실제 Windows 11 설치본에서 드라이버 로드, 저장, 종료 후 재시작, 검색, 백업·복원을 합성 데이터로 실행하고 결과를 `docs/research/`에 기록한다. macOS 실행은 이 항목의 증거가 아니다.

## 완료 기준 (테스트 가능한 형태)

테스트 이름에 번호를 넣는다. 파일·대역·단언은 T0가 정한다.

### T1

- **DBE-C1 (R2).** 빈 키, `undefined` 키, 16바이트 키로 `openBetterSqlite3`를 부르면 `DatabaseKeyError`(`key-invalid`)가 나고 그 경로에 파일이 생기지 않는다. `withDatabaseKey`는 묶는 순간 같은 오류를 낸다.
- **DBE-C2 (R1, R3).** 키로 만든 DB에 표식 글을 넣고 닫으면 파일의 첫 16바이트가 평문 머리말이 아니고 폴더의 바이트에 표식이 없으며, 같은 키로 다시 열면 FTS5 검색이 그 행을 찾는다.
- **DBE-C3 (R3).** 틀린 키로 열면 `key-wrong`, 평문 파일에 키를 주면 `not-encrypted`이고, 두 경우 모두 파일의 SHA-256이 그대로이며 새 파일이 없다.
- **DBE-C4 (R1, R17).** 암호화 DB에서 표식이 든 행을 고치는 트랜잭션이 열려 있는 동안 `-journal` 파일이 있고 폴더의 바이트에 표식이 없다.
- **DBE-C5 (R4).** 키 저장소가 만든 키는 다시 읽으면 같고 `db-key.json`에 키의 원래 바이트·16진·base64가 없다. 두 번째 `create()`는 키를 바꾸지 않는다. OS 보호 불가이면 `unavailable`이고 파일이 생기지 않으며, 읽을 수 없는 키 파일은 바뀌지 않는다.
- **DBE-C6 (R5).** `unlockDatabase`가 R5 표대로 답한다: 대표로 `fresh`+`missing`은 `create()` 한 번에 키를 주고, `encrypted`+`missing`은 `db-key-missing`이며 `create()`를 부르지 않고, 제품 빌드에 키 출처가 없으면 `db-key-unavailable`이다.
- **DBE-C7a (R5a, F13).** 맞는 키의 암호화 정본에 쓰다 만 `-journal`이 있는 충돌 이미지에서 키 출처로 `bootBackend`를 부르면 시작이 성공하고 정본은 커밋된 내용만 가지며 `-journal`이 없다. 같은 이미지에 틀린 키를 주면 `db-key-wrong` 또는 `db-unreadable`로 거절되고 데이터 폴더의 파일 목록과 각 파일의 SHA-256(저널 포함)이 시작 전과 같다.
- **DBE-C7 (R6).** 암호화 프로필에서 키가 없거나 틀린 키 출처로 `bootBackend`를 부르면 거절되고 `startFailureReport`의 사유가 `db-key-missing`·`db-key-wrong`이며, 데이터 폴더의 파일 목록과 각 파일의 SHA-256이 시작 전과 같다.
- **DBE-C8 (R7, R8).** 키 출처와 `vectorIndexing`으로 빈 프로필에서 시작하면 `pki.sqlite`와 `vectors/index.sqlite`가 `encrypted`로 분류되고 설정 응답이 `applied`다.

### T2

- **DBE-C9 (R10, R11).** 표식 문서를 가진 평문 DB를 전환하면 결과가 `encrypted`로 분류되고, 키로 열어 키워드 검색이 그 문서를 찾으며, 작업 파일이 없고 폴더의 바이트에 표식이 없다(전환 전에는 있었다).
- **DBE-C10 (R12).** `copied`·`verified` 뒤에 끊으면 원본의 SHA-256이 그대로이고 그 시점의 작업 파일에 표식이 없으며, 다시 부르면 전환이 끝나고 검색된다.
- **DBE-C11 (R11, R12).** 사본에서 행 하나가 빠지면 `MigrationError`(`verify-failed`)가 나고 원본의 SHA-256이 그대로이며 작업 파일이 없다.
- **DBE-C12 (R10).** 쓰다 만 `-journal`이 옆에 있는 평문 파일을 전환하면 결과는 커밋된 내용만 갖고(쓰다 만 값이 없다) `-journal`이 없다.
- **DBE-C13 (R13).** 이전 버전이 남긴 상태(평문 정본, 평문 `staged.sqlite`, 표식 `staged`)에서 키 출처로 시작하면 성공하고, 정본은 암호화돼 있고 복원한 쪽의 내용을 가지며, 데이터 폴더에 평문 머리말로 시작하는 파일이 없고 두 DB의 표식이 어느 파일 바이트에도 없다.

### T3

- **DBE-C14 (R15, R17).** 저장소에 든 형식 1 백업 파일을 키를 가진 새 프로필에 준비하면 `staged`가 되고, `staged.sqlite`가 그 키로 열려 표식 문서를 가지며, `exportCopy`가 돌아온 시점과 끝난 뒤 모두 데이터 폴더에 평문 머리말 파일과 표식 바이트가 없다.
- **DBE-C15 (R14, R15).** 프로필 A에서 만든 백업(머리말 `format` 2)을 다른 키의 프로필 B에 암호구만으로 준비·적용하면 B의 정본이 B의 키로 열려 표식 문서를 가진다. A의 키로는 `key-wrong`이다.
- **DBE-C16 (R14, R17).** 백업 중 `exportCopy`가 돌아온 시점에 `backup-tmp/`의 파일은 `encrypted`로 분류되고 표식 바이트가 없으며, 끝난 뒤 `backup-tmp/`는 비고 백업 폴더의 파일에 표식 바이트가 없다.
- **DBE-C17 (R16).** 암호화 프로필에서 복원을 적용한 뒤 되돌리면(`rollbackRestore`) 정본이 이전 내용으로 키로 열린다. 평문 이전 사본을 키를 묶은 여는 함수로 되돌리려 하면 `restore-previous-unverified`이고 정본이 바뀌지 않는다.
- **DBE-C18 (R18).** ADR 0010 "보호 범위" 절이 데이터 폴더의 경로 상수(`tombstone-ledger.jsonl`, `backup-tmp`, `restore`, `models`, `vectors`, `cli-runs`, `secrets.json`, `db-key.json`, `backend.lock`, `instance.lock`) 모두를 이름으로 담는다.

### T4 — 수동 — Windows 설치본

실제 Windows 11과 R04 설치 파일이 있어야 판정된다. 기록 파일: `docs/research/<날짜>-DBE-windows-installer.md`. 공통 증거 칸: 실행 날짜, Windows 판·빌드, 앱 버전과 커밋, 설치 파일 이름과 SHA-256, 실행한 사람, 결과(통과·실패·판정 불가).

- **DBE-C19 (R19) 수동 — Windows 설치본: 로드·저장·재시작·검색.** 순서: 빈 `%LOCALAPPDATA%\PKI`에 설치본 실행 → 합성 문서 가져오기 → 검색 → 종료 → 재시작 → 같은 검색. 증거 칸: 네이티브 모듈 로드 여부(시작 오류 없음), `pki.sqlite` 첫 16바이트의 16진 값, `db-key.json` 존재, 재시작 전후 검색 결과 수, 설정 화면의 "데이터베이스 암호화" 문구.
- **DBE-C20 (R19) 수동 — Windows 설치본: 백업·복원.** 순서: 백업 만들기 → 데이터 폴더를 비운 새 프로필에서 그 백업을 암호구만으로 복원 → 검색. 이전 버전 설치본이 만든 형식 1 백업 하나도 복원한다. 증거 칸: 백업 파일 머리말의 `format`, 복원 뒤 검색 결과 수, 형식 1 복원 결과, 복원 뒤 `pki.sqlite` 첫 16바이트.
- **DBE-C21 (R19) 수동 — Windows 설치본: 잠김과 평문 잔여.** 순서: 종료 후 `db-key.json`을 다른 곳으로 옮기고 시작 → 문구 확인 → 되돌리고 시작. 그리고 합성 표식을 넣은 문서로 전환(이전 버전 설치본의 평문 프로필 위에 새 설치본)·백업·복원을 한 뒤 데이터 폴더와 Electron userData의 모든 파일에서 표식을 찾는다. 증거 칸: 잠김 문구, 잠긴 동안 데이터 폴더 파일 목록이 그대로인지, 전환 뒤 평문 머리말 파일 수, 표식 발견 수(0이어야 한다)와 찾은 폴더, 읽지 못한 경로 수.
- **DBE-C22 (R9, R19) 수동 — Windows 설치본: 구성요소 기록.** 증거 칸: 드라이버 패키지 이름과 판, 그 안의 SQLite3 Multiple Ciphers 판과 SQLite 판(`sqlite_version()`), 고정한 암호 방식, 패키지와 번들 구성요소의 라이선스 글(파일 경로와 SPDX), 설치본의 SBOM(`sbom.cdx.json`)에서 네이티브로 표시된 구성요소 목록, `.node` 파일의 서명 상태와 Smart App Control·백신의 차단 여부, 가정 A1~A10 각각의 결과.

## 미검증 범위

- 가정 A1~A10 전부. A3은 macOS 스파이크로 기본 경로를 확인했고(F10, F11), 제품 스키마 전체에서의 결과는 T1·T2 시험이 본다.
- 실제 `safeStorage`(DPAPI·키체인)는 테스트에서 부르지 않는다. 암호화 대역(`doubleCipher`)으로 시험한다.
- 실제 크기의 DB에서 전환·백업·형식 1 복원의 시간과 메모리, 전환에 필요한 여유 디스크(원본의 약 2배).
- 평문 파일을 지운 자리의 디스크 잔여, Chromium userData에 화면 응답이 캐시되는지(T4 C21에서 바이트로 본다).

## 작업 분해 (잠정)

| 작업 | 내용 | 선행 | 완료 기준 |
|---|---|---|---|
| T0 | 이 스펙, ADR 0010 개정, C1~C18의 테스트를 실패 예상 표시로, 형식 1 백업 파일 fixture, 인터페이스 대역 | — | 테스트가 단언이나 "미구현"에서 실패함을 보인다 |
| T1 | 드라이버 교체, 키 옵션과 확인, 키 저장소와 통로, 키 풀기, 잠김, 벡터 색인, 표시 | T0 | C1~C8, C7a |
| T2 | 파일 전환, 프로필 전환, 시작 순서 | T1 | C9~C13 |
| T3 | 백업 형식 2, 복원 준비·적용, 평문 잔여, 보호 범위 문서 유지 | T1, T2 | C14~C18 |
| T4 | Windows 설치본 실측과 기록(수동) | T1~T3 | C19~C22 |

## 변경 이력

| 날짜 | 변경 | 사유 |
|---|---|---|
| 2026-12-01 | 초안 작성 | 이슈 #370 T0 |
| 2026-12-01 | 정본 쪽 파일에서 `restore/staged.sqlite`를 복원 표식이 `staged`일 때만 세도록 고침(용어표, R5, R5a, D4의 "정본 쪽 파일"). D6에 `developmentEntry` 한 문장 | 리뷰 DL-1: 복원 준비 중 꺼져 남은 반쪽 `staged.sqlite`와 저널이 맞는 키에서도 `db-key-wrong`을 내 프로필을 영구히 잠근다. 리뷰 M1: 개발 진입이 제품 빌드로 보여 거절된다 |
| 2026-12-01 | R11 `foreign_key_check`를 "빈 결과"에서 "원본보다 위반이 많지 않음"으로 고침 | T2 구현의 잠정 결정을 스펙에 맞춤: 원본이 이미 가진 위반이 있으면 전환이 매번 `verify-failed`로 끝나 시작이 영영 거절됨 |
| 2026-12-01 | R5a 1단계는 `SQLITE_NOTADB`(틀린 키)만 판정하고 저널이 있으면 그 밖의 결과는 2단계로 넘김. 임시 사본 접두와 시작 시 정리. D5 사유 넷 | 최종 델타 검토 N2(스키마 변경 중 충돌 이미지에서 본 파일만의 사본은 `SQLITE_CORRUPT` — 맞는 키가 거절됨), S7, S8 |
| 2026-12-01 | 키 확인 R5a 신설 — 저널이 있으면 데이터 폴더 밖 사본에서 확인, `db-unreadable` 사유 추가, C7a 추가, F13 | 델타 검토 N1: 읽기 전용 확인은 저널이 남은 맞는 키 프로필을 영구히 잠그고, 틀린 키 읽기·쓰기 열기는 원본을 바꾼다(F13 실측) |
| 2026-12-01 | `db-key-wrong` 판정을 키 풀기 단계(암호화된 정본 쪽 파일마다 읽기 전용 열기)로 앞당김 — 그림, R5, R6, R13 | T0 독립 검토 M1: 작업 파일 정리·복원 적용 뒤에 판정하면 거절된 시작이 데이터 폴더를 바꿔 R6·C7과 어긋남 |
| 2026-12-02 | R12: 검증 실패 때 작업 파일의 연결을 닫은 뒤 지운다고 명시. DBE-C11 시험에 순서 단언 추가 | Windows에서 DBE-C11이 `EPERM`으로 실패(열린 연결이 `.encrypting`을 잡은 채 삭제 시도) |
