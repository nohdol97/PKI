# 아키텍처 결정 기록 (ADR)

제품 구조에 관한 결정을 하나씩 적은 문서다. 결정마다 맥락, 결정, 기각한 대안과 이유, 결과를 담는다. 낯선 말은 [ARCHITECTURE 0절](../ARCHITECTURE.md#0-처음-나오는-말)에 풀이가 있다.

**상태의 뜻**

- **잠정 — 배포처 검증 대기**: 실행 근거 없이 정했다. [ARCHITECTURE 9절 가정 표](../ARCHITECTURE.md#9-가정-표)의 가정에 걸려 있으며 R07(이슈 #37)에서 확정하거나 고친다.
- **사용자 확인 대기**: 사용자가 정할 일인데 아직 묻지 못했다. 개발이 멈추지 않도록 잠정으로 고른 쪽을 따라 진행한다. [ARCHITECTURE 맨 위 표](../ARCHITECTURE.md#사용자-확인이-필요한-결정)에 모여 있다. 2026-11-21 사용자가 판단을 위임해 네 건(0002·0005·0006·0010)을 모두 정했다. 지금 이 상태인 ADR은 없다.
- **확정**: 실행 근거가 필요 없는 결정(사용자 결정, 정책의 모양).
- **미결**: 아직 정하지 않았다. 결정 기준만 적혀 있다.

| 번호 | 결정 | 상태 | 걸린 가정 |
|---|---|---|---|
| [0001](0001-modular-monolith-and-stack.md) | 모듈형 모놀리식과 TypeScript 스택 | 잠정 | A13, A18 |
| [0002](0002-authority-in-product-records.md) | 정본은 제품의 기록, 엔진·벡터·Wiki는 투영 | 잠정, 결정 위임으로 정함(정본 유지, R07에서 재판단) | A09 |
| [0003](0003-phase1-without-engine.md) | Phase 1은 제3자 지식 엔진 없이, 어댑터와 null 구현으로 | 잠정(범위 제한 3번 문장은 0021이, 3·4·5·6번의 일부는 0022가 대체) | A10 |
| [0004](0004-embedded-storage.md) | 저장소 — better-sqlite3 정본, 벡터는 어댑터 뒤(sqlite-vec 후보), 그래프 DB 없음 | 잠정 | A07, A08, A17 |
| [0005](0005-llm-providers.md) | LLM Provider — CLI 2종과 API 키 필수 경로, 배포 빌드는 검증된 CLI만 실행 | 잠정, 결정 위임으로 정함(가져오기 뒤의 추출은 백그라운드) | A01~A06, A22 |
| [0006](0006-embedding.md) | Embedding — 별도 계약, bge-m3를 Node에서, 설치 뒤 준비 | 잠정, 결정 위임으로 정함(모델은 설치 뒤 준비) | A11, A12 |
| [0007](0007-packaging.md) | 패키징 — Electron + electron-builder(NSIS) + electron-updater | 잠정 | A13, A14, A15 |
| [0008](0008-security-baseline.md) | 첫 slice부터 적용하는 보안 기준선 | 확정 | — |
| [0009](0009-license.md) | 제품 라이선스 MIT와 번들 금지 범위 | 확정 | — |
| [0010](0010-encryption-at-rest.md) | 저장 데이터 암호화의 범위와 키 보관 | 잠정, 결정 위임으로 정함(정본 평문 시작, 비밀 값은 `safeStorage` 암호문 파일. 번복 시 V01-T03·T11 재작업) | A16, A19 |
| [0011](0011-sidecar-language.md) | 사이드카 언어 — Python, Go 단일 바이너리, 또는 없음 | **미결** | R03·R04 결과 |
| [0012](0012-upstream-and-fork-ownership.md) | 공용 저장소와 배포처 포크의 소유 경계 | 확정 | — |
| [0013](0013-failure-recovery.md) | 저장소 사이의 실패 복구 — 정본 먼저, fence와 tombstone, 투영은 재구축 | 잠정 | A20 |
| [0014](0014-egress-policy-and-consent.md) | 외부 전송 정책과 동의 | 확정 | — |
| [0015](0015-document-parsing-stack.md) | 문서 파싱 구성 — 형식별 순수 JavaScript 파서, 압축 검사를 앞에 | 잠정 | — (배포처 S16, S17) |
| [0016](0016-connector-sdk-v2.md) | Connector 규격 v2 — 출처·순서를 싣는 레코드, 네 가지 변경, 버전 검사 | 잠정 | — (배포처 S18) |
| [0017](0017-local-files-in-place.md) | 로컬 파일은 사본 없이 승인한 자리에서 읽는다 — 색인은 정본 안의 원본 정체 기록이고 파생물 종류가 아님, 정규화는 백엔드 밖의 호스트 프로세스에서, 경로 경계는 닫는 쪽 | 잠정 | — (배포처 S23~S25) |
| [0018](0018-fork-registration-at-build-time.md) | 배포처 수집기는 빌드할 때 진입점 주입으로 등록 — 등록 객체, 사이트 종류만, 시작 시간 제한, 새 객체 재점검, 믿는 코드 | 잠정 | — (배포처 S26, S27) |
| [0019](0019-connector-credentials.md) | 수집기 자격 증명은 V01의 비밀 값 저장소에 인스턴스별 칸으로 두고 `initialize`의 접근자로 건넨다 — 규격에는 선택 항목으로만 더하고 버전은 2 그대로, 거부는 수집기가 알리고 사유는 저장소가 정함, 거부된 값은 한 시간마다 다시 시도하지 않음 | 잠정 | — (배포처 S28, S29) |
| [0020](0020-installed-scopes-in-registration.md) | 포크의 인스턴스 범위는 등록이 빌드할 때 묶어 설치본에 싣는다 — 범위 파일의 자리 고정과 빌드 판정, 실행본은 파일을 읽지 않음, 모듈 경계 규칙의 예외 하나 | 잠정 | — (배포처 S30, S31) |
| [0021](0021-semantic-registry-on-existing-rows.md) | Semantic 등록부는 기존 행 위의 이력과 입구이고, 사용자가 정한 행은 자동 처리가 넷으로만 건드린다 — 연결에는 확정된 표기만 쓴다(ADR 0003의 3번 문장을 대체) | 잠정 | — (배포처 S32) |
| [0022](0022-entity-resolution-and-conflicts.md) | 개체 해소는 결정론 신호와 사용자의 합치기이고, 합치기는 줄 하나이며, 충돌은 표시만 한다 — 관계 탐색은 깊이 3까지다(ADR 0003의 3·4·5·6번 일부를 대체) | 잠정 | — |
| [0023](0023-analytical-semantic-rows-and-data-checks.md) | 분석 의미는 등록 행과 데이터 검사이고, 제품은 값을 계산하지 않는다 — 검사가 필요한 종류는 유형 정의의 규칙이 정하고, 프로파일은 꺼 둔 채 나간다(ADR 0003을 대체하지 않는다) | 잠정 | — (배포처 S34) |
| [0024](0024-wiki-as-projection-in-canonical-sqlite.md) | Wiki는 정본 SQLite 안의 투영이고 OSS는 들이지 않는다 — 삭제는 같은 트랜잭션에서, 낡음은 Wiki 자신의 입력 순번으로, 사용자 편집은 읽을 때 겹친다(I04 등록표의 Wiki 줄 실행 위치를 `canonical`로 고침) | 잠정 | — (배포처 S35) |
| [0025](0025-retrieval-strategies.md) | 검색 전략의 기본 켬 목록 — dev·T0 측정에서 선택 전략이 유지 조건을 채우지 못해 키워드·메타데이터·합치기만 켠다 | 잠정 | — (배포처 T1·실제 추출로 재판정) |
| [0026](0026-vector-index-generations.md) | 벡터 색인은 앱 코드의 전수 코사인 비교를 잠정 구현으로 하고, 세대를 옆에 만들어 한 번에 바꾼다 — 정본과 다른 SQLite 파일, `reset` 대신 `beginRebuild`·`activate`, 교체는 `projection-rebuild` 작업, 켜는 것은 옵션 `vectorIndexing`(ADR 0004의 첫 색인 전 구현 선택·ARCHITECTURE 3.2절을 R07보다 먼저 잠정으로 넘음) | 잠정 | — (R07, 배포처 S39) |
| [0027](0027-session-credentials-interactive-login.md) | 대화형 로그인 세션은 셸의 로그인 창이 얻어 같은 저장소 칸에 두고, 회전값은 수집기가 세션 칸에만 되쓴다 — 로그인 창은 화면의 단추가 열고 설명은 포크 등록의 `login`, 창은 어댑터 `LoginHost` 뒤, 새 사유 `login-required`(재시도 상한은 거부와 같음), 규격 버전 2 그대로(ADR 0019를 고치지 않고 잇는다) | 잠정 | — (배포처 S49) |
| [0028](0028-owner-groups-as-source-label.md) | 그룹 자산은 원본에 붙는 소유 표시(`sources.owner_group_id`)이고 접근 통제가 아니며 파생물은 계보로 읽는다 — 걸러 보기는 `visible` 뒤를 감싼 등록부 하나, 그룹의 정의는 포크 등록의 그룹 디렉터리(`ownerGroups`), 자료는 이 PC의 정본에만 두고 구성원 사이의 전송은 없다 | 잠정 | — (배포처 S50) |
| [0029](0029-collector-raw-payload-as-text.md) | 수집기가 넘긴 원문은 version 줄의 글자 칸에 두고, 보기 전용으로 글자로만 보인다 — 규격의 선택 칸 `raw`(글자만, 262,144자까지, 버전 2 그대로), `source_versions.raw`(해시 밖, 삭제·백업·암호화는 줄을 따라감), 찾기·외부 전송에 안 씀, HTML도 꺾쇠째 글자(ADR 0008을 그대로 적용). 0028은 GRA 브랜치가 쓴다 | 잠정 | — (배포처 S51) |

A21(실제 Provider의 인용문 정확도)은 ADR이 아니라 V02 spec의 추출 요구사항에 걸려 있다.

새 ADR은 다음 번호로 추가한다. 뒤집힌 ADR은 지우지 않고 맨 위에 무엇으로 대체되었는지 적는다.
