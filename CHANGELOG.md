# CHANGELOG.md — StudyHub

모든 변경은 한국어로 기록하며, 단계(Phase)별로 묶습니다.

## [Unreleased] — 2026-11-30 (OAUTH-CALLBACK-FIX: 실 google server_error 확인)

### 실측
- rc.7 실로그인: 콜백 도착, 앱 오류 `연동이 취소되거나 거부되었습니다: server_error`.
- Supabase가 Google 코드 교환에 실패해 우리 루프백으로 `error=server_error`를 반환한 상태.
- Supabase 제공자 Client ID ≠ 앱 번들 Desktop Client ID(`CLIENT_IDS_MATCH false`, 해시만 기록).
- 원인은 Supabase 대시보드의 Google provider 자격증명/리다이렉트 설정이며 사용자 조치 필요.
- 앱 코드/설정 변경 없음 → rc.7 산출물 유지. 커밋은 문서 정리만 추가.

## [Unreleased] — 2026-11-30 (OAUTH-CALLBACK-FIX: rc.7 provider 비교 수정)

### 원인/수정
- rc.6 실로그인이 여전히 거부된 원인: 위임 모드에서도 provider 비교가 남아 있어
  코디네이터 값(`google-drive`)과 GoTrue 콜백 값(`google`)이 달라 STATE_MISMATCH로 처리됨.
- 위임 모드에서는 provider 비교 생략(GoTrue가 provider를 바인딩), 일반 흐름은 기존 검증 유지.
- 브라우저 오류 페이지가 오류 코드별 구체적인 한국어 메시지를 표시하도록 개선.

### 검증
- 타겟 Vitest 19 passed, 전체 527 passed / 5 skipped, typecheck/lint/build 0, rc.7 재빌드.

## [Unreleased] — 2026-11-30 (OAUTH-CALLBACK-FIX: rc.6 state 위임)

### 실측 원인
- `out/oauth-state-diagnose.cjs`: Supabase가 우리 state를 무시하고 자체 UUID state 생성
  (`GOOGLE_STATE_MATCHES_OURS=false`, `GOOGLE_STATE_IS_UUID=true`), `redirect_to`는 보존.
- rc.5의 루프백 state 일치 검증이 이를 거부해 실로그인이 STATE_MISMATCH로 실패.

### 수정
- `delegatedState` 모드 추가: GoTrue 경유 로그인은 state 왕복 대신 PKCE + 코드 1회성으로 보호.
- 일반 provider 흐름은 기존 state 검증 유지(기존 테스트 회귀 없음).

### 검증
- 타겟 Vitest 18 passed, 전체 526 passed / 5 skipped, typecheck/lint/build 0, rc.6 재빌드.

## [Unreleased] — 2026-11-30 (OAUTH-CALLBACK-FIX: rc.5)

### 원인/수정
- Google 직접 인증 코드를 Supabase 토큰 엔드포인트로 교환하던 경로를 Supabase GoTrue authorize 경유로 변경.
- 루프백 리스너 수명 5분 → 15분, 브라우저 성공 페이지 전송 후 세션 교환 시작.
- 잘못된 state/만료/재사용에 한국어 안내 페이지와 앱 내 `다시 시도` 버튼 추가.
- Supabase 토큰 교환에 publishable key Bearer 헤더 추가, 사용자 ID를 안정적인 Supabase user id로 사용.

### 검증
- Supabase authorize가 포트 포함 loopback redirect_to를 허용(302→Google).
- 패키징 rc.5 앱에서 `127.0.0.1:<port>/callback` 리스너 생존/경로 확인, 10초 후에도 응답.
- 잘못된 state 거부, 가짜 성공 없음, typecheck/lint/build 0, 전체 회귀 통과.

## [Unreleased] — 2026-11-30 (ACCOUNT-LIVE-FINAL: OAuth 콜백 완성)

### 변경/검증
- Supabase Google provider 활성화 확인(`AUTHORIZE_HTTP 302`, Google 리다이렉트 포함).
- 직접 Google Desktop OAuth 설정 유효(`GOOGLE_AUTHORIZE_HTTP 302`, invalid_client 아님).
- 루프백 콜백 수신 시 `onGrant`로 자동 로그인 완료되도록 수정, 콜백 자동완료 테스트 추가.
- 버전 `1.0.0-rc.7`, 설치 프로그램/언팩 재빌드, 전체 회귀 522 passed / 5 skipped(527).
- OAuth 리다이렉트 허용 위치/패턴을 한국어 설정 문서에 명시.

## [Unreleased] — 2026-11-30 (ACCOUNT-LIVE-VERIFY: 실연동 사전 검증)

### 검증 결과
- 스테이징 스키마 10개 테이블 조회 200(행 0), 재적용 없음.
- 익명 쓰기 401, 위조 JWT 401, 익명 조회 행 0 → RLS 기초 격리 확인.
- 직접 Google Desktop OAuth 302(유효 client), Supabase Google provider는 비활성(400).
- rc.3 시작 메뉴/제자리 업그레이드/기존 데이터 보존 재확인, GUI 960x600·1440x900 오버플로 0.

### UNVERIFIED
- Supabase Google provider 활성화 후 실제 브라우저 로그인, 2계정 RLS/Storage, Drive/Gmail/Calendar 동의.

## [Unreleased] — 2026-11-30 (ACCOUNT-LIVE: rc.3, 공개 설정 번들)

### 변경
- 버전 `1.0.0-rc.2` → `1.0.0-rc.7`, 설치 프로그램/언팩 빌드 재생성.
- `scripts/prepare-cloud-config.mjs` + 번들 `resources/cloud-config.json`: 일반 사용자가 환경변수/Client ID 입력 없이 로그인 가능.
- 환경변수 > userData > 번들 순으로 공개 설정을 읽고, 권한 있는 비밀 키는 생성·번들 금지.

### 검증
- User 환경 3개 값 확인(값 미출력), Supabase Auth health HTTP 200.
- 스테이징 스키마 사전 점검: 대상 테이블 10개 모두 404(마이그레이션 미적용 상태).
- 설치 앱을 환경변수 없이 실행: `source=bundled`, `ready=true`, 로그인 활성, Client ID 입력 0.
- 번들 설정에 privileged 키 없음(BUNDLED_SECRETS_PRESENT=false), typecheck/lint 0, targeted Vitest 통과.

### UNVERIFIED (사용자 조치 대기)
- 승인된 스테이징 SQL 적용 경로(management token/DB URL 없음), 실제 Google 로그인 완주,
  2계정 RLS/Storage 실격리, Drive/Gmail/Calendar 범위 동의.

## [Unreleased] — 2026-11-30 (ACCOUNT-FINAL: rc.2, 실연동 준비 검증)

### 변경
- 앱 버전 `1.0.0-rc.1` → `1.0.0-rc.7`, 설치 프로그램/언팩 빌드 재생성.
- 일반 사용자 화면에서 Client ID 입력 요구 없음(고급 BYO만 유지), Microsoft 로그인/API는 계속 비활성.

### 검증
- Windows User 환경에 3개 설정값 존재(값 미출력), 현재 프로세스 주입 후 Supabase Auth health HTTP 200.
- Electron GUI 960x600/1440x900 라이트/다크: config.ready=true, 로그인 버튼 활성, Client ID 입력 0, Microsoft UI 0.
- 시작 메뉴 바로가기 등록 확인, 기존 userData로 rc.2 제자리 업그레이드 후 할 일/설정/온보딩 유지.
- 대상 회귀 통과, 전체 회귀 520 passed / 5 skipped(525), typecheck/lint/build/audit 0.

### UNVERIFIED
- SQL 마이그레이션은 승인된 스테이징이 아닌 프로젝트로 판단되어 적용하지 않음.
- 실제 Google/Supabase 로그인 완주, 2계정 RLS 격리, Storage 정책 실적용, Drive/Gmail/Calendar 연동 승인 대기.

## [Unreleased] — 2026-11-26 (ACCOUNT 보강: 계정 전환·전체 RLS)

### 추가/변경
- 저장된 Google 계정 전환(`account:accounts`, `account:switch`), 세션을 계정별 safeStorage 키로 분리, 로그아웃 시 타 계정 세션 유지.
- `supabase/migrations/0002_sync_entities_rls.sql`: 동기화 대상 12개 엔티티 테이블 RLS + 비공개 Storage 사용자 폴더 정책.
- 계정 화면에 저장 계정 목록/전환 버튼 추가.

### 검증
- typecheck/lint 0, 대상 Vitest 11 passed(계정 전환·privacy·RLS 정적 커버리지).
- 실제 Supabase/Google 자격증명 부재로 실서비스 인증·RLS 적용은 UNVERIFIED.

## [Unreleased] — 2026-11-26 (ACCOUNT-06: 보안·프라이버시)

### 추가
- `main/account/privacy.ts`: 토큰 비포함 계정 내보내기, 백업, 명시 확인 문구 계정 삭제(로컬 학습 데이터 보존).
- 계정 화면 내보내기/백업/삭제 확인 UI, 확인 문구와 계약 IPC.

### 검증
- typecheck/lint 0, 대상 Vitest 3 passed — 내보내기 토큰 제외, 잘못된 확인 거부, 로컬 데이터 보존.
- 전체 회귀 515 passed / 5 skipped(520), 빌드 0, high/critical audit 0.
- 최종 설치 프로그램: arm64 `dist/StudyHub-Setup-1.0.0-rc.7-arm64.exe` (164,690,786B, sha256 `97fe536b8ef494f1742e1e6ba69b885f20ca1187860133b40229b14dc44338ed`),
  x64 `dist/StudyHub-Setup-1.0.0-rc.7-x64.exe` (170,526,401B, sha256 `c0702da55274529f4b123222cfaa726cd008cfcdba4d365b8105b4aa678242c9`), 내부 PE `aa64`/`8664`.

## [Unreleased] — 2026-11-26 (ACCOUNT-05: 기기·세션)

### 추가
- `main/account/devices.ts`: 등록 기기 목록/이름 변경/해지/마지막 동기화, 계정 격리, 프로필 revision 저장.
- 계정 화면 기기 카드(현재/해지 상태), 프로필 저장 UI, 오프라인 해지 한계 안내.
- 원시 OAuth 토큰은 기기/프로필 계약에 포함하지 않음.

### 검증
- typecheck/lint 0, 대상 Vitest 4 passed(기기 격리/해지/이름/프로필 revision).
- Electron GUI에서 기기·프로필·충돌 UI 동시 표시 확인.

## [Unreleased] — 2026-11-26 (ACCOUNT-04: 충돌 처리)

### 추가
- SQLite v18 `cloud_conflicts` — 로컬/원격 payload·revision 기록, 자동 덮어쓰기 금지.
- revision 기반 충돌 감지, `로컬 유지`/`원격 적용` 명시 해결 IPC와 계정 화면 카드.
- 전송 오류 시 outbox 보존 및 오류 상태, idempotent 재전송 키(account/kind/entity/revision).

### 검증
- typecheck/lint 0, 대상 Vitest 28 passed — 충돌 기록/해결, 네트워크 오류 보존, 계정 격리, idempotency.
- Electron GUI에서 충돌 1건 카드·두 버튼 표시, 해결 후 카드 소멸 확인.

## [Unreleased] — 2026-11-26 (ACCOUNT-03: 클라우드 동기화 기반)

### 추가
- `main/account/sync.ts`: outbox/revision/cursor/tombstone 기반 증분 동기화, idempotent push,
  비밀값 제거(sanitizePayload), 계정 격리, 충돌 감지, 미리보기·백업·명시 동의 가져오기, 일시정지.
- `cloudSyncAiOptIn` 설정(기본 OFF) — AI 채팅/첨부는 동기화 제외.
- `account:sync-*` IPC와 계정 화면의 대기/커서 상태, 수동 동기화, 동의 가져오기, 일시정지 UI.

### 검증
- typecheck/lint 0, 대상 Vitest 7 passed(sync), GUI 960x600·1440x900 라이트/다크에서 동기화 UI 표시·오버플로 0.
- 두 기기 수렴/idempotency/오프라인 큐/충돌 보존/다른 계정 거부/동의·백업 게이트를 모의 transport로 검증.

### 미검증
- 실제 Supabase 전송/RLS/Storage는 자격증명·승인 대기.

## [Unreleased] — 2026-11-26 (ACCOUNT-02: Google 로그인)

### 추가
- `main/account/auth.ts`: Google 시스템 브라우저 OAuth(PKCE S256·state·127.0.0.1 루프백·만료/재사용 거부),
  Supabase 코드 교환, safeStorage 세션 저장, 갱신/취소/로그아웃, 공개 세션만 노출.
- `account:*` IPC와 계정 화면의 로그인/취소/세션 갱신/로그아웃/신원 표시.
- 이메일 기반 자동 병합 금지 — `provider+providerSubject`로만 신원 연결. StudyHub 로그인과 서비스 권한 분리.

### 검증
- typecheck 0, 대상 Vitest 19 passed(3 files): PKCE URL, 세션 저장, replay 거부, 취소/로그아웃, 설정 누락, 갱신.
- Electron GUI 960x600·1440x900 라이트/다크: 로그인/로컬 버튼, 설정 대기 안내, Microsoft 숨김, 오버플로 0.

### 미검증
- 실제 Google/Supabase 자격증명과 실시간 콜백·토큰 갱신은 승인 대기.

## [Unreleased] — 2026-11-26 (ACCOUNT-01: 계정 기반)

### 추가/변경
- SQLite v17: `cloud_accounts`(Google만), `cloud_devices`, `cloud_profiles`, `cloud_sync_state`, `cloud_outbox`, `cloud_tombstones` — 기존 로컬 데이터 비파괴 추가.
- `shared/account.ts` 계약, `main/account/config.ts` 설정 발견(환경변수/공개 config, 금지 키 즉시 거부), 기기 UUID 영속 설정.
- 계정 화면(Google 로그인/Continue Locally/기기/설정 대기 안내)과 `account:*` IPC.
- Microsoft 로그인/To Do·OneDrive API UI 숨김(코드·DB·로컬 OneDrive 기능 보존).
- `supabase/migrations/0001_account_foundation.sql`(RLS 포함), `docs/ACCOUNT_SETUP_KO.md`.

### 검증
- typecheck/lint 0, 대상 Vitest 28 passed(5 files), GUI 960x600·1440x900 라이트/다크 오버플로 0·`PAGE_ERRORS []`.

### 미검증
- Supabase Project URL/publishable key/Google desktop Client ID 미제공, 실제 OAuth/쓰기/RLS 적용은 승인 대기.

## [Unreleased] — 2026-11-26 (RC-UX-01: UI·로그인·업데이트)

### 추가/변경
- 버전 `0.1.0` → `1.0.0-rc.7`(semver prerelease), ARM64/x64 설치 프로그램 재빌드.
- 간편 로그인: Microsoft/Google 버튼 2개, BYO Client ID는 고급 섹션으로 이동, 개발자 등록 정보는 env 주입(`STUDYHUB_DEV_*_CLIENT_ID`), 가짜 성공 없음.
- AI 어시스턴트: 접기 가능한 대화 사이드바, 하단 플로팅 컴포저(모델 검색/그룹 선택, 근거 첨부, 에이전트, 전송/취소), API 키·엔드포인트·고급 파라미터를 설정 → AI로 이관.
- 전역 UI: 중립 계층 표면 토큰과 컴팩트 사이드바(208px/56px).
- 업데이트: `updateChannel`/`autoUpdateEnabled`/`updateCheckOnStartup` 설정, 시작·주기 확인, 릴리스 노트 표시, 2단계 안전 재시작(노트 저장 flush).
- `electron-builder.publish.yml`(env 기반, 미실행), 채널별 로컬 manifest 생성기, `docs/RC_UX_SETUP_KO.md`, `docs/OAUTH_SETUP.md` 갱신.

### 검증
- typecheck/lint 0, 대상 Vitest 88 passed(7 files), OAuth 모의 단위 16 passed(4 files).
- 전체 GUI 960x600·1440x900 라이트/다크에서 7개 대표 화면 오버플로 0·라벨 없는 버튼 0·`PAGE_ERRORS []`.
- 모델picker 검색/그룹 1, 사이드바 접기, 스트리밍 Markdown·도구 승인 카드·되돌리기(DB 0건) 확인.
- 간편 로그인 버튼 2개·계정 수 변화 0(가짜 성공 없음), 모의 OAuth는 단위 테스트로 검증.
- 로컬 업데이트: stable/beta not-available, 신규 beta `available(1.0.0-rc.7)`, 다운그레이드·잘못된 아키텍처 `not-available`, blockmap 포함/미포함 다운로드 모두 `downloaded(100%)`.
- rc.1 설치 프로그램으로 설치→노트/설정 생성→재시작 유지→제거 후 DB 유지 확인.

### 미검증
- GitHub owner/repo 미설정, 실제 서명·SAC·다운그레이드 실서명 검증, 네이티브 x64, 실제 OAuth/AI 계정.

## [Unreleased] — 2026-11-25 (Phase 10: 릴리스 준비, GOAL-10-2)

### 추가 (GOAL-10-2)
- `docs/USER_GUIDE.md`: 설치·온보딩·색인·검색·문서/OCR·학습·대시보드·노트/오답·클라우드·AI/RAG/승인·트레이·업데이트·백업 복구·권한/개인정보/문제 해결 한국어 안내.
- `docs/RELEASE_NOTES.md`: v1.0 RC 기능/지원 플랫폼/체크섬/알려진 문제/오픈소스 라이선스.
- `docs/RELEASE_READINESS_REPORT.md`: 요구사항별 PASS/UNVERIFIED/DEFERRED 매트릭스, 구현 대비 릴리스 준비 분리, D-02/D-03/D-10 미결정, 블로커·수락 절차·배포 지시서(미실행). 최종 판정 **NOT READY**.

### 검증
- 클린 프로필 설치→온보딩→폴더 선택→색인(5)→검색(5)→뷰어→노트→재시작 영속→제거 후 DB 유지 E2E 통과.
- 설치 프로그램 체크섬 문서 일치 확인(재빌드 없음), 코드 변경 없음으로 GOAL-10-1 게이트 재사용.

## [Unreleased] — 2026-11-25 (Phase 10: 패키징·업데이트, GOAL-10-1)

### 추가 (GOAL-10-1)
- `electron-builder.yml`: ARM64/x64 별도 NSIS, 사용자별 설치(권한 상승 없음), 시작/바탕화면 바로가기, 데이터 유지 제거, `publish: null`, 서명 검증 유지.
- `scripts/make-app-icon.mjs`, `resources/app-icon.ico`: 16~256px 다중해상도 앱 아이콘.
- `main/updates/service.ts` + IPC/preload/설정 UI: 안정 채널 업데이트 확인·다운로드·설치·재시작 동의, 진행률/오류 상태, 신뢰 피드만 사용.
- `.github/workflows/ci.yml`, `.github/workflows/package.yml`: PR/push 품질 게이트, 태그/수동 매트릭스 빌드·체크섬·아티팩트 보관, 게시는 명시 차단.
- `electron-builder.signing.yml`: env 기반 Authenticode 서명 준비(`WIN_CSC_LINK`/`WIN_CSC_KEY_PASSWORD`/`WIN_CSC_SHA1`, sha256). 실제 서명 미실행.
- `docs/PACKAGING_SIGNING_UPDATES_KO.md`: 산출물/체크섬, NSIS 설치·기능·제거 E2E, 데이터 보존·롤백, 업데이트 동의, D-02/D-03 결정, SAC 검증 계획.

### 수정
- `package.json` 손상 복구(테스트 출력이 덮어써짐) + author/dist 스크립트/electron-builder·updater 의존성 재기록.
- `scripts/make-tray-icon.mjs` 계열 ESM 스크립트의 `Buffer` 명시 import 패턴을 신규 스크립트에도 적용.
- `shared/ipc.ts`: 업데이트 채널/상태 계약과 화이트리스트 테스트 갱신.

### 산출물/검증
- `StudyHub-Setup-0.1.0-arm64.exe` 156.8MB SHA256 `7db3f73e…`, `StudyHub-Setup-0.1.0-x64.exe` 162.4MB SHA256 `10089b6d…`.
- 내부 PE: ARM64 `aa64`, x64 `8664`. 패키징 앱 실행/검색/설정 정상, 재시작 후 데이터 유지 확인.
- NSIS 조용 설치 → 설치 앱 검색(4건)·뷰어·학습 CRUD·AI 설정·트레이/Alt+Space → 재시작 유지 → 조용 제거 후 userData 유지 확인.
- 패키징 앱 v16→v15 강등 후 자동 재마이그레이션, pre-migration 백업 복원 재기동까지 `MIGRATION_OK true`로 검증.
- 로컬 HTTP 업데이트 피드에서 idle→available→downloaded→consent 흐름 및 not-available/error 확인.
- typecheck/lint/build 0, 전체 Vitest 487 passed/5 skipped, `npm audit --audit-level=high` 0(전체 moderate 6은 빌드 도구 체인).

### 미검증(명시적 다음 조치 포함, 문서 Section 6 참조)
- 네이티브 x64 실기(현재 에뮬레이션), 실제 Authenticode 서명, 서명 업데이트 검증, 다운그레이드 차단, SAC 활성 클린 VM, 실제 공개 피드, 클라우드/AI API, OneDrive 하이드레이션, 멀티모니터/DPI 실기, Phase 7 잔여.

## [Unreleased] — 2026-11-25 (Phase 9: 품질·보안 감사, GOAL-9-2)

### 추가 (GOAL-9-2)
- `docs/QUALITY_AUDIT_REPORT.md`: SPEC-SEC-001~010 / SPEC-A11Y-001~008 항목별 PASS·UNVERIFIED 근거, 토큰/비용 상한·원격 동의, 전체 회귀/복구 리허설/잔여 항목 기록.
- `docs/THIRD_PARTY_LICENSES.md`, `shared/licenses.ts`, `scripts/generate-licenses.mjs`: 직접 의존성 48개 라이선스 목록 생성 및 설정→정보 크레딧 표시(SEC-010).
- 인앱 '모션 줄이기' 설정(`motionReducedEnabled`)과 토글 추가 — 시스템 `prefers-reduced-motion`과 OR 적용(A11Y-004).

### 수정
- `scripts/make-tray-icon.mjs`: `node:buffer`에서 Buffer를 명시 import — 전체 `npm run lint`의 `no-undef` 11건 해결.

### 검증
- `npm audit` 취약점 0건, typecheck 0, lint 0, 전체 Vitest 487 passed/5 skipped(69 passed files), build 0.
- 실제 Electron GUI(960×600): 10개 화면 오버플로 0·라벨 없는 아이콘 버튼 0, 라이트/다크 스크린샷, 포커스/IME 가드 확인.
- DPI 100/125/150/175% 모의 스케일에서 잘림 0, 오프라인 검색·대시보드 정상, 백업 복구/비정상 종료 배너 확인.
- 일반 창 1440×900: 오버플로 0, 단축키 일람/명령 팔레트/컨텍스트 메뉴의 포커스·Esc 종료 확인.
- 토큰/비용 상한 29 tests, 원격 동의 차단 경로 확인. 크레딧 48개 표시, 모션 토글 재시작 유지 실GUI 확인.

### 미검증
- 실제 클라우드/AI API·OneDrive 하이드레이션·x64·멀티모니터·NVDA·물리 알림/절전/배터리·24시간 구동·Phase 7 잔여.

## [Unreleased] — 2026-11-25 (Phase 9: 성능 프로파일링, GOAL-9-1)

### 추가 (GOAL-9-1)
- 성능 보고서 `docs/PERFORMANCE_REPORT.md`: ARM64 네이티브 환경, 데이터셋/표본/방법론, SPEC-PERF-001~008 수치와 미검증 항목 기록.
- 벤치 하네스: 100k 파일명 검색 p99, 20k 섹션 본문 FTS5, 5k 청크 RAG 앱 오버헤드, 10k 추출 큐 쿼리, 시작/Preload·모듈/유휴/인덱싱/메모리/포그라운드 CPU/문서·취소 워크플로 Electron 프로브.

### 측정 결과
- 콜드 p50 1326ms / 웜 p50 1318ms, 100k 검색 p95 최대 144.3ms·p99 149.4ms, 본문 p95 53.4ms → 목표 충족.
- 유휴 600샘플 CPU 평균 0.095%, 메모리 -69.2MB / 10라운드 반복 후 힙 +4.6MB에서 평형(누수 없음).
- 인덱싱 20k 파일 중 rAF p50 16.7ms(약 60fps), 33ms 초과 0.6%.
- Preload 격리 컨텍스트 DCL 119ms, 추출 대기열 p99 13.1ms, 문서 100회+취소 50회 반복 후 힙 +3.6MB 평형, 인덱싱 취소→idle→재스캔 정상.
- 비필수 초기화 지연 검토: watcher/트레이/알림 준비성과 120ms 내 초기화 비용을 근거로 지연 미적용.

### 변경/되돌림
- 번들 lazy 분리 시도: 초기 청크 2896KB → 1971KB로 감소했으나 SearchScreen→Viewer 이벤트 유실 및 App 테스트 회귀 확인 → 모두 원복. 프로덕션 코드 변경 없음.

### 미검증
- 24시간 연속 실행, 배터리, 대용량 뷰어 메모리, x64/멀티모니터 실기, 실제 클라우드 API, 디스크 유형, 실 모델 스트리밍 취소, Preload 스크립트 개별 실행 시간.

## [Unreleased] — 2026-11-25 (Phase 8: 알림·대시보드, GOAL-8-2)

### 추가 (GOAL-8-2)
- 알림: 오답노트 복습 예정(review 1/3/7/30일) 포함, 방해 금지 시간 설정, 절전 복귀 시 스케줄러 갱신, 알림 클릭 이동 지연 로깅.
- 대시보드 사용자화: 위젯 표시/숨김, 드래그·키보드 이동, 크기 전환, 초기화, 재시작 후 유지(dashboardLayout 설정).
- 단축키 일람: 실제 전역 단축키 표시.
- 설정: 방해 금지 시간 on/off/시작/종료 UI.

### 변경
- shared settings/DB/IPC/preload/main: notificationQuietHours*, dashboardLayout 계약 추가.
- reminder scheduler: quiet hours, mistake review 알림, getQuietHours 의존성.

### 검증
- typecheck/lint/targeted Vitest (reminder, dashboard, settings) 통과, build 통과. 리마인더 3건: 재시작 과거 스킵·중복 방지, 알림 비활성, 방해 금지 억제 후 해제 시 재발화.
- 실제 Electron E2E(960x600): 알림 클릭→할 일 화면 이동 128ms(목표 3초 이하), 드래그/키보드 위젯 순서 변경, 크기 전환, 숨김/복원, 초기화 확인.
- 실제 Electron E2E: 대시보드 레이아웃 재시작 후 유지(순서/숨김/크기), 트레이·전역 단축키 재시작 후 정상.
- 실제 Electron E2E: 할 일 컨텍스트 메뉴(상세 보기/완료) 열림·Esc 닫힘 확인.
- 스크린샷: `out/gui-goal82-dashboard-960x600.png`, `out/gui-goal82-dashboard-after-restart-960x600.png`.

### 수정
- 알림 클릭의 `reminderNavigate` IPC를 preload 검증 후 Renderer까지 연결(기존 Main 발화만 되고 이동이 안 되던 문제 해결).
- 알림 클릭 지연은 클릭 시점부터 측정하도록 수정.
- 할 일 컨텍스트 메뉴(상세 보기/완료) 추가.
- 한국어 사용 안내 추가: `docs/KEYBOARD_SHORTCUTS_AND_CONTEXT_MENUS_KO.md`.

## [Unreleased] — 2026-11-25 (Phase 8: Windows 통합, GOAL-8-1)

### 추가 (GOAL-8-1)
- 시스템 트레이: 한국어 메뉴(StudyHub 열기/빠른 검색/종료), 선택적 닫기→트레이, 단일 인스턴스 복원, 종료 시 리소스 해제.
- 전역 단축키: Alt+Space 빠른 검색, 설정 가능한 가속기, 충돌/등록 실패 처리, 기본값 복원, 종료 시 해제.
- 자동 시작: 기본 OFF, 실제 OS 등록 상태 반영, 최소화 시작 지원 (Electron setLoginItemSettings).
- 백그라운드 작업: 숨김 중 인덱싱/동기화 계속, 사용자 일시정지·오프라인 존중, 중복 실행 방지, 숨김 시 진행률 브로드캐스트 생략. 유휴 CPU 0.387% (30초 평균, 최대 1.402%).
- 멀티모니터: 창 위치/크기/DPI/디스플레이 메타데이터 저장, 작업 영역 밖 복원 보정, 960x600 최소 크기.
- 설정 UI: 트레이/닫기/자동 시작/최소화 시작/백그라운드/전역 단축키 한국어 컨트롤과 실제 적용 상태 표시.

### 변경
- `shared/settings.ts`, `main/db/settings.ts`, `shared/ipc.ts`, preload에 Windows 통합 키/IPC/검증 추가.
- `main/index.ts`: 단일 인스턴스, 트레이/단축키/자동 시작 연결, 디스플레이 변경 보정, 숨김/복원 백그라운드 정책, 동기화 단일 실행 게이트.

### 검증
- typecheck/lint/targeted Vitest/build 통과; Electron E2E: Alt+Space→검색→Enter→트레이 숨김/복원, 유휴 CPU 측정, 자동 시작 토글 원복.
- 실제 멀티모니터 연결 변경은 단일 디스플레이 환경에서 UNVERIFIED (시뮬레이션 단위 테스트 포함).

## [Unreleased] — 2026-11-18 (Phase 1: 앱 셸)

### 추가 (GOAL-7-5)
- 학습 계획(`main/learning/study-planner.ts`): 마감·우선순위·가용 시간 기반 일간/주간 계획, 시험 D-7/D-3/D-1 분산, 마감 충돌·과부하·지난 마감 감지와 결정 설명.
- 문제 생성(`question-generator.ts`): RAG 근거만 사용하는 객관식/단답/서술 문제, 난이도 선택, 검증된 `[S번호]` 인용만 수용, 근거 없음/가짜 출처/주입 지시는 기각. Markdown 내보내기와 승인 후 노트 저장.
- 오답 분석(`mistake-analysis.ts`): 개념/부주의/시간관리/암기 분류, 반복 취약 개념과 관련 강의·노트 추천. 기존 1/3/7/30일 복습 주기 미변경.
- 이미지 학습(`image-learning.ts`): 비전 capability 감지, 로컬 전용·미동의 원격 차단, 인식/불확실 해석 분리, 텍스트 폴백. 실제 비전 어댑터가 없어 실처리는 UNVERIFIED.
- 다단계 워크플로(`service.ts`): 시험 대비/취약 개념 복습/주간 계획 3종, 단계별 진행 이벤트, 취소와 부분 실패 상태, 자동 저장 없음.
- UI: AI 화면에 한국어 '학습 AI' 탭(워크플로·계획/문제/오답/이미지), 근거 인용 표시, 할 일·노트 저장 전 명시 확인, 라이트/다크·960x600.
- 보강(2026-11-25): 오케스트레이터 `runTools` 추가로 학습 워크플로의 쓰기(문제 노트 저장·계획 할 일 추가·오답 복습 기록)가 기존 R1 승인/감사/되돌리기 경로를 사용. 계획은 과목·강의·노트를 분석하고 시간/우선순위/제외 조정 지원. `learning.executeTools` op로 UI 확인 작업을 Main 검증 경로에 연결.
- 검증(2026-11-25): typecheck/lint/build 통과, 대상 Vitest 120 passed(최종 보안 통합 6개 포함: 악성 문서 주입, 신뢰되지 않는 도구 결과, 승인 재생/stale, R3·예산 한도, 취소, 49도구 사후조건). Electron(격리 fixture)에서 7일 계획·오답 분석·근거 없음 0문항·이미지 폴백·**Main 승인 카드 확인 전 쓰기 0건→승인 후 +1건→되돌리기**, Tab 26회 도달·Enter 활성화 확인(`out/gui-goal75-*.png`). 한계: 실제 비전/유료 API/계정 호출 UNVERIFIED, `.docx` 내보내기·자동 태깅 제안·사용량 이력 전체 삭제 미구현.

### 추가 (GOAL-7-4)
- 프로덕션 도구(`main/agent/production.ts`): 검색/문서/뷰어/색인/과목·강의/할 일/시험(범위·준비항목 포함)/캘린더/리마인더/노트/오답/태그·북마크·즐겨찾기·엔티티 연결/Gmail 읽기·후보/클라우드 상태/설정/내비게이션 **49개**를 기존 Main 서비스에 직접 연결. 비즈니스 로직 복제 없음, 셸·SQL·임의 파일/네트워크 도구 없음. 커버리지 매트릭스의 `tag.add`, 엔티티 링크, 시험 준비항목 쓰기까지 모두 구현(미구현 항목은 R3/요약/탭만 문서화).
- 보강: `links.list/add/remove`, `tags.add/remove`, `favorites.toggle`, `exams.update`, `exams.scopes.list/add/remove`, `exams.prep.list/add/toggle/remove` 추가. 새 R1 쓰기는 대상·인자 바인딩 승인과 1회성/stale-safe 되돌리기 제공, 하드 삭제 `exams.prep.remove`만 R2. 격리 fixture 신규 테스트로 연결/태그/즐겨찾기/시험 구조 변경·되돌리기·스키마 검증 확인. 등록된 49개 도구 전부 실행 검증(누락 0건).
- 결과 계약: `{ok, arguments, data, error?, affected?, verification, undo?}`. 조회는 재조회 표시, 실패는 성공으로 보고하지 않음, 출력 20개 제한, 자격증명/절대경로 미노출.
- 승인/되돌리기(v16): 승인 카드에 DB 조회 영향 레코드와 정확한 인자 표시(생성은 `신규: 대상`), 1회성 undo 토큰, stale undo 거부, 화면 이동 후 유지(`agent.undoList`).
- UI/브리지: 에이전트 모드를 프로덕션 도구로 전환, 도구 카드에 인자·영향·검증 상태 표시, `agent:navigate`/`agent:refresh` Main→Preload→Renderer 브리지 추가. 한국어·960x600·키보드 조작 유지.
- 문서: `docs/AI_AGENT_SETUP.md` 신규, `docs/AI_AGENT_ARCHITECTURE.md` 커버리지 매트릭스 구현 상태 갱신. 의도적 미구현(R3/요약/탭) 명시.
- 버그 수정: `main/learn/notes.ts`의 `listMistakes`가 `dueOnly=false`일 때 SQL 파라미터를 과다 전달하던 오류 수정.
- 검증(2026-11-25): typecheck/대상 ESLint 통과, 대상 Vitest 94 passed, build 통과. Electron(격리 userData + 로컬 모의 SSE 모델)에서 도구 호출→승인→할 일 생성(화면 'GUI 승인 할 일' 확인)→되돌리기(DB 0건) E2E 확인. 스크린샷 `out/gui-goal74-approval-960x600.png`, `out/gui-goal74-task-created-960x600.png`, `out/gui-goal74-undo-960x600.png`. 실제 유료 API/계정 호출은 승인 부재로 UNVERIFIED.

### 추가 (GOAL-7-3)
- 데이터(v15): `agent_approvals`, `agent_audit` 테이블을 비파괴 추가. 승인 ID·세션·도구·인자 해시·만료·상태를 저장하고 감사 기록은 토큰/키/비밀을 마스킹한다.
- 레지스트리(`main/agent/registry.ts`): 격리 테스트 도구만 등록(R0 echo/sum, R1 write, R2 delete, R3 external 비활성, 재시도 테스트). 엄격한 스키마 검증, 알 수 없는 도구/인자 거부, 정규화 인자 해시. 셸/SQL/파일/네트워크/OS 도구 없음.
- 권한(`permissions.ts`): 승인은 세션·도구·인자·대상·만료에 바인딩되고 실행 직전 원자적으로 소비된다. 수정된 인자/다른 세션/재생/만료/미승인은 Main에서 거부. 모델 출력은 권한을 부여할 수 없다.
- 오케스트레이터(`orchestrator.ts`): 다단계 실행, 순차 및 안전 병렬 R0, 중복 호출/단계/시간 상한, 취소·거부·부분 실패 처리, 도구 미지원 모델 일반 채팅 폴백. 실행 성공 흉내 없음. 진행/도구/승인 이벤트와 구조화 결과 제공.
- UI(`renderer/screens/AIScreen.tsx`): 에이전트 모드 토글, 도구 카드, 승인 다이얼로그(정확한 도구·대상·위험·해시 표시), 승인/거부/실행 취소, 진행률과 결과/오류 상태. 한국어·라이트/다크·960x600.
- 테스트/검증(2026-11-24): typecheck/대상 ESLint 통과, 대상 Vitest 36 passed(스키마/바인딩/재생/만료/거부/취소/반복/한도/R3/프롬프트 인젝션/유출 방지/로컬 전용 원격 0건). `npm run build` 통과. Electron GUI(격리 userData)에서 승인 거부·실행 취소가 DB `denied`로 반영 확인.
- 보강(2026-11-24): 후속 프롬프트의 도구 결과를 `<untrusted_tool_results>` 신뢰되지 않는 데이터로 명시해 주입 방지 경계를 강화. 토큰(4000)/비용(USD 0.5) 상한을 도구 실행 전 강제하고 `AgentResult.budget`으로 보고. R1 `test.write`에 1회성 되돌리기 계약(토큰·대상·이전 값, 재생 방지)과 `agent.undo` op/UI 버튼 추가, `test.read`로 상태 복원 검증. UI에 예산 사용량 표시. Electron 960x600에서 Tab 8회로 '거부' 도달(포커스 아웃라인 2.67px), Enter로 DB denied, 에이전트 토글 Space 동작 확인(`out/gui-goal73-keyboard-960x600.png`). 대상 Vitest 49 passed, typecheck/lint/build 통과.
- 한계: 실제 기능 도구(검색/문서/학습 등) 연결은 GOAL-7-4 범위. 실제 유료 API/계정 호출은 승인 부재로 UNVERIFIED. 실제 Microsoft/Google API 및 OneDrive 하이드레이션 미검증 유지.

### 추가 (GOAL-7-2)
- 데이터(v14): `ai_embeddings`(출처/청크/해시/모델/차원/벡터/본문)와 `ai_messages.citations`를 비파괴 추가. D-05는 설정 가능 다국어 임베딩 모델(`bge-m3` 기본)로 결정하며 자동 다운로드 없다.
- 임베딩(`main/rag/`): 결정적 청크 분할, 내용 해시 증분 갱신, 오래된 벡터/다른 모델 제거로 임베딩 공간 격리, 배치(16)·취소·백오프 3회·중단 후 재개. 진행률을 AI 진행 채널로 전달.
- 검색/인용: FTS5 키워드 + 코사인 벡터 하이브리드 랭킹, 중복 제거, 권한 있는 인덱스 문서/노트만 사용, 근거 부족/키워드 폴백 명시. `[S번호]` 인용은 검색 결과에 포함된 번호만 검증해 표시하고 뷰어/노트 편집기로 이동.
- UI(`renderer/screens/AIScreen.tsx`): 문서 근거 토글, 출처 선택, 임베딩 모델/색인 상태/갱신·취소, 자연어 검색·요약, 명시적 "요약을 노트로 저장" 버튼.
- 문서(`docs/AI_RAG_SETUP.md`): D-05 결정, 색인/검색/인용/요약/프라이버시 절차.
- 테스트/검증(2026-11-24): typecheck/대상 ESLint 통과, 20개 질의 평가에서 top-3 정답 포함 20/20(100%), 중간 검색 지연 2ms(`out/rag-evaluation.txt`). 청크/벡터/증분/모델격리/취소/하이브리드/인용검증/권한 테스트 통과. `npm run build` 통과, Electron GUI에서 인용 카드→문서 뷰어 이동 확인.
- 검증 보강: 안정적인 2행 CSV 픽스처로 Electron에서 인용 클릭이 '행 2'(p2-marker) 섹션을 정확히 선택하는 것을 확인(`out/gui-goal72-location-960x600.png`). 로컬 전용 모드에서 RAG 색인/검색/요약이 원격 AI fetch 0건으로 차단되는 테스트 추가.
- 한계: 실제 LM Studio/Ollama 임베딩과 클라우드 API는 승인/모델 부재로 **UNVERIFIED**. 벡터 검색은 SQLite BLOB+코사인 기반이며 대규모 코퍼스에는 전용 인덱스 검토 필요. 실제 Microsoft/Google API 및 OneDrive 하이드레이션 미검증 유지.

### 설계 (GOAL-7-0)
- `PRODUCT_SPEC.md`/`ROADMAP.md` 개정: Phase 7를 6개 Goal(7-0~7-5)로 확장하고 기존 학습 요구사항을 7-4/7-5로 보존. SPEC-AI-017~022 추가로 AI 필수 19개/선택 3개 반영.
- `docs/AI_AGENT_ARCHITECTURE.md`: 오케스트레이터·도구 레지스트리·R0~R3 권한/승인·도구 커버리지 매트릭스·데이터 흐름·채팅 UX·Goal별 인수 테스트 설계.
- 실제 Microsoft/Google API 및 OneDrive 하이드레이션은 UNVERIFIED로 유지. 코드/의존성/실제 API 호출 없음.

### 추가 (GOAL-7-1)
- 인프라(v13, `shared/ai.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): AI provider/세션/메시지 테이블을 비파괴 추가하고 `ai:invoke`/`ai:progress` 채널과 발신자/envelope 검증을 연결했다. `aiLocalOnly` 설정은 기본 ON이며 렌더러에 노출된다.
- Provider(`main/ai/`): LM Studio/Ollama/OpenAI 호환/OpenAI/Gemini/Claude/OpenRouter/Groq 8종 공통 어댑터(스트리밍·모델 목록·usage). API 기반 모델 발견과 수동 ID를 병합하고 capability 미확인은 `unknown`으로 표시. SSE/JSONL 스트림 크기·라인 제한, 401/429/5xx 오류 분류.
- 채팅(`main/ai/manager.ts`, `renderer/screens/AIScreen.tsx`): 토큰 스트리밍, 취소(사전/진행 중), 지수 백오프 최대 3회, 세션 생성/이름변경/삭제, 시스템 프롬프트, 모델 선택, 메시지/usage/latency 영속, 한국어 채팅·설정 UI와 안전한 Markdown 렌더링, 한글 IME 조합 Enter 가드.
- 보안: API 키는 기존 safeStorage에만 암호화 저장, Renderer·DB·로그에 평문 미노출. endpoint를 localhost/LAN/remote로 분류하고 원격 HTTPS만 허용. 로컬 전용 모드가 원격 호출을 차단하고, 원격 전송은 메시지별 명시 동의 필요. 문서 자동 업로드 없음.
- 문서(`docs/AI_PROVIDER_SETUP.md`): LM Studio/Ollama 설정, 클라우드 provider 키/URL, capability/사용량 정책, 로컬 전용/원격 동의 절차.
- 테스트/검증(2026-11-24): typecheck/대상 ESLint 통과, 대상 Vitest 18 passed(제공자/키암호화/스트리밍/취소/재시도/로컬차단/capability/정책/UI/오프라인). `npm run build` 통과. 실제 Electron GUI(격리 userData, 960x600)에서 provider 없는 오프라인 상태와 로컬 전용 토글 확인.
- 후속 보완: AI 화면에 세션 이름 변경·시스템 프롬프트 편집(`sessions.setSystemPrompt`)과 채팅/임베딩/추론 태스크별 모델 선택 UI를 추가. LAN endpoint는 기본 OFF(`aiAllowLan`)로 차단하고 메시지별 전송 동의까지 요구하며, 관련 mock 테스트와 GUI 확인을 보강.
- 한계: 실제 로컬 서버/클라우드 API 호출은 허가·자격증명 부재로 **UNVERIFIED**. RAG/인용/도구 호출은 GOAL-7-2~7-3 범위. 실제 Microsoft/Google API 및 OneDrive 하이드레이션도 미검증 유지.

### 추가 (GOAL-6-3)
- 인증/설정(`main/sync/google/auth.ts`, `http.ts`, `shared/settings.ts`): 사용자 소유 Google Cloud OAuth 클라이언트 ID 설정, PKCE S256+state+127.0.0.1 루프백, `access_type=offline`, 최소 읽기 scope, 401 갱신·429 백오프·호스트 허용목록, 연결 해제 시 토큰 폐기 시도. 토큰/비밀은 로그·DB·Renderer에 노출되지 않는다.
- Drive(`main/sync/google/drive.ts`): changes 커서/페이지네이션, 폴더 탐색, Main이 승인 목록(`sync_google_folders`)과 Graph 조상 폴더를 대조해 미승인 다운로드 거부, 파일당 50MB·취소·백오프·임시 파일/atomic rename, 구글 네이티브 문서 PDF/CSV export, 기존 색인/FTS 연결.
- Gmail(`gmail.ts`): 라벨/q 필터, 메타데이터 목록, 선택한 메시지만 온디맨드 본문 조회, script/style/img 제거 평문 렌더링, "할 일/일정 후보" 검토용 표시(자동 생성 0건). 발송/삭제/메일함 수정 없음.
- Calendar(`calendar.ts`): 복수 캘린더 선택(`sync_google_calendars`), syncToken 증분/ 페이지네이션, 종일·RRULE·시간대 보존, 외부 ID 기반 중복 제거와 기존 충돌 해결, `calendar.events` 별도 동의 후 명시적 원격 생성만 허용.
- UI(`renderer/components/sync/GooglePanels.tsx`, `ProvidersPanel.tsx`): Google 클라이언트 ID 설정, 실제/Mock 구분, 권한·상태·진행률·오류·재인증·해제, Drive 폴더 승인/다운로드/사용량, Gmail 필터·본문·후보, 캘린더 선택·명시적 추가 제공. 한국어·라이트/다크·960x600·키보드 접근 가능.
- 문서(`docs/OAUTH_SETUP.md`): Google Cloud 프로젝트/API 활성화, 데스크톱 OAuth 클라이언트, `http://127.0.0.1` 리다이렉트, 읽기 scope 및 별도 쓰기 동의, 연결/해제 절차 상세화.
- 테스트/검증(2026-11-24): typecheck/대상 ESLint 통과, 대상 Vitest **17파일 71 passed**(OAuth/갱신/scope 거부, 401/429, Drive 커서·승인 조상·export, Gmail 안전성·후보, Calendar 중복/종일/반복, v11→v12 보존, Google 전체 라이프사이클, UI). `npm run build` 통과. 실제 Electron GUI(격리 userData, 960x600·라이트/다크)에서 provider 표시, 미설정 시 연결 비활성, 클라이언트 ID 저장 후 Google 3종 활성화, 실제 로그인 미시도 확인.
- 후속 수정: Google Drive 다운로드 취소/재시도 검증을 추가했다(mocked 429→503→200 백오프 복구, AbortSignal이 재시도 대기 중 취소되어 파일/임시 파일을 남기지 않음).
- 후속 수정: `main/sync/google/calendar-bridge.ts`가 가져온 Google Calendar 이벤트를 기존 `calendar_events`에 중복 없이 반영해 `CalendarScreen`에서 바로 보이게 했다(안정 source_id, 로컬 편집 충돌 보존, RRULE 보존). 동기화 엔진은 갱신 시 `_bridge` 스냅샷을 유지한다. `main/index.ts`는 실제 provider에만 시스템 브라우저(`shell.openExternal`)를 여는 `oauth.openExternal`을 전달하며 mock 흐름은 오프라인 유지. 브리지/캘린더 화면 가시성 테스트 추가.
- 한계: 실제 Google 프로젝트 등록/로그인/API 호출/다운로드는 사용자 승인과 유효 클라이언트 ID가 없어 **수행하지 않았다 — 실제 API 동작 UNVERIFIED**. Microsoft 연동은 유지, Windows Files On-Demand 하이드레이션은 미검증 유지. x64 실기 미검증.

### 추가 (GOAL-6-2)
- 인증(`main/sync/microsoft/auth.ts`, `graph.ts`): Entra v2 Authorization Code + PKCE S256 + state + 127.0.0.1 루프백. `common` 테넌트로 개인/조직 계정을 지원하고, 사용자 소유 Client ID만 설정에서 입력(비밀값 없음). Graph 클라이언트는 401 토큰 갱신, 429/5xx 지수 백오프 최대 5회, nextLink/다운로드 URL 호스트 허용목록을 적용한다.
- 어댑터(`main/sync/microsoft/todo.ts`, `onedrive.ts`): To Do는 Tasks.Read로 목록/task delta를 안정 ID로 가져오고, Tasks.ReadWrite 별도 동의 후에만 "To Do에 추가" 명시적 POST를 수행한다(자동 쓰기/원격 삭제 없음). OneDrive는 Files.Read로 delta/폴더 탐색/파일 메타데이터를 읽고, 승인된 폴더의 파일만 최대 50MB까지 앱 전용 폴더에 다운로드한 뒤 기존 색인/추출/FTS에 연결한다. 파일명 정리·identity/크기 검증·취소를 지원한다.
- 데이터/설정(v11, `shared/settings.ts`): `sync_accounts.write_consented/is_mock`, `sync_onedrive_folders`를 비파괴 추가. `microsoftClientId`/`microsoftTenantId`를 renderer 설정에 추가하고 검증한다.
- UI(`renderer/components/sync/ProvidersPanel.tsx`): Microsoft는 "실제 Microsoft Graph"로, Google 3종은 "모의 공급자"로 명확히 구분. Entra Client ID/tenant 입력, 연결/재인증/동기화/충돌/해제, OneDrive 폴더 탐색·승인·다운로드, To Do 쓰기 동의·명시적 추가를 제공한다. 미설정 시 Microsoft 연결 버튼은 비활성이다.
- 문서(`docs/OAUTH_SETUP.md`): Entra 앱 등록, `common`/테넌트 선택, `http://127.0.0.1/callback` 리다이렉트, 공개 클라이언트, 최소 권한(Tasks.Read/Files.Read + 별도 Tasks.ReadWrite), 연결·해제 절차를 한국어로 상세화.
- 테스트/검증(2026-11-24): typecheck/대상 ESLint 통과, 대상 Vitest **12파일 51 passed**(OAuth URL/PKCE/토큰 교환·갱신, 401/429/nextLink/호스트 검증, To Do delta·중복 제거·명시적 POST, OneDrive delta·다운로드·용량/경로/취소, v10/v11 마이그레이션, Microsoft 전체 라이프사이클, UI). `npm run build` 통과. 실제 Electron GUI(격리 userData, 960x600·라이트/다크): 미설정 시 실제 연결 비활성, Client ID 저장 후 활성화(실제 로그인 미시도), Google 모의 연결/동기화, 자격증명 암호화, 로그/DB 무평문 확인.
- 후속 수정: OneDrive `fetchPage`가 저장한 `@odata.nextLink`/`@odata.deltaLink` 전체를 `$token=<encoded URL>`으로 다시 감싸 증분 복구가 깨지던 결함을 수정했다. 링크를 그대로 재사용하고 호스트/길이를 검증하며, `nextLink` 페이지를 먼저 따라간 뒤 마지막 `deltaLink`를 커서로 저장한다. 다중 페이지 delta·커서 복구 테스트를 추가하고, OneDrive UI에 앱 전용 저장 사용량(파일 수·MB)을 표시했다(`microsoft.storage.usage`).
- 보안/신뢰성 보강: Main이 `sync_onedrive_folders`의 승인 목록을 다운로드 어댑터에 전달하고, 어댑터가 Graph로 파일의 부모·조상 폴더(최대 20단계)를 대조해 승인되지 않은 폴더는 거부한다(UI 선택만 신뢰하지 않음, 명시 승인된 `root`만 예외). 다운로드는 429/5xx/네트워크 오류에 지수 백오프 최대 5회 재시도하고 취소 신호를 존중하며, 임시 파일에 쓴 뒤 atomic rename해 중단/실패 시 부분 파일을 남기지 않는다. 미승인/재시도 성공/5회 실패/취소 테스트를 추가했다.
- 한계: 실제 Entra 앱 등록/로그인/Graph API 호출/OneDrive 다운로드는 사용자 승인과 유효 Client ID가 없어 **수행하지 않았다 — 실제 API 동작 UNVERIFIED**. Windows Files On-Demand 하이드레이션은 변경하지 않았고 미검증. x64 실기 미검증, Google 실제 provider는 GOAL-6-3 범위.

### 추가 (GOAL-6-1)
- 문서(`docs/OAUTH_SETUP.md`): D-08(클라이언트 등록은 사용자 계정 소유) 절차를 문서화했다. 실제 Entra/Google 앱 등록, 로그인, API 호출은 하지 않으며 client secret을 코드에 포함하지 않는다.
- 스키마 v10(`main/db/migrations.ts`): 기존 데이터를 보존하며 `sync_accounts`/`sync_imports`/`sync_conflicts`를 비파괴 추가. 토큰/자격증명 컬럼은 존재하지 않는다.
- 프레임워크(`main/sync/`, `shared/sync.ts`): 공통 ProviderAdapter(읽기·가져오기만, 쓰기/다운로드 없음)와 5종 mock provider, `sync:invoke` 단일 채널(발신자·envelope·op 검증), 계정/커서/가져온 항목/충돌 저장소를 구현했다.
- OAuth(`main/sync/oauth.ts`): Authorization Code + PKCE S256(RFC 7636 Appendix B 벡터 검증), 32바이트 state, 1회성 콜백·provider 일치·수명·replay/취소/오류 거부, 127.0.0.1 루프백 전용 콜백 서버. mock 흐름에서는 시스템 브라우저를 열지 않는다.
- 보안(`main/sync/token-store.ts`, `main/credentials.ts`): 기존 safeStorage 자격증명 저장소에만 암호화 저장, 암호화 불가 시 fail-closed, 계정별 격리, 해제 시 즉시 삭제. 토큰/인증 코드/검증자는 IPC 응답·로그·DB에 노출되지 않는다.
- 동기화(`main/sync/engine.ts`): 외부 ID 기준 멱등 가져오기·중복 제거, 커서를 같은 트랜잭션에서 갱신, 로컬 편집 충돌 보존 및 3가지 해결(로컬/서비스/둘 다), 지수 백오프 최대 5회와 취소 신호. 원격 쓰기는 없다.
- UI(`renderer/components/sync/ProvidersPanel.tsx`, `renderer/screens/SettingsScreen.tsx`): 한국어 provider 상태/권한/진행률/마지막 동기화/오류 표시, 모의 콜백 완료·재인증·충돌 해결·연결 해제(로컬 유지/삭제 선택)를 제공하며 "실제 서비스 연결 없음"을 명시했다.
- 테스트/검증(2026-11-24, Windows 11 ARM64): typecheck/대상 ESLint 통과, 대상 Vitest **9파일 37 passed** — PKCE 벡터·콜백 거부·replay·만료·취소, 토큰 암호화/평문 미저장/fail-closed/계정 격리, 멱등·커서 복구·충돌·backoff 5회·취소, 계정 격리, v9→v10 보존, mock 전체 라이프사이클, UI 패널. `npm run build` 통과. 실제 Electron GUI(격리 userData, 960x600·라이트/다크)에서 연결→동기화 7건→해제 확인. 스크린샷 `out/gui-goal61-sync-connected-960x600.png`, `out/gui-goal61-sync-dark-960x600.png`.
- 한계: 실제 OAuth 앱 등록/로그인/API 호출/클라우드 다운로드 없음. 실제 OneDrive 하이드레이션은 GOAL-5-3에서 승인 부재로 미검증. x64 실기 미검증. GOAL-6-2 provider 구현은 범위 외.

### 추가 (GOAL-5-4)
- 데이터(`main/dashboard/service.ts`, `shared/dashboard.ts`, `shared/calendar.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): 읽기 전용 `dashboard:get` 집계를 추가했다. 발신자 프레임 검증과 preload 응답 계약 검증을 유지하며, 파일 내용을 읽지 않으므로 OneDrive 하이드레이션을 유발하지 않는다. 반복 확장·D-day·로컬 시간대 경계 계산을 캘린더와 공용 모듈로 통일했다.
- 위젯(`renderer/screens/DashboardScreen.tsx`): 오늘의 할 일(실제 우선순위/상태/과목/마감, 완료 토글, 예정·기한 초과 요약), 다가오는 시험(D-day·준비 진행률·지난 시험 수), 오늘·이번 주 일정(로컬 이벤트+과제 마감+시험 중복 제거), 과목별 진도(활성 과목의 실제 자식 행 개수; 보관·삭제 제외), 최근 노트/문서(최신순·기존 뷰어/에디터 연동)를 표시한다. 로딩/빈/오류 상태와 새로고침, 포커스·이벤트 기반 갱신을 제공한다.
- 이동/연동(`renderer/components/learn/TasksPanel.tsx`, `ExamsPanel.tsx`, `renderer/screens/CalendarScreen.tsx`, `NotesScreen.tsx`): 대시보드 항목 클릭 시 과제/시험 상세 다이얼로드, 캘린더 해당 날짜·일정, 노트 편집기, 승인된 문서 뷰어로 이동한다. 새 노트/할 일/일정과 검색 빠른 실행이 동작하며, 변경 후 `studyhub:dashboard-refresh`로 카운트가 즉시 갱신된다.
- 테스트/검증(2026-11-24, Windows 11 ARM64): `npm run typecheck`, 대상 ESLint 통과. 대상 Vitest **10파일 73 passed** — 빈 데이터, 오늘/예정/기한 초과/완료/반복 분류, D-day·준비 진행률·지난 시험, 통합 일정 중복 제거, 보관/삭제 제외 진도, 최근 항목 제한, 대시보드 UI 표시·완료·갱신·빈 상태. `npm run build` 통과. 웜 로딩 **4.14~4.41ms**(100 과목/1,000 과제/5,000 노트 픽스처, 목표 <50ms). 실제 Electron GUI(격리 userData, 960x600·일반·라이트/다크)에서 실데이터 표시, 완료 후 카운트 갱신, 시험/캘린더/노트/문서 이동 확인. 스크린샷 `out/gui-goal54-dashboard-960x600.png`, `out/gui-goal54-dashboard-normal.png`, `out/gui-goal54-dashboard-dark-960x600.png`.
- 한계: x64 실기 미검증. 실제 OneDrive 온라인 전용 파일 다운로드는 GOAL-5-3에서 승인 부재로 미검증이며 이번 변경으로 검증된 것으로 보고하지 않는다. 위젯 사용자화/AI 요약은 범위 외.

### 수정 (OneDrive 하이드레이션, GOAL-5-3 선행)
- **원인**: `main/search/file-actions.ts`의 자리표 판별이 PowerShell `Attributes.ToString()` 문자열에 이름(`offline`, `recallondataaccess`)이 포함됐는지만 확인했다. 실제 OneDrive 자리표에서는 .NET 열거형에 `RECALL_ON_DATA_ACCESS`가 없어 `ToString()`이 `4199968` 같은 숫자를 반환하므로 **온라인 전용 파일을 로컬 파일로 오판**했다. 반대로 단순 `reparsepoint`를 자리표로 취급해 하이드레이션 성공 후에도 실패로 처리했다. 설정 ON이 기존 `unavailable` 항목을 재투입하지 않고, UI가 약속한 재시도·동시 2개도 구현되지 않았다.
- 판별 교체(`main/onedrive/attributes.ts`): Win32 비트마스크(`RECALL_ON_DATA_ACCESS`/`RECALL_ON_OPEN`/`OFFLINE+REPARSE_POINT`)로 판별하고 숫자·이름 출력을 모두 파싱한다. 조회 자체는 파일 내용을 읽지 않아 다운로드를 유발하지 않는다. 실제 사용자 OneDrive 파일에서 `{"state":"online-only","attributes":4199968}`로 정상 판별을 확인.
- 하이드레이션(`main/onedrive/hydration.ts`): 명시적 동의 시에만 파일을 끝까지 읽어 OneDrive Files On-Demand 하이드레이션을 트리거한다(공식 동작). 파일당 50MB 상한, 총 3회 시도, 60초 타임아웃, 취소 신호, 상태 재검증을 적용하고 오프라인/로그아웃/일시정지/용량 초과를 구분한 한국어 오류를 반환한다. 동의 전/확인 불가 상태에서는 읽지 않는다.
- 추출/색인 연동(`main/document-extraction-worker.ts`, `main/documents/manager.ts`, `main/documents/store.ts`): 하이드레이션 후 최신 mtime 기준으로 identity를 재검증해 정상 추출되면 `document_sections`/FTS가 갱신된다. 하이드레이션 실패는 최대 3회 재시도하며, 설정을 켜는 순간 `resetUnavailableExtractions()`으로 이전 실패 건을 즉시 재투입한다. 추출 타임아웃은 동의 시 90초로 연장.
- 설정/UI(`main/index.ts`, `shared/ipc.ts`, `preload/index.ts`, `renderer/screens/SettingsScreen.tsx`, `main/db/settings.ts`): `document:retry-hydration` IPC와 다시 시도/취소 버튼 추가, 안내 문구를 실제 동시 1개·재시도 3회로 정정. `notificationsEnabled`가 `readAllSettings()`에서 누락되어 항상 기본값(true)으로 읽히던 결함도 함께 수정.
- 검증: 신규 격리 테스트 `main/onedrive/attributes.test.ts`, `main/onedrive/hydration.test.ts`, `main/documents/manager.test.ts`(재투입·재시도) 통과. **한계**: 실제 온라인 전용 파일에 대한 사용자의 명시적 승인이 없어 `ON → 다운로드 → 추출 → 검색 가능` 전체 흐름은 실행하지 않았다. 실제 하이드레이션 성공은 **미검증**이며 위 수정이 실기에서 동작한다고 주장하지 않는다.

### 추가 (GOAL-5-3)
- 화면(`renderer/screens/NotesScreen.tsx`): 노트/오답노트/연결·진도 3탭. 노트는 목록·검색·새 노트·폴더/과목/태그/북마크·편집/미리보기/분할 보기·700ms 디바운스 자동 저장·MD 가져오기/내보내기를 제공한다. 오답은 원인 태그(개념/실수/시간/암기), 내 답/정답·풀이, 이미지 첨부(최대 5MB), 복습 완료/다시 틀림, 1/3/7/30일 다음 복습일을 표시한다. 연결 탭은 노트·오답·할 일·시험·과목·인덱스 문서 양방향 연결과 실제 데이터 기반 과목 진도를 보여준다.
- 안전한 마크다운(`renderer/lib/markdown.tsx`): `dangerouslySetInnerHTML` 없이 React 노드로만 렌더링해 원시 HTML/스크립트를 실행하지 않고, `javascript:` 링크를 차단한다.
- 데이터/계약(`main/db/migrations.ts`, `main/learn/notes.ts`, `shared/learn.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): 스키마 v9에서 기존 v1 테이블을 재사용하며 `note_folders`, `notes.folder_id/bookmarked`, `mistakes.due_at/last_reviewed_at/completed`, `mistake_images` BLOB을 비파괴 추가. `links`는 문서 연결을 위해 CHECK만 확장하고 기존 링크를 보존한다. 학습 단일 IPC에 노트/오답/연결/진도 op을 추가하고 sender·입력 envelope 검증을 유지했다.
- 테스트/검증(2026-11-24, Windows 11 ARM64): `npm run typecheck`, 대상 ESLint 통과. 대상 Vitest **16파일 93 passed** — 노트 v8→v9 마이그레이션/레거시 보존, CRUD·자동 저장·재시작 영속, 검색, 가져오기/내보내기, 복습일 정확성, 이미지 검증, 연결 왕복, 진도 계산, IPC 화이트리스트, OneDrive 판별/하이드레이션/재시도, 기존 학습·DB·App·캘린더 회귀. `npm run build` 통과. 5,000노트 검색 실측 **0.90ms**(목표 <300ms). 실제 Electron GUI(격리 userData, 960x600)에서 노트 생성→편집→자동 저장→정상 종료/재시작 후 내용 유지, 오답 탭, 캘린더 라우트 정상 표시 확인. 스크린샷 `out/gui-goal53-note-created-960x600.png`, `out/gui-goal53-calendar-960x600.png`.
- 한계: 실제 OneDrive 온라인 전용 파일 다운로드는 사용자 승인 부재로 미검증. x64 실기 미검증. 노트 템플릿(선택 향상)과 AI 오답 분석(Phase 7), 대시보드 연결(GOAL-5-4)은 범위 외.

### 추가 (GOAL-5-2)
- 캘린더 화면(`renderer/screens/CalendarScreen.tsx`, `renderer/components/ColorPicker.tsx`, `renderer/components/ui/popover.tsx`, `renderer/components/ui/textarea.tsx`): 월/주/일 보기, 오늘/이전·다음/날짜 이동, 로컬 일정+과제 마감(반복 규칙 가시 범위 확장)+시험 일시를 중복 레코드 없이 통합 표시. 겹치는 시간 일정은 열 배치로 표시하고, 클릭 시 로컬 일정 상세/편집, 과제·시험 상세(기존 learn CRUD로 날짜·알림 편집, 해당 화면 이동)를 연다. 로컬 일정 CRUD(제목/시작·종료/종일/설명/장소/색상/리마인더), 월 뷰 드래그 이동, 주·일 뷰 시간 일정 하단 핸들 리사이즈를 지원한다. 빈 상태/오류 상태와 키보드 포커스 가능한 컨트롤을 포함한다.
- 리마인더(`main/calendar/reminder.ts`, `main/calendar/reminder-scheduler.ts`, `main/index.ts`): 과제/시험/로컬 일정의 `remind_minutes` 기반 로컬 리마인더를 순수 계산과 Electron 스케줄러로 분리. Windows/Electron `Notification` 지원 시 표시하고, 알림 클릭 시 `reminderNavigate`로 관련 화면 이동을 요청한다. 편집·완료·삭제·복원·정리 후 재계산, 설정 `notificationsEnabled` 비활성화 시 발화 억제, 앱 시작 이전 시각 리마인더는 재시작 중복 방지를 위해 건너뛴다. 앱 종료 중 알림 전달은 검증하지 않았으므로 보장하지 않는다.
- 데이터/계약(`main/db/migrations.ts`, `shared/learn.ts`, `shared/ipc.ts`, `shared/settings.ts`, `preload/index.ts`, `main/learn/service.ts`): 기존 v1 `calendar_events`를 재사용하고 스키마 v8에서 `calendar_events.description/location/color/remind_minutes`, `tasks.remind_minutes`, `exams.remind_minutes`를 비파괴적으로 추가(v7→v8). `learn:invoke`에 `events.listRange/create/update/delete/restore`를 추가하고 입력 envelope/발신자 프레임 검증을 유지했다. 과제/시험 생성·수정에서 리마인더 분을 검증(0~1440)한다.
- 설정/UI 연결(`renderer/App.tsx`, `renderer/screens/SettingsScreen.tsx`, `renderer/components/learn/TasksPanel.tsx`, `renderer/components/learn/ExamsPanel.tsx`): 캘린더 라우트를 실제 화면에 연결하고, 설정에 데스크톱 알림 토글(`notificationsEnabled`, 기본값 켜짐)을 추가했다. 과제/시험 패널에 리마인더 선택을 추가해 캘린더/리마인더와 기존 학습 CRUD가 동일 데이터를 사용한다.
- 테스트/검증(2026-11-24, Windows 11 ARM64): `npm run typecheck` 통과, 대상 ESLint 통과. 대상 Vitest 6파일 41 passed — `main/learn/calendar.test.ts`(v7→v8 마이그레이션/기존 calendar_events 재사용, 이벤트 CRUD/범위/검증/소프트 삭제/복원, 날짜 경계, 드래그·리사이즈 영속, 완료·삭제·편집 시 리마인더 취소, 반복 규칙 보존, IPC op/envelope 화이트리스트), `main/calendar/reminder-scheduler.test.ts`(Electron 모킹: 재시작 이전 리마인더 건너뜀, 알림 비활성화 시 미발화), 기존 `main/learn/service.test.ts`, `main/db/database.test.ts`, `main/db/migrations-v3.test.ts`, `renderer/App.test.tsx`. `npm run build` 통과.
- 한계: 이 환경에서 실제 Electron GUI 기동 실패(`node_modules/electron/dist/electron.exe` 직접 spawn 시 `Error: spawn UNKNOWN`, errno `-4094`; Playwright Electron launch도 `Process failed to launch!`)로 960x600 실기, 월/주/일 실제 인터랙션, 드래그·리사이즈, 라이트/다크, 키보드 접근성, Windows 알림 클릭/권한/비활성 상태 런타임 동작은 확인하지 못했다. 앱 종료 중 알림 전달은 미검증. 대시보드 일정 위젯 연결, 외부 캘린더 동기화는 범위 외.

### 추가 (GOAL-5-1)
- 학습 관리 화면(`renderer/screens/LearnScreen.tsx`, `renderer/components/learn/`): 과목/강의·과제/할 일·시험 3탭과 휴지통 다이얼로그. 사이드바의 과제/시험 라우트를 학습 화면의 해당 탭으로 연결하고, 라우트 변경 시 시작 탭을 지정한다. 모든 동작은 실제 IPC 호출이며 가짜 컨트롤이 없다.
- 과목/강의: 학기·과목 CRUD, 과목 색상/아이콘/아카이브(숨김→복원), 주차별 강의 그룹화, 인덱스 파일 검색→과목/강의 연결·해제. 인덱스 id를 현재 승인 루트에서 다시 해석하고 path containment를 재검증한 파일만 연결하며 원본은 변경하지 않는다.
- 과제: 제목/과목/우선순위/마감(시간 포함)/상태/반복 CRUD, 서브태스크 추가·토글·삭제와 진행률 표시, 리스트/칸반(할 일·진행 중·완료) 전환, 오늘/예정/기한 초과 스마트 뷰, 과목·우선순위·정렬 필터, 완료/수정 영속화.
- 시험: 과목/일시/장소/배점 CRUD, 강의 연결 또는 텍스트 범위, 준비 체크리스트, D-day 배지, 범위·체크리스트를 함께 관리하는 상세 다이얼로그.
- 스키마 v7(`main/db/migrations.ts`): `tasks.status`(todo/doing/done) + `exam_scopes.lecture_id` + `exam_prep_items`(항목/완료/순서). 기존 v1 테이블을 재사용하며 v6→v7 업그레이드에서 레거시 할 일을 보존한다.
- 데이터 서비스(`main/learn/service.ts`): 모든 입력 검증, 다단계 변경 트랜잭션, FK, 소프트 삭제/복원/30일 보존 정리. 부모-자식 소유권 검증(다른 과목 강의 연결, 삭제된 부모의 자식 조작 거부), 학기/과목 복원 시 함께 삭제된 자식 복원, 조회 상한 적용.
- IPC(`shared/learn.ts`, `shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): 단일 채널 `learn:invoke` + op 화이트리스트, 발신자 프레임 검증, 입력 envelope(`payload.input`) 검증. 렌더러는 타입화된 표면만 사용한다. GUI 프로브에서 발견한 preload create 요청의 envelope 불일치와 할 일 상세 다이얼로그 미오픈을 수정하고, 입력 op의 envelope를 공유 계약에서 강제해 회귀를 방지했다.
- 테스트/검증(2026-11-23, Windows 11 ARM64 네이티브): `npm run typecheck` / 대상 `eslint` 통과. 격리 DB 테스트(`main/learn/service.test.ts`) 11건 통과 — v6→v7 마이그레이션과 레거시 보존·integrity, 학기/과목/강의 CRUD·보관·연쇄 복원, 과제/서브태스크/완료/스마트 뷰, 시험 범위·체크리스트·소유권, 인덱스 파일 containment, IPC op/envelope 화이트리스트, 30일 정리, 재시작 영속성. 기존 DB 테스트 12건과 App 테스트 포함 대상 4파일 30 passed. `npm run build` 후 실제 Electron GUI 프로브 15/15 PASS — 과목/강의 생성, 과제 생성·서브태스크·완료 토글·칸반, 시험 생성·범위·체크리스트, 휴지통, 라이트 테마 전환, 960x600 클리핑 0건, 키보드 포커스 이동. 스크린샷 `out/learn-01-courses-960x600.png`, `out/learn-03-kanban-960x600.png`, `out/learn-06-exams-light-960x600.png`.
- 측정(1,000 과제 / 300 시험 한정 픽스처, 실제 `performance.now()`): 과제 목록 2.14ms, 시험 목록 0.57ms, 완료 토글 0.19ms, 과제 생성 0.29ms, 기한 초과 뷰 0.17ms — 목록 60fps·토글 <50ms 인수 기준 충족.
- 한계: x64 실기 미검증. 캘린더 위젯/드래그, 리마인더, 노트·오답노트, 대시보드 연동은 범위 외(이후 Goal). 실제 클라우드 자리표 하이드레이션 미검증.

### 추가 (GOAL-4-3)
- 스키마 v6(`main/db/migrations.ts`, `main/db/migrations-v6.test.ts`): `document_sections.source`('native'/'ocr'), `document_ocr`(state/size/mtime_ms/sha256/engine/version), `file_tags`(file_id, tag, tag_key), `file_bookmarks`(file_id, ordinal, label, created_at) — 모두 `indexed_files` `ON DELETE CASCADE`. v5→v6, v1→v6 업그레이드 이력 테스트
- 선택적 로컬 OCR: tesseract.js **6.0.1**(WASM) + `@napi-rs/canvas` **1.2.0**(win32-arm64 prebuilt). 언어 데이터는 `vendor/tessdata`(kor=tessdata_best, eng=tessdata_fast, Apache-2.0)로 벤더링하고 langPath 로컬·cacheMethod 'none'이라 네트워크 없이 동작. 기본 OFF(`ocrAutoEnabled=false`); 자동 큐는 설정 ON + 본문 추출 `state='scanned'` + `.pdf`인 경우만 투입하고 이미지 자동 투입은 금지, 명시적 실행(`document:ocr-run`)은 PDF/이미지 모두 허용
- OCR 큐(`main/documents/ocr-manager.ts`, `ocr-store.ts`, `main/document-ocr-worker.ts`): 동시 1개, 파일당 10분·페이지당 30초 상한, 취소 2초猶予 후 강제 종료, 페이지 단위 partial 저장이라 재시작/취소 후 재개(기존 ordinal 건너뛰기 — 네이티브 텍스트 덮어쓰기 불가). 제한: 파일 64MB, PDF 200페이지, 이미지 32MB/16MP, 페이지 렌더 12MP. 워커는 승인 루트 containment + realpath + size/mtime/sha256 identity를 읽기 전후로 재검증. Electron 유틸리티 프로세스에서 pdfjs legacy 빌드가 `process.versions.electron` 때문에 Node로 오판되어 `document.createElement` 크래시나던 문제 수정(versions.electron 제거)
- 검색/FTS 동기화(`main/documents/store.ts`): 본문 검색은 source별 identity 매칭 — OCR 섹션은 `document_ocr`이 현재 파일 size/mtime와 일치할 때만 반환. 태그 필터는 `EXISTS (SELECT 1 FROM file_tags ...)`. 추출 결과 저장 성공 시 `onOutcome` 콜백으로 `scanned` 판정 파일을 자동 정책에 즉시 투입하고, `ocrAutoEnabled` 변경 시에도 즉시 재투입
- 문서 완성도 UI: 문서 화면 태그 칩 추가/제거, 검색 화면 본문 검색 태그 필터, Ctrl+B 북마크 토글(문서 화면 포커스 시 전역 단축키 건너뜀), 최근 문서 추가/제거/전체 비우기, 설정 화면에 OCR 자동 실행 토글 + 인덱싱/추출/OCR 진행 상태와 최근 오류 목록
- IPC(`shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): ocr-run/cancel/status, tags-list/tags-all/tag-add/tag-remove, bookmarks-list/add/remove, recent-remove/clear 추가 — 모든 핸들러 발신자 프레임 검증 + 페이로드 스키마 검증(fileId, 태그 1~30자·제어문자 불가, ordinal 1~1,000,000, 라벨 ≤100자, readRange ≤1MiB). preload는 타입된 IPC 표면만 노출
- 테스트/검증(2026-11-22, Windows 11 ARM64 네이티브): `npm run typecheck` / `npm run lint` / `npm test`(**256 passed, 2 skipped**) / `npm run build` / `npm run smoke`(**138 PASS, 0 FAIL — 스모크 테스트 통과**) / `npm audit`(0 vulnerabilities). 스캔 PDF 한글 '고유값'·영문 'eigenvalue' 본문 검색 HIT, 혼합 PDF 네이티브 텍스트 정확히 1건(OCR 중복/덮어쓰기 없음), 이미지 PNG OCR 본문 검색, 손상 PNG OCR 실패 + 오류 목록, OCR 기본 OFF 관련 작업 0건, 자동 ON에서 새 스캔 PDF 자동 OCR 완료·이미지 자동 투입 금지(작업 수 불변 5→5), 자동 OFF에서 새 스캔 PDF 작업 없음(5→5), GUI에서 OCR 실행 버튼·태그 입력·Ctrl+B 북마크, 검색 화면 태그 필터 적용 후에도 OCR 결과 유지 → 더블클릭으로 뷰어 p.1 이동, 재시작 후 OCR/태그/북마크/검색/설정 유지, 루트 삭제 시 OCR·태그·북마크·섹션 cascade 정리. 스크린샷 `out/smoke-screenshot-ocr-*.png`. POC 실측: 워커 init 173-220ms, 1240x1754 PNG OCR 375-432ms(rss 약 180MB, confidence 92-93), pdfjs 페이지 렌더 61ms, '고유값과 고유벡터' 정확히 인식
- 한계: x64 미검증(ARM64 실기만 확인), Windows Code Integrity(WDAC) 정책이 서명 없는 네이티브 모듈(`@napi-rs/canvas` skia, rolldown binding) 로드를 간헐적으로 차단한 이력 있음(CodeIntegrity 이벤트 3033/3077) — 현재는 Node ARM64 프로세스에서 5/5 정상 로드 확인. 실제 클라우드 자리표 하이드레이션 미검증

### 추가 (GOAL-4-2)
- 문서 뷰어 인증/접근(`main/documents/viewer.ts`, `main/index.ts`, `shared/ipc.ts`, `preload/index.ts`): fileId 기반 인증 레지스트리 + 참조 카운팅(분할 보기에서 같은 파일 공유). 승인된 인덱싱 루트만 허용하고, `openPath`는 절대 경로 여부를 먼저 검사한 뒤 루트 밖은 realpath/UNC 조회 전에 거부, realpath containment을 재검사하며 인덱스에 있는 파일만 연다. 매 `readRange`/`getSections`마다 경로·size·mtime(floor ms)·dev/ino identity를 재검증해 바꿔치기를 차단하고, 검색 결과 열기는 기대 `{name,size,mtimeMs}`와 비교해 stale fileId를 거부. 읽기 범위 1MiB 상한(뷰어 전송은 256KiB), 섹션 100개 페이지네이션 + `sectionId` 앵커(비연속 PPTX/CSV ordinal에 대응). 온라인 전용 파일은 fail-closed로 감지하고 사용자 명시적 승인 없이는 하이드레이션하지 않음. IPC은 발신자 프레임 URL + 페이로드 스키마를 검증하고, 문서 오류는 코드/메시지만 로그·노출(경로·본문 마스킹). 드래그 앤 드롭은 preload의 `webUtils.getPathForFile`만 사용.
- 스키마 v5(`main/db/migrations.ts`, `main/db/migrations-v5.test.ts`): `recent_documents`(file_id PK, ordinal, opened_at, `ON DELETE CASCADE`)로 최근 문서와 마지막 위치 저장(최대 12개). v4→v5와 v1→v5 마이그레이션 이력 테스트 갱신.
- PDF 뷰어(`renderer/components/PdfViewer.tsx` + CSS, `renderer/lib/pdf-transport.ts`, `renderer/lib/pdf-text.ts`): pdfjs-dist 6.5.438 range transport(256KiB 요청, 4MiB LRU 캐시, in-flight 중복 제거, abort 시 캐시 폐기). 페이지는 최대 8장만 렌더링하고 나머지는 위/아래 여백으로 가상화하며, 페이지 기하는 미리 계산해 이진 탐색한다(1000페이지에서도 스크롤 FPS 유지). `pendingLanding`으로 코드 실행 페이지 이동 목표를 실제 뷰포트에 착지할 때까지 고정하고 사용자 스크롤/휠/포인터/키 입력 시 해제. 확대/축소 0.5~3.0, 페이지 입력/이전·다음 이동, TextLayer 선택/복사, Ctrl+F 문서 내 검색(일치 200건 상한, 180ms 디바운스, 세대별 취소, Enter/버튼 이전·다음 일치 이동), 캔버스는 DPR 최대 2배·16MP 제한, `isEvalSupported:false`. 닫기/취소 시 transport·loadingTask·renderTask·TextLayer·canvas를 모두 정리.
- 문서 화면(`renderer/screens/DocumentScreen.tsx` + CSS, 라우트 `documents`): 드래그 앤 드롭/파일 선택으로 열기, 최근 문서 목록과 마지막 페이지 복원, DOCX/PPTX/TXT/MD/CSV 읽기 전용 섹션 미리보기(검색어 `<mark>` 하이라이트), 즐겨찾기 토글, 인쇄(네이티브 대화상자), 외부 앱으로 열기, 손상/암호/스캔/온라인 전용/미지원 상태를 크래시 없이 표시. 탭/분할 보기 안에서도 사용 가능.
- 본문 검색 연결(`renderer/screens/SearchScreen.tsx`, `main/documents/store.ts`): 검색 모드를 `파일명·경로`/`본문`으로 전환. 본문 결과에 파일 identity(name/size/mtimeMs)를 실어 더블클릭/Enter 시 `studyhub:open-document` 이벤트로 문서 화면의 해당 페이지/슬라이드/행과 검색어 하이라이트로 이동. 본문 검색 응답에는 원본 경로를 포함하지 않음.
- 테스트/검증(2026-11-21, Windows 11 ARM64 네이티브): `npm run typecheck` / `npm run lint` / `npm test`(**240 passed, 2 skipped**) / `npm run build` / `npm run smoke`(전 항목 PASS) / `npm audit`(0 vulnerabilities). 뷰어 단위 테스트: 범위 읽기/EOF, 미지원·손상 시 읽기 권한 미부여, stale identity·dev/ino 교체 거부, 분할 참조 close 후 위치 저장, 비연속 ordinal의 sectionId 검증, 64MB 초과 PDF 뷰어 전용 허용, 루트 밖 openPath 거부, 온라인 전용 차단. GUI 스모크: 한글 PDF 로딩 852ms·캔버스 실제 렌더·한글 텍스트 레이어·텍스트 선택/복사·Ctrl+F 1/1 하이라이트·다음 일치 항목 1/2→2/2 이동·페이지 번호 입력으로 2페이지 이동, 본문 검색 결과 더블클릭→PDF 2페이지+검색어 하이라이트, DOCX 본문/PPTX 슬라이드 2/CSV 행 3 미리보기 참조 이동, 최근 문서 마지막 페이지 저장·복원, 즐겨찾기 토글, 인쇄/외부 열기 버튼, 손상·빈·절단 PDF 3종 무중단, 100MB/1000p PDF 메타데이터 895ms·첫 페이지 렌더 911ms·스크롤 60.6fps·500페이지 직접 이동·앱 working set 1008MB→1070MB, 닫기 후 캔버스/DOM 0개·readRange 거부·로딩 중 닫기(취소) 후 다음 문서 정상 열림. 스크린샷 `out/smoke-screenshot-document-viewer.png`/`-document-search-result.png`/`-document-previews.png`/`-document-large.png`. 추출 64MB 제한 유지(대형 PDF는 `too_large`), 원본 SHA-256 불변 재검증
- 한계: x64 미검증(ARM64 실기만 확인), 실제 OneDrive/클라우드 자리표 하이드레이션 흐름 미검증, 인쇄 대화상자·외부 앱 실행은 스모크에서 버튼 존재만 확인(네이티브 대화상자는 자동화하지 않음), OCR·태그/북마크는 GOAL-4-3 이후

### 추가 (GOAL-4-1)
- 스키마 v4 문서 본문 파이프라인(`main/db/migrations.ts`, `main/db/migrations-v4.test.ts`): `document_extractions`(상태/해시/크기/mtime/parser/오류) + `document_sections`(page/slide/section/row, label, 원문/search_key, char_start/end) + `document_fts`(trigram). v3→v4에서 지원 문서만 pending으로 백필하고 `document_fts`/`indexed_files_fts` `integrity-check`까지 하나의 트랜잭션으로 검증. 강제 실패는 pre-migration 백업에서 v3로 롤백하고 재시도 완료
- 포맷별 pure JS 추출기(`main/documents/extract.ts`): pdfjs-dist **6.5.438**(PDF 페이지별 텍스트, worker 경로를 `file://`로 명시), mammoth **1.13.0**(DOCX 본문·표 셀/행 경계), JSZip **3.10.2** + fast-xml-parser **5.12.1**(PPTX 슬라이드 순서·OOXML 표 경계), csv-parse **7.0.3**(CSV 행 매핑), TXT/MD 직접 UTF-8/UTF-16 디코딩. 한국어 NFC/읽기 순서와 `p.N`/`슬라이드 N`/`행 N`/`본문` 위치, 문자 오프셋 보존. 외부 관계/매크로/스크립트/링크/네트워크는 실행하지 않고 OCR은 미수행
- 실패·리소스 한도: 0바이트, 스캔(`scanned`), 암호(`encrypted`), 손상(`corrupt`), 미지원(`unsupported`), 파일/텍스트 초과(`too_large`), 온라인 전용(`unavailable`), 취소(`cancelled`), 시간 초과(`timeout`)를 구분하고 성공으로 위장하지 않음. 파일 64MB·TXT/CSV 16MB·추출 텍스트 8M자·페이지/슬라이드 2,000·CSV 20,000행·OOXML 항목 2,048개/32MB·전체 압축 해제 64MB·PDF 이미지 16MP 제한. JSZip `checkCRC32`와 XML 중첩 100 제한
- utilityProcess 추출 큐(`main/documents/manager.ts`, `main/document-extraction-worker.ts`): 동시 1개·파일당 30초·취소 시 2초 후 강제 종료, 시작 시 running→pending 복구. 큐 등록/읽기 전후로 현재 root·containment·realpath·size/mtime을 재검증하고 SHA-256을 계산. 검증된 realpath로 읽고 `dev`/`ino`를 비교하며, 추출 후 다시 읽은 바이트의 SHA-256도 재검증. 온라인 전용 확인 실패·빈 응답은 fail-closed로 건너뛰고, 결과 도착 전후 source가 바뀌면 저장하지 않고 최신 identity로 재큐. `source_ext`로 형식 전환을 무효화하고 지원 외 전환 시 `document_extractions`/`document_sections`/FTS를 함께 제거. watch 추가/수정/삭제/이름변경은 metadata와 같은 DB 트랜잭션으로 본문/FTS를 갱신하고, root 제거는 `ON DELETE CASCADE`로 정리. 원본은 읽기 전용으로 유지하고 로그에 문서 내용/개인 경로를 쓰지 않음
- 본문 검색(`main/documents/store.ts`, `document:search` IPC): FTS5 trigram MATCH 또는 1~2글자 `instr` 폴백, 빈/짧은/특수문자 질의도 안전한 바인딩/phrase 사용. `COUNT(*) OVER()`와 읽기 트랜잭션으로 결과/전체 건수를 같은 스냅샷에서 계산하고, `document_extractions.state='done'` + 현재 size/mtime 일치만 반환. Renderer에는 파일 경로/전체 본문 대신 fileId/sectionId/ordinal/kind/label/240자 snippet만 전달. 설정 → 파일 인덱스에 대기/완료/실패와 최근 오류 목록, 진행 중 추출 취소 버튼 추가
- 테스트/검증(2026-11-20, Windows 11 ARM64 네이티브): `npm run typecheck` / `npm run lint` / `npm test`(**222 passed, 2 skipped**) / `npm run build` / `npm run smoke`(전 항목 PASS). 한글 PDF 2페이지·스캔/암호 PDF·DOCX 표·PPTX 50슬라이드·CSV 10,001행·TXT/MD의 텍스트/위치/표 경계와 원본 SHA-256 불변 검증. 마이그레이션 백필/강제 실패 롤백, watch 변경·stale 폐기·취소·재시작·root 제거·FTS cascade, utilityProcess 실제 추출/취소, IPC 검증과 GUI 상태/오류 목록 확인. `out/smoke-screenshot-settings-documents.png` 저장
- 측정: PDF 2페이지 172.2ms(heapUsed 43.9MB), DOCX 표 22.5ms(52.0MB), PPTX 50슬라이드 31.9ms(47.0MB), CSV 10,001행 40.3ms(69.9MB). `out/document-perf.txt`에 기록. 런타임 `npm audit` 취약점 0건
- 한계: x64 미검증(ARM64에서만 실기 검증), 실제 OneDrive/클라우드 자리표 하이드레이션 미검증, OCR·PDF 뷰어·리치 미리보기는 GOAL-4-2 이후로 연기. TXT/CSV는 페이지가 아닌 본문/행 단위이며, OOXML 암호 문서는 복호화하지 않고 상태만 보고함

### 추가 (GOAL-3-2)
- 스키마 v3 검색 마이그레이션(`main/db/migrations.ts`, `main/db/migrations-v3.test.ts`): `indexed_files_fts`(외부 콘텐츠 FTS5 trigram) + `name_key`/`path_search_key`/`chosung_key` 정규화 컬럼 + `search_history`/`search_favorites`. v2 DB 백필은 각 행의 검색 키 생성→FTS `rebuild`→`integrity-check`를 하나의 트랜잭션으로 수행하며, 실패 시 pre-migration 백업에서 롤백. v2→v3 실제 파일 DB 업그레이드·강제 실패 롤백·재시작 테스트 포함. 인덱스 트리거와 root `ON DELETE CASCADE`로 스캔 배치/watch 추가·수정·삭제·이름변경/root 제거 시 FTS 원자성 유지
- 파일명/경로 검색 엔진(`main/search/search.ts`, `normalize.ts`): NFC 정규화 + Windows 대소문자 무시 + 공백 무시, 한국어 초성 자모 질의(`ㅅㅎㄷㅅ`, 혼합 `ㅅ형대수`) 지원. 3코드포인트 이상은 FTS5 trigram phrase MATCH, 1~2글자/초성은 `instr` 폴백. 따옴표로 묶고 이스케이프한 phrase만 생성하고 나머지 값은 모두 prepared statement 바인딩 — 빈/짧은/깨진/특수문자 질의도 SQL·FTS 오류 없이 처리. 표시용 원문 이름/경로 철자는 변경하지 않음
- 랭킹/필터/페이지네이션: 이름 접두→이름 부분→경로 일치 관련도 tier + mtime/id 결정적 타이브레이크, 이름/수정일/크기 정렬, 종류·확장자·기간·루트 필터, limit 1~50/offset 제한. `COUNT(*) OVER()`로 페이지 결과와 전체 건수를 한 번의 스캔에서 계산하고, 범위를 벗어난 offset만 별도 건수 조회. `totalCount`는 필터 적용 후 실제 값
- 검색 IPC(`shared/ipc.ts`, `preload/index.ts`, `main/index.ts`): query/open-file/reveal-file/copy-path/history-list/history-record/history-clear/favorites-list/favorites-toggle만 화이트리스트 노출. 발신자·요청 enum·문자열·limit/offset·rootId/fileId를 재검증하고 raw SQL/임의 경로/DB 핸들은 미노출. 액션은 indexed id→현재 root 해석 후 containment+realpath+존재 여부 재확인, stale 항목은 제거, online-only 감지 시 명시적 경고 후에만 외부 앱으로 열기. 검색/인덱싱/미리보기에서 파일 내용이나 클라우드 자리표 하이드레이션을 읽지 않음
- 통합 검색 화면(`renderer/screens/SearchScreen.tsx`): 150ms 입력 디바운스, IME composition 중 검색 금지, 요청 순번으로 오래된 응답 폐기, 현재 입력과 응답 키가 일치할 때만 파일 액션 허용(로딩 중 이전 결과 열기 차단), 고정 높이 가상화 목록, 파일명·디렉터리 경로 `<mark>` 텍스트 하이라이트(HTML 주입 없음), 종류/기간/폴더/정렬 컨트롤, 메타데이터 패널, 로딩/빈 결과/오류 상태, Enter·화살표 키·마우스·컨텍스트 메뉴 동작, Alt+Space 빠른 검색 포커스. 기존 테마·reduced-motion·셸 단축키·분할 보기 유지. listbox 내부 버튼 중첩으로 발견된 axe `nested-interactive`/`aria-required-children` 위반은 행 즐겨찾기 버튼을 메타데이터 패널로 일원화해 해소하고 회귀 테스트 추가
- 검색 이력/즐겨찾기: 검색 실행 시 이력 기록·전체 삭제, 검색어/폴더/파일 즐겨찾기 추가·해제. 인덱스에서 사라진 파일/루트도 경로 또는 rootId로 즐겨찾기를 제거할 수 있음. 존재하지 않는 즐겨찾기 파일은 현재 상태를 표시하고 열기 실패를 명확히 알림. 경로 상한은 인덱싱/DTO/즐겨찾기 모두 NTFS 32,767자로 통일. 태그/북마크는 미구현, 내용 미리보기는 파일 메타데이터로 제한
- 테스트/검증(2026-11-19, Windows 11 ARM64 네이티브): `npm run typecheck` / `npm run lint` / `npm test`(**200 passed, 2 skipped**) / `npm run build` / `npm run smoke`(전 항목 PASS). 한국어·NFD 자모 분해 이름·부분/짧은/특수문자/초성 질의, 정렬·필터·페이지네이션·stale 요청, root 삭제·watch/FTS 일관성, v2 업그레이드·백필·롤백·재시작, IPC 거부, 일회용 root의 안전한 경로 액션을 검증. GUI 스모크는 Alt+Space, 초성 결과, 하이라이트, 메타데이터, 클립보드, 즐겨찾기, 삭제 파일 오류 토스트, 이력 삭제, 잘못된 IPC 거부 및 기존 셸 회귀를 확인하고 `out/smoke-screenshot-search-results.png`/`out/smoke-screenshot-search-home.png` 저장. 검색 화면 jsdom + axe 치명/심각 위반 0건
- 100k 검색 벤치마크(`SEARCH_BENCH=1`, 합성 DB 100,000행, FTS 100,000건 확인): 삽입 9.8s, DB 71.1MB, 빌드 후 heap 82MB. 측정한 모든 질의 cold 최대 **49.0ms**, warm p95 최대 **49.4ms**(≤200ms 충족). 짧은 질의 `대수`/`선형` p95 48.6/48.3ms, 초성 `ㅅㅎㄷㅅ` p95 40.2ms, `.pdf` 25,000건 p95 49.4ms, kind/period/sort/offset 조합도 같은 범위. 종료 heapUsed 59MB·heapTotal 121MB·rss 197MB. 초기 측정에서 짧은 질의 p95가 200ms를 초과해 결과+건수 이중 스캔을 `COUNT(*) OVER()` 단일 스캔으로 바꾼 뒤 재측정
- 한계: x64 미검증(ARM64에서만 실기 검증), 실제 OneDrive/클라우드 자리표 파일과 하이드레이션 경고 흐름은 미검증, 문서 내용 검색·뷰어·태그/북마크는 미구현(Phase 4 또는 이후 Goal). 초성은 자모/혼합 자모 질의의 부분 일치만 지원하며 그 이상의 한국어 형태소·동의어 매칭은 주장하지 않음

### 추가 (GOAL-3-1)
- 스키마 v2 마이그레이션(`main/db/migrations.ts`): `indexed_roots`(폴더 루트: id/path/path_key/display_name/status/file_count/total_bytes/error_count/skipped_count/last_scanned_at) + `indexed_files`(메타데이터 전용: root_id FK `ON DELETE CASCADE`, `UNIQUE(root_id, path_key)`, name/ext/kind/size/mtime_ms/status/error/indexed_at, 인덱스 4개). 마이그레이션은 독립 트랜잭션으로 적용되며 v1→v2 업그레이드에서 레거시 데이터 보존을 단위 테스트로 검증. 인덱스는 파생 데이터(삭제/재생성 가능)
- 인덱싱 엔진(`main/indexer/`): 스캔은 utilityProcess(`main/indexer-worker.ts`)에서 수행 — Main/UI 비블로킹, Main↔Worker는 메시지로만 통신, Worker는 자체 better-sqlite3 연결로 동일 DB(WAL)에 씀
  - `paths.ts`: 드라이브 전체 루트 금지, Windows 시스템 폴더 금지, NTFS 32,767자 상한(GOAL-3-2에서 DTO/즐겨찾기와 통일), path_key는 대소문자 무시(Windows 경로 세만텍스)
  - `exclusions.ts`: 기본 제외 디렉터리(.git/.svn/.hg/.bzr/node_modules/__pycache__/.venv/venv/.cache/cache/.next/.turbo/.idea/.vscode), 기본 제외 파일(thumbs.db/.ds_store/desktop.ini/.spotlight-v100), 512MB 크기 상한(SPEC-SEARCH-012)
  - `scanner.ts`: 스택 기반 반복 순회 + lstat 병렬(32), 250행 배치 upsert(`INSERT … ON CONFLICT DO UPDATE … WHERE size/mtime/status 변경 시에만`), 취소/일시정지/재개 플래그, 150ms 진행률 콜백, 읽기 실패 디렉터리/파일은 `status='error'`로 기록(오류 파일 격리, SPEC-SEARCH-004). **파일 내용은 절대 읽지 않음**
  - `manager.ts`: 단일 스캔 동시성 + 대기 큐, 시작 시 `interrupted` 정리, 진행 상태 Renderer 푸시. watch(추가/수정/삭제/이름변경 → 250ms 경로별 디바운스, lstat 최대 4회 재시도, 삭제 판단은 ENOENT 확정만 — 일시 오류로 삭제하지 않음). 종료 시 `dispose()`가 워커/watch/타이머를 정리한 뒤 DB를 닫도록 `window-all-closed`/`before-quit` 순서 교정
  - `store.ts`: prepared statements + 트랜잭션 배치, 집계는 `COUNT(*)` 재계산(부분 스캔/크래시 후에도 정확), `path_key` 생성은 순수 함수
- IPC(좁은 화이트리스트, 발신자/페이로드 검증, raw SQL·DB 핸들·임의 경로 미노출): `index:pick-folder`(네이티브 폴더 다이얼로그에서 선택한 폴더만 추가), `index:list-roots`, `index:remove-root`, `index:rescan-root`(유도 데이터만 재생성), `index:pause`/`index:resume`/`index:cancel`, `index:get-status`, `index:progress`(Main→Renderer 푸시). rootId는 정규식 검증
- 설정 → 파일 인덱스 섹션(한국어, 기존 디자인 시스템): 폴더 추가/목록/제거(확인 다이얼로그 — 원본 보존 안내)/재인덱싱, 진행 상태(파일 수·초당 속도·총 용량·오류/제외 건수, `aria-live`), 파일 경로는 메타데이터만 표시. 가짜 컨트롤 없음
- 픽스처 생성기(`scripts/make-fixtures.mjs`): 한국어 파일명 1~1,000,000개 임시 폴더 생성
- 테스트: `vitest run` 117 passed + 1 skipped(스케일) — 드라이브 루트/시스템 폴더 거부, 한글 파일명, 기본 제외, 심볼릭 링크/점션 건너뜀, 취소/재개(부분 스캔 보존), 재스캔 변경분 반영, 디렉터리 삭제 하위 제거, 읽을 수 없는 디렉터리 오류 격리, `interrupted` 정리
- 스케일 테스트(`SCALE_TEST=1 npx vitest run main/indexer/scale.test.ts`): 합성 32바이트/10만 파일 — 생성 31.3s, 스캔 10.2s(≈9,804 files/s), heap Δ +11MB, `integrity_check ok`
- 검증(2026-11-19, ARM64): `typecheck` / `lint` / `test`(117 passed | 1 skipped) / `build` / `smoke`(exit=0 — 기존 GOAL-2-2 시나리오 전부 + 신규: 한글 픽스처 30개 인덱싱, watch로 추가한 2개 파일이 32개로 반영, 설정 화면에 인덱스 폴더 경로 표시, 스크린샷 `out/smoke-screenshot-settings-index.png`). 결함 수정(진단 과정에서 실제 원인 2건 확인 후 조치): (1) `before-quit`/`window-all-closed`에서 DB를 먼저 닫아 watch 디바운스 콜백이 "The database connection is not open"으로 실패하고 집계(file_count)가 반영되지 않던 종료 순서 문제 → `indexingService.dispose()`를 먼저 호출해 워커/watcher/타이머를 정리하고 콜백 내부의 `disposed` 조기 반환 추가, (2) 테스트가 비동기 predicate 기반 `waitForFunction`에서 조기에 반환될 수 있던 문제 → Node측 bounded 폴링(await `window.evaluate`, 숫자 fileCount 엄격 비교, 타임아웃 내 앱 유지)으로 교체. 성공판정 완화 없음
- 보안/안전: 선택한 폴더만, 파일 내용 미개봉(클라우드 자리표 하이드레이션 없음), 원본 불변, 인덱스는 userData의 SQLite로만, IPC는 발신자/페이로드 검증, sandbox/CSP/contextIsolation 무변경. 로그에 사용자 프로필 경로는 마스킹
- 한계: x64 미검증(ARM64에서만 실기 실행 확인), OneDrive/클라우드 자리표 하이드레이션 미검증, 대소문자 구분 없는 윈도우 NAS/공유 폴더에서의 중복 경로 키 처리는 path_key lowercase 규칙에 의존, 재인덱싱은 루트 단위 전체 갱신(watch 증분과 별개), SPEC-SEARCH-013의 태그/북마크 연결·검색 UI·FTS5는 GOAL-3-2, 파일 내용 인덱싱은 Phase 4로 연기. v1 앱 셸 컨벤션상 `out/` 산출물은 gitignore

### 추가 (GOAL-2-2)
- safeStorage 자격증명 저장소(`main/credentials.ts`, Main 전용): OS 키체인(Windows DPAPI)으로만 암호화. 암호화 불가 환경에서는 fail-closed(STORAGE_UNAVAILABLE, 평문 저장 경로 없음). 식별자 화이트리스트(`/^[a-z0-9][a-z0-9_.-]{0,63}$/`, 63자), 값 16KB 상한, tmp→rename atomic 쓰기, `set/get/replace/remove/listIds`. 손상/위변조 암호문은 DECRYPT_FAILED(평문 미반환). 값은 렌더러/로그/내보내기에 절대 미반환
- 구조화 로컬 로그(`main/log.ts`, JSONL: `ts/level/corr/code/msg`): `userData/logs/studyhub.log`, 5MB 초과 시 회전(.1~.4 유지, 디스크 ~25MB 상한), 쓰기 실패 시 앱 무중단(드롭+경고 1회), 원격 전송/텔레메트리 없음. correlation id는 세션당 12자
- 마스킹(`main/redact.ts`): Authorization Bearer/Basic, apiKey/access_token/client_secret/password/secret류, JWT, `sk-`/`ghp_`/`xox*`, 이메일, 사용자 프로필 경로 → `%PROFILE%`, 2000자 절단. 저장 전 + 내보내기 전 이중 적용. 기존 `console.*` 호출(GOAL-2-1 IPC 오류 경로 포함)을 모두 로거로 교체했고, IPC 경계 비-DB 오류 메시지는 일반화됨(상세는 Main 로그에만)
- 비정상 종료 감지 → 복구 배너(`main/session-state.ts` + `RecoveryBanner`): 앱 시작 시 marker 확인(가장 먼저 기록), `before-quit`에 clean 기록, 손상 marker도 비정상으로 간주(확인 시 재작성, 재시작 루프 없음). 배너는 [백업/복원으로 이동]/[닫기], IPC `app:get-last-exit`/`app:ack-recovery`
- 오류 경계 화면(`renderer/components/ErrorBoundary.tsx`): 렌더 오류 캡처 → Main 보고(`log:report-error`, 코드/길이 제한+마스킹, 세션당 50건 상한) → 다시 시도(새로고침). `uncaughtException` 시 로그 기록 + DB 닫기 + 대화상자 후 종료(비정상 marker 유지 → 다음 실행에 배너), `unhandledRejection`은 로그만, `render-process-gone` 시 dialog(다시 불러오기/종료)
- 디버그 모드: Ctrl+Shift+Alt+D 토글. `STUDYHUB_DEBUG=1` 또는 개발 환경에서만 동작하며 세션 한정, 프로덕션 기본 무해
- 로그 UI(설정 → 로그 섹션): 최근 로그 미리보기(마스킹, 최대 30줄) + 로그 내보내기(저장 대화상자 → 파일 전체 마스킹 후 기록). 항목 없을 때/실패 시 한국어 토스트
- 검증(2026-11-19): `typecheck` / `lint` / `test`(104 passed) / `build` / `smoke`(ARM64 Electron) — safeStorage 실기기 암호화 왕복(roundtrip + 암호문에 평문 부재), 비정상 종료→복구 배너→확인→재표시 없음, `log:get-recent` IPC, 로그 파일 APP_START 기록 + 테스트 비밀/이메일 패턴 부재, ErrorBoundary 폴백 jsdom 렌더(한국어 제목/오류 코드/다시 시도 + `log.reportError(RENDER_ERROR)` 호출 검증), `render-process-gone` fault-injection(forcefullyCrashRenderer → RENDER_PROCESS_GONE 로그 기록, PASS). 단위 테스트(마스킹/회전/쓰기 실패/암호화 왕복/marker). 미검증: x64, OS 키체인 불가 환경(논리는 단위 테스트로만)

### 추가 (GOAL-2-1)
- better-sqlite3 13.2.0 (MIT, N-API 프리빌드): Node 24(modules 137)와 Electron 45.3.4(modules 150) 양쪽에서 로드·FTS5 MATCH·WAL·백업(db.backup) 검증 완료 — 이 조합에서는 @electron/rebuild 불필요 (ARM64 네이티브, x64 미검증). import: `better-sqlite3` + `@types/better-sqlite3` 추가
- DB 계층(`main/db/`): 연결 수명주기(WAL, synchronous=NORMAL, foreign_keys=ON, busy_timeout=5000), 열기 시 `PRAGMA integrity_check`, 손상 파일은 삭제/교체 없이 `DB_CORRUPT`로 보고 (앱은 파일 위치 안내 후 종료), 더 최신 스키마는 `DB_TOO_NEW`로 거부
- 버전드 마이그레이션 러너(`user_version`, 마이그레이션별 독립 트랜잭션) + 스키마 v1: SPEC-LEARN §8.1 엔티티 16개 테이블(terms/courses/lectures/materials/tasks/subtasks/exams/exam_scopes/notes/notes_fts/mistakes/tags/note_tags/links/calendar_events + settings/schema_migrations), FK·인덱스·CHECK 제약, soft delete(deleted_at) + notes FTS5(trigram 토크나이저, 트리거 동기화)
- 마이그레이션 실패 시 pre-migration 일관 백업으로 파일 원상 복구(롤백) — 단위 테스트로 강제 실패 주입 검증
- 백업/복원(`userData/backups/`): SQLite 온라인 백업 기반 수동 백업/복원, 자동 백업(주 1회, 설정에서 해제 가능 — D-04 확정: 기본 켜짐/주 1회), pre-restore 자동 백업, 복원 전 후보 무결성+스키마 버전 검증(더 최신 스키마 거부), 실패 시 pre-restore 롤백, 경로 탈출/없는 파일/손상 후보 거부, 백업 위치 변경은 미구현(한계)
- 설정/창/탭 영속화 (권위 저장소: SQLite): 테마(첫 페인트 localStorage 캐시 → DB 로드 후 DB 확정, 레거시 localStorage는 1회 멱등 이관·미삭제, DB 우선), 온보딩 완료 플래그, 워크스페이스(사이드바/탭/분할/구분선/최근 닫은 탭) 250ms 디바운스 + beforeunload 플러시, 창 위치/크기/최대화 복원 시 디스플레이 보정(`main/window-bounds.ts`)
- IPC(좁은 화이트리스트): `settings:get-all`(테마/온보딩/워크스페이스/자동백업만 반환), `settings:set`(theme/onboardingDone/workspace/autoBackup만, 키별 검증), `settings:migrate-legacy`, `backup:create/list/restore`(파일명 검증·디렉터리 탈출 차단). raw SQL/DB 핸들/임의 경로 쓰기 미노출. DB 핸들은 Main 소유, `before-quit`에서 명시적 close
- 설정 화면 백업/복원 섹션(한국어): 자동 백업 켜기/끄기, 수동 백업, 최근 백업 목록(최대 5개) + 복원 확인 다이얼로그(복원 전 자동 백업 안내, 복원 후 화면 새로고침). 백업 실패/목록 로딩 실패 토스트
- 검증(2026-11-19): `typecheck` / `lint` / `test`(73 passed) / `build` / `smoke`(ARM64 네이티브 Electron, 전 항목 PASS — 재시작 후 테마/탭/창 크기 복원, 백업→변경→복원 e2e, v0→v1 업그레이드 픽스처 테스트 포함). 보안 경계(sandbox/CSP/contextIsolation) 무변경. security-and-hardening 적용: IPC 오류 응답에서 내부 경로/SQL 조각 제거(비-DB 오류는 일반 메시지, 상세는 Main 로그에만), 발신자/페이로드 검증 전 채널 유지, `npm audit --omit=dev` 0건

### 개선 (GOAL-1-3 UX 폴리시, 2026-11-19)
- Motion(motion/react) 기반 상호작용: 탭 Reorder 드래그 + 활성 탭 언더라인 layoutId 모션(탭 입장/퇴장/재정렬 애니메이션), 화면·분할 보기 전환 AnimatePresence, 사이드바 활성 표시기 layoutId + 접기 아이콘 회전, 컨텍스트 메뉴 scale-in, 타이틀바 버튼 whileTap, 대시보드/온보딩 카드 stagger + 호버 리프트, 명령 팔레트 항목 순차 등장(CSS, reduced-motion 존중)
- 분할 구분선 드래그 중 커서(col-resize)/텍스트 선택 잠금 + 그립 강조, 드롭다운/메뉴 퇴장 모션
- 탭 닫기/전체 닫기/탭 복원 토스트(sonner) 배선 — 기존 미사용 toast 모듈을 실제 closeTab/closeAllTabs/reopenLastClosed 경로에 연결(닫기 실행 취소 액션 포함), 온보딩 완료 시 환영 토스트
- 탭 재정렬 `setTabOrder` 워크스페이스 액션 추가(탭 id 집합 불일치·중복·누락 거부)
- 모든 신규 모션은 `prefers-reduced-motion`/useReducedMotion 존중(페이드 또는 즉시 전환)
- 검증(2026-11-19): `typecheck` / `lint` / `test`(38 passed) / `build` / `smoke`(ARM64 네이티브 Electron, 전 항목 PASS, 스크린샷 `out/smoke-screenshot-*.png`)

### 추가 (GOAL-1-3)
- 커스텀 타이틀바(frame:false): 드래그/no-drag 영역, 최소화/최대화(복원 포함)/닫기, 더블클릭 토글, 최대화 상태를 IPC 푸시로 실시간 동기화. 창 조작은 검증된 sender만 허용
- 앱 셸: 접기 가능한 사이드바(아이콘/라벨), 워크스페이스 탭(열기/전환/닫기·가운데 클릭·Delete·Ctrl+W·F2 인라인 이름 변경·드래그 정렬·Alt+Shift+화살표·컨텍스트 메뉴), 분할 보기(드래그/역할 separator·화살표/Home/End 키)
- 명령 팔레트(Ctrl+K, 실제 명령만·포커스 복원·IME 조합 중 무시), 단축키 일람(Ctrl+/), 온보딩(오프라인·권한 불필요, 테마 선택, localStorage 플래그), 대시보드(빈 상태 위젯 + 빠른 실행 — 허위 수치 없음), 설정(테마/단축키/온보딩 다시 보기/정보), 한국어(ko-KR) 전체
- 스모크 24건 통과: 온보딩 → 셸, 최소화/최대화/복원, 사이드바 접기, 탭 작업(F2·Ctrl+W), 팔레트 탐색, 분할·구분선 키보드 조절, IME 가드, 테마(시스템 추종/지속/라이트), DPI 1.75, 960×600
- `#/showcase`는 개발 전용으로 유지, 정상 시작 흐름에서 제외

### 추가 (GOAL-1-2)
- Tailwind CSS v4 + shadcn/ui(new-york) + Radix + Lucide + Motion 기반 한국어 디자인 시스템. StudyHub 시맨틱 토큰(다크/라이트, 표면·텍스트·보더·강조·상태/반경/그림자/포커스/모션)을 CSS 변수로 정의하고 shadcn 토큰에 연결
- 기본 부품: Button, Input, Label, Select, Dialog, DropdownMenu, Tooltip, Separator, Progress, Skeleton, Empty, Alert, Badge, Spinner, ToggleGroup(테마 선택) — shadcn 공식 생성분(공식 `cn` 패키지 사용) + 자체 IconButton·Sonner 래퍼(자체 테마). `next-themes`/수제 EmptyState·ErrorState는 제거(공식 Empty/Alert로 대체)
- 테마: 다크/라이트/시스템 따라가기 + OS 실시간 반영(matchMedia), localStorage(`studyhub.theme`) 지속(사용자별), useLayoutEffect로 페인트 전 적용(깜빡임 방지)
- 개발 전용 컴포넌트 쇼케이스(`#/showcase`, `React.lazy`로 초기 번들 분리), 문자열 단일화(`renderer/lib/strings.ts`), axe/jsdom 접근성 검사 + 디자인 토큰 대비비 수학 검증 + jsdom 컴포넌트 테스트(36건)
- 검증된 명령: `npm run typecheck` / `lint` / `test`(36 passed) / `build` / `smoke`(테마 3종·시스템 실시간 반응·지속성·DPI 1.75 강제 스케일·쇼케이스 상호작용) / `verify`
- 보안 유지: sandbox/CSP/typed IPC/세션 권한 기본 거부. **file:// 프로덕션은 webRequest 헤더가 적용되지 않음을 확인 → index.html에 meta CSP 추가** (`script-src 'self'`, `style-src 'self' 'unsafe-inline'` — React/sonner style 속성 때문, 스크립트는 인라인 불가)
- 커스텀 타이틀바/창 셸/사이드바/탭은 GOAL-1-3 범위로 연기

### 추가 (GOAL-1-1)
- Electron 45 + React 19 + TypeScript strict + Vite(electron-vite) 부트스트랩. Main/Preload/Renderer/Shared 분리, `contextIsolation`/`sandbox`/`webSecurity`/`nodeIntegration=false`/`allowRunningInsecureContent=false` 강제, CSP(개발/프로덕션 분기, 프로덕션은 `default-src 'self'`), sender·입력 검증, 내비게이션/`window.open` 제한, 최소 타입 IPC 브리지(`window.studyhub.appGetInfo()`)
- 한국어 초기 화면: 시스템 정보(IPC) + 보안 경계 + 동작하는 다크/라이트 토글 (가짜 컨트롤 없음)
- Vitest 23건(보안 설정/CSP/sender 검증/IPC 계약), playwright-core 스모크(prod/dev)로 실제 Electron 창·IPC·렌더러 격리 검증 + 스크린샷
- 검증된 명령: `npm run typecheck` / `lint` / `test` / `build` / `smoke` / `verify`
- 커스텀 타이틀바/사이드바/탭/분할/명령 팔레트/대시보드/디자인 시스템은 GOAL-1-2~1-3 범위로 연기

### 비고
- 런타임 의존성 취약점 0건(`npm audit --omit=dev`). 개발 의존성은 picomatch ReDoS(GHSA-fc5q-39xc-vjpf) 관련 high 12건 보고됨 — 모든 현재 릴리스(`<=4.0.7`)가 해당되며 공식 수정판이 없음. 개발 전용(빌드/린트) 경로에서만 사용되고 앱에 포함되지 않음. Phase 10 의존성 감사에서 재확인 예정
- 프리로드는 샌드박스 호환을 위해 외부 npm 의존성 없이 자체 포함(shared 계약도 무의존 런타임 검증). `zod` 초기 도입 후 제거
- `npm run format`이 한국어 문서를 재포맷하는 문제 → `.prettierignore`로 문서/lock 파일 제외

## 2026-11-18 (Phase 0: 기반 준비)

### 추가
- **Phase 0-A** (`DEV_TOOLS.md`): OpenCode V2 환경 점검, 프로젝트 스킬 22개 설치·검증(`skills-lock.json` 고정), MCP 5개 등록(Context7만 활성, 나머지 비활성 복원) — Node.js는 시스템 미설치로 사용자 로컬 포터블 ARM64 v24.22.3 사용
- **Phase 0-B** (`AGENTS.md`): 에이전트 작업 규칙 22 Skills/5 MCP 사용 규칙 포함, 한국어
- **Phase 0-C** (`PRODUCT_SPEC.md`, `ROADMAP.md`): 요구사항 명세(SPEC-* ID 140개)와 Phase 0~10/Goal 계획(GOAL-*)
- **Phase 0-D** (`.gitignore`, `README.md`, `CHANGELOG.md`): Git 무시 규칙(의존성/산출물/시크릿/DB/머신 전용 설정), 현재 상태(앱 없음) 명시한 한국어 README, 변경 이력 시작, 로컬 `git init` + baseline commit(`cef2642`) 생성(원격/푸시/태그 없음)

### 결정/비고
- `opencode.json`은 머신 전용 경로를 포함해 Git에서 제외. 재생성 절차는 `DEV_TOOLS.md` §3 참고
- `.agents/skills/`는 벤더 디렉터리라 Git에서 제외(`skills-lock.json`으로 재현)
- 최초 기록 시점(2026-11-18) 보고서의 Goal 개수("28개/27종")는 오기이며, 실제 고유 Goal 정의는 30개(Phase-0 lettered 4 + 번호형 26)임을 Phase 0-D에서 스크립트로 정정 확인
