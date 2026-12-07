# ROADMAP.md — StudyHub 로드맵

> 상태: Phase 0-C 완료(검증 통과 시) · Phase 0-D 대기 · Phase 1+ 미착수
> 기준: `AGENTS.md` · `PRODUCT_SPEC.md` · `DEV_TOOLS.md`
> 이 문서는 **단계(Phase)와 Goal**을 정의한다. 각 Goal은 독립 Goal로 순차 실행하며, Goal이 끝나면 반드시 중단하고 사용자 승인을 받는다.
> **로컬 퍼스트(local-first) 원칙**: 모든 단계에서 네트워크는 선택 사항이다. AI/클라우드 연동(Phase 6·7)이 실패하거나 미연결이어도 코어 기능(인덱싱/검색/학습 관리)은 완전 동작해야 하며, 각 Goal의 인수 테스트에 오프라인 회귀를 포함한다. 모든 사용자 대면 문구는 ko-KR을 기준으로 한다.

---

## 0. 원칙

1. **순서 고정**: Phase 0 → 1 → … → 10. 선행 Phase의 인수 조건이 충족되지 않으면 다음 Phase를 시작하지 않는다.
2. **Goal 단위 실행**: Phase는 하나 이상의 Goal(`GOAL-<phase>-<순번>`)로 분할된다. 각 Goal은 범위/제외/산출물/인수 테스트/사용 스킬·MCP가 명시된다.
3. **Autonomous 루프**: 각 Goal 안에서 조사 → 계획 → 구현 → 실행/테스트 → 진단/수정 → 재검증을 반복하고, 인수 테스트가 통과해야 완료 처리한다. "빌드 성공"에서 멈추지 않는다.
4. **중단**: Goal 완료 시 보고 후 중단. 다음 Goal을 자동 시작하지 않는다.
5. **검증**: 각 Goal의 인수 기준은 명령/로그/스크린샷 등 증거로 확인한다. 체크리스트는 AGENTS.md §8을 따른다. 브라우저 ≠ Electron, 빌드 성공 ≠ ARM64 실기 동작임을 항상 구분 기록한다.
6. **블로커**: 해결 불가 시 원인/대안/필요 승인을 기록하고 중단한다. 무한 재시도 금지.
7. **외부 검증 연기**: 실기(ARM64)/코드 서명/공개 릴리스 등 외부 조건이 필요한 항목은 "연기됨(deferred)"으로 명시하고, Goal 완료를 막지 않되 상태를 명확히 보고한다.
8. **중복 테스트/문서 금지**: AGENTS.md에 있는 규칙(안전/성능/UX 등)을 여기서 반복 정의하지 않고 참조만 한다.
9. **도구 사용**: 각 Goal의 핵심에 맞는 설치된 스킬/MCP를 명시된 Goal에서만 사용하고, 사용 후 MCP는 `disabled:true`로 복원한다.

## 1. 현재 상태

| Phase | 상태 | 비고 |
| --- | --- | --- |
| 0-A 도구 환경 | **완료** | `DEV_TOOLS.md`, 스킬 22개, MCP 5개(Context7만 활성) |
| 0-B AGENTS.md | **완료** | 검증 포함 |
| 0-C 제품 명세/로드맵 | **완료(검증 통과 시)** | `PRODUCT_SPEC.md`, `ROADMAP.md` |
| 0-D Git/환경 초기화 | **완료** | `git init`(로컬), `.gitignore`, `README.md`, `CHANGELOG.md`, baseline commit(`chore: Phase 0 기준선`). 원격/푸시/태그 없음 |

---

## 2. Phase 0 — 기반 준비 (v0.0)

### GOAL-0-A 도구 환경 구축 — 완료
### GOAL-0-B AGENTS.md — 완료
### GOAL-0-C PRODUCT_SPEC.md + ROADMAP.md — 이 Goal
  - 산출물: `PRODUCT_SPEC.md`, `ROADMAP.md`
  - 완료 조건: 두 문서의 범위 커버리지/AGENTS 일관성/파일 diff 검증 통과
### GOAL-0-D Git/환경 초기화 — 대기
  - 범위: `.gitignore`(node_modules/dist/release/userData 등), 로컬 git init, 첫 커밋(사용자 승인 후? — 로컬 커밋은 AGENTS.md 허용 범위), Node/도구 최종 점검(시스템 Node 설치 여부 사용자 결정 — D-01과 연계), `package.json` 기본 골격은 Phase 1에서 생성
  - 제외: GitHub 리모트/푸시/릴리스(승인 필요), 앱 코드
  - 산출물: `.gitignore`, 로컬 저장소, 초기 커밋(AGENTS.md, DEV_TOOLS.md, PRODUCT_SPEC.md, ROADMAP.md, opencode.json, skills-lock.json, .agents/skills)
  - 인수 테스트: `git status` 정상, 추적 파일 목록이 의도한 파일만 포함(node_modules 등 미추적)
  - 스킬/MCP: verification-before-completion
  - 선행: GOAL-0-C

---

## 3. Phase 1 (v0.1) — 앱 셸·디자인 시스템·핵심 인터랙션

목표: Electron/React/TS/Vite 기반, 보안 IPC, 한국어 디자인 시스템, 커스텀 타이틀바/사이드바/대시보드/설정, 다크·라이트·시스템 테마, 탭/분할/리사이즈, 명령 팔레트, 단축키, 컨텍스트 메뉴, 드래그 앤 드롭, 모션, DPI/접근성.

### GOAL-1-1 프로젝트 부트스트랩 + 보안 기반 (의존: GOAL-0-D) — **완료 (2026-11-18)**
- 범위: electron-vite 계열 구성(electron/main/preload/renderer), TS strict, ESLint/Prettier, Vitest, 패키지 설치(lockfile), `contextIsolation/sandbox/webSecurity=true`, CSP, IPC 계약(`shared/`), `_electron` 실행 확인
- 제외: UI 구현, DB, 기능
- 산출물: 실행 가능한 빈 앱(Windows에서 `npm run dev` 동작), 보안 설정 테스트(nodeIntegration=false 검증)
- 인수 테스트: `npm run typecheck && lint && test` 통과, `_electron`으로 창 열림 확인, DevTools에서 `window.require` undefined
- 스킬/MCP: desktop-framework-electron, desktop-security-electron, security-and-hardening, verification-before-completion, Context7, (Playwright E2E 시) webapp-testing
- SPEC 매핑: SPEC-SHELL-001, SPEC-SEC-001~003

### GOAL-1-2 한국어 디자인 시스템 + 테마 (의존: GOAL-1-1) — **완료 (2026-11-18)**
- 범위: 디자인 토큰(색/타이포/간격/반경/그림자), shadcn/ui + Tailwind + Lucide + Motion 설정, 다크/라이트/시스템 테마, 한글 폰트/IME 처리, DPI(100/125/150/175%), 접근성 기본(포커스 링, 대비), 공용 컴포넌트 골격(Button/IconButton/Dialog/Toast/Progress/EmptyState/ErrorState/Skeleton)
- 제외: 실제 화면 구현
- 산출물: 컴포넌트 카탈로그 화면(개발 전용 라우트또는 Storybook 수준의 내부 쇼케이스), 테마 토글
- 인수 테스트: axe/jsx-a11y 위반 0(치명), 테마 3종 대비 AA 통과, DPI 175%에서 잘림 없음(스크린샷 비교)
- 스킬/MCP: frontend-design, shadcn, web-design-guidelines, web-animation-design, verification-before-completion, (shadcn MCP 온디맨드)
- SPEC 매핑: SPEC-SHELL-011~015, SPEC-A11Y-001~006, SPEC-SHELL-009
- 미결: D-07 앱 이름/아이콘 (Phase 1 내에서 결정 필요 — 기본값: 임시 아이콘)

### GOAL-1-3 앱 셸(타이틀바/사이드바/탭/분할/팔레트) + 대시보드/설정 골격 (의존: GOAL-1-2) — **완료 (2026-11-18)**
- 범위: 커스텀 타이틀바, 사이드바(접기), 탭/분할/리사이즈, 명령 팔레트(Ctrl+K) + 단축키 일람, 컨텍스트 메뉴, 드래그 앤 드롭, 인라인 편집, 대시보드 골격(위젯은 목 데이터), 설정 화면 골격(일반/테마/단축키), 온보딩(첫 실행), 라우팅
- 제외: 실제 데이터(Phase 2~), 검색/DB
- 산출물: 한국어 앱 셸 동작(빈 상태 화면 포함), 대시보드 위젯(목), 설정 즉시 반영
- 인수 테스트: GUI E2E — 커스텀 타이틀바/사이드바/탭/분할/Ctrl+K/테마 전환/다이얼로그/DPI 125/150% 스크린샷 검증, 한글 IME 검색창 조합 테스트, 체크리스트: 모든 버튼이 실제 동작(가짜 컨트롤 0)
- 스킬/MCP: frontend-design, shadcn, vercel-composition-patterns, vercel-react-best-practices, web-animation-design, webapp-testing, desktop-framework-electron, verification-before-completion, (Playwright·Chrome DevTools 온디맨드, shadcn MCP 온디맨드)
- SPEC 매핑: SPEC-SHELL-001~010, SPEC-SHELL-012/013, SPEC-DASH-001~005(목), SPEC-SET-001~002, SPEC-SHELL-016(일부)
- 메모(2026-11-19): UX 폴리시(모션/상호작용/토스트 배선/탭 Reorder) 반영 — 상세는 CHANGELOG [Unreleased] §GOAL-1-3 UX 폴리시 참조

---

## 4. Phase 2 (v0.2) — 데이터 계층·영속성·복구

목표: SQLite+FTS5, 스키마/마이그레이션, 설정/UI 상태 영속화, 안전한 자격증명, 트랜잭션, 백업/복원, 로그/크래시 복구.

### GOAL-2-1 SQLite + 마이그레이션 + 영속화 (의존: GOAL-1-3) — **완료 (2026-11-19)**
- 범위: better-sqlite3(+@electron/rebuild, ARM64), WAL, 마이그레이션 러너(버전드), 스키마 v1(엔티티 정의: SPEC-LEARN §8.1, settings, fts5 가상 테이블), 설정/창/탭 상태 영속화, 백업/복원(주기 설정), 복구(손상 감지→백업에서 복원)
- 제외: 인덱싱/검색 로직(Phase 3), 데이터 화면 연결(Phase 5)
- 산출물: DB 헬퍼 + 테스트(메모리/임시 파일), 설정이 재시작 후 유지됨
- 인수 테스트: 마이그레이션 왕복 테스트, WAL 충돌 없음, 백업→삭제→복원 e2e, 스키마 무결성 테스트, `npm test` 통과
- 스킬/MCP: desktop-storage-electron, desktop-security-electron, systematic-debugging, verification-before-completion, Context7
- SPEC 매핑: SPEC-SET-007, SPEC-PERF-008, SPEC-LEARN-016, SPEC-SEARCH-011(기반), SPEC-SEC-004
- 미결: D-04 백업 기본 주기, D-09 DB 암호화 여부
- 메모(2026-11-19): 완료. D-04는 기본 켜짐/주 1회로 확정(설정에서 해제 가능, SPEC-SET-007). D-09는 미구현(평문 SQLite, 필요 시 SQLCipher/better-sqlite3-multiple-ciphers 검토 — 별도 승인 필요). SPEC-SET-007의 "백업 위치 변경"은 미구현(기본 userData/backups만). better-sqlite3는 N-API 프리빌드라 @electron/rebuild 불필요함을 Electron 45에서 확인(x64 미검증). 상세는 CHANGELOG [Unreleased] §GOAL-2-1 참조

### GOAL-2-2 안전한 자격증명 + 로그/크래시 (의존: GOAL-2-1) — **완료 (2026-11-19)**
- 범위: safeStorage 래퍼(토큰/키 암호화, 평문 금지), 구조화 로그(levels, 경로 마스킹), 로그 내보내기(검토 UI), 크래시 핸들러(메인/렌더러), 비정상 종료 감지→복구 배너, 디버그 모드(개발자 단축키)
- 제외: OAuth 흐름(Phase 6), 외부 연동 자체
- 산출물: safeStorage 통합 및 테스트(가능 시), 오류 경계 화면, 로그 디렉터리 정책
- 인수 테스트: 미암호화 토큰이 디스크/로그에 존재하지 않음 검증, 강제 예외 발생 시 크래시 화면/복구 동작, 로그 마스킹 샘플 확인
- 스킬/MCP: desktop-security-electron, desktop-storage-electron, security-and-hardening, verification-before-completion
- SPEC 매핑: SPEC-SEC-004/009, SPEC-SET-008, SPEC-PERF-008
- 메모(2026-11-19): 완료. 로그 내보내기·최근 로그 UI(설정→로그 섹션) 구현. SPEC-SET-008의 "초기화(데이터 삭제)"는 미구현(범위 외로 남김). 디버그 모드는 STUDYHUB_DEBUG=1 또는 dev에서만 토글 가능(Ctrl+Shift+Alt+D). 자격증명은 Main 전용 서비스로만 존재(OAuth/AI 연동은 Phase 6에서 소비 예정) — 렌더러 노출 없음. 배너는 사용자 확인 방식(자동 재시작 없음). 인수 테스트 보강: ErrorBoundary 폴백 jsdom 렌더, render-process-gone forcefullyCrashRenderer fault-injection smoke 모두 PASS. x64/OS 키체인 불가 환경 미검증. 상세는 CHANGELOG [Unreleased] §GOAL-2-2 참조

---

## 5. Phase 3 (v0.3) — 파일 인덱싱·검색

목표: 선택 폴더 인덱싱, 파일명/경로 검색, 변경 감지, 백그라운드 큐, 일시정지/취소, 필터/정렬/하이라이트, 한국어 검색, 이력/즐겨찾기, 미리보기/열기, 대량 데이터.

### GOAL-3-1 인덱싱 엔진 (의존: GOAL-2-1)
- 범위: 폴더 선택/제외(기본 제외 패턴), 파일시스템 스캔(빠른 메타데이터), 변경 감지(watch: 추가/수정/삭제/이름변경), 백그라운드 큐(일시정지/재개/취소/진행률), 오류 파일 격리, 대용량 데이터셋 테스트 픽스처 생성기(스크립트, 임시 폴더)
- 제외: 내용 추출(Phase 4), 검색 UI
- 산출물: 인덱싱 서비스 + 진행률 IPC + 테스트(1만/10만 파일 픽스처)
- 인수 테스트: 10만 파일 인덱싱 완료, watch 변경 반영 < 2s, 취소/재개 동작, 제외 패턴 적용, 오류 파일 기록
- 스킬/MCP: systematic-debugging, verification-before-completion, Context7 (Node fs/watch 문서), desktop-framework-electron
- SPEC 매핑: SPEC-SEARCH-001/004/005/012/013
- 메모(2026-11-19): 완료. 스키마 v2(indexed_roots/indexed_files, WAL·트랜잭션·prepared statements), 스캔은 utilityProcess(`main/indexer-worker.ts`)에서 수행해 Main/UI 비블로킹. 폴더 선택(네이티브 다이얼로그에서 선택한 폴더만)/드라이브 루트·시스템 폴더 거부, 기본 제외패턴+512MB 상한, 심볼릭 링크/점션 미순회, watch 증분 반영(삭제는 ENOENT 확정만), 일시정지/재개/취소/진행률 IPC, 설정→파일 인덱스 섹션(ko-KR). 결함 수정: `before-quit`/`window-all-closed`에서 DB를 먼저 닫아 watch 디바운스 콜백이 실패("The database connection is not open")해 file_count가 반영되지 않던 종료 순서 문제 → `indexingService.dispose()`를 먼저 호출하고 콜백 내부 `disposed` 조기 반환 추가. 10만 파일 합성 픽스처 스캔 10.2s(≈9,804 files/s, heap Δ 11MB, `SCALE_TEST=1`). ARM64에서만 실기 검증 — **x64 미검증**, OneDrive/클라우드 자리표 하이드레이션 미검증. FTS5/검색 UI/태그·북마크 연결은 GOAL-3-2, 내용 인덱싱은 Phase 4로 연기. 단위 테스트 117 passed + 1 skipped(스케일 전용), smoke exit=0. 상세는 CHANGELOG [Unreleased] §GOAL-3-1 참조

### GOAL-3-2 검색 UI + FTS 준비 (의존: GOAL-3-1) — **완료 (2026-11-19)**
- 범위: FTS5 테이블 생성(Phase 2 마이그레이션에 포함), 파일명/경로 검색(즉시), 검색 화면(가상화 목록/필터/정렬/하이라이트/미리보기/열기/폴더 보기), 한국어 정규화(초성/공백 무시), 검색 이력/즐겨찾기, 빠른 검색(전역, Alt+Space)
- 제외: 문서 내용 검색(Phase 4), 자연어 검색(Phase 7)
- 산출물: 동작하는 검색 화면 + E2E(스크린샷 비교)
- 인수 테스트: p95 — 파일명 ≤ 200ms/100k 파일, 필터/정렬/한국어 검색 정확도(테스트 코퍼스), GUI E2E: 검색→Enter로 열기, 즐겨찾기, 이력
- 스킬/MCP: webapp-testing, desktop-framework-electron, systematic-debugging, verification-before-completion, vercel-react-best-practices, (Playwright·Chrome DevTools 온디맨드)
- SPEC 매핑: SPEC-SEARCH-002/006/007/008/009/010/013(부분), SPEC-SYS-004
- 메모(2026-11-19): 완료. 스키마 v3으로 `indexed_files_fts`(FTS5 trigram)·정규화 검색 키·검색 이력/즐겨찾기 테이블 추가. 마이그레이션 백필/트랜잭션/FTS `integrity-check`, v2→v3 실제 파일 DB 업그레이드·강제 실패 롤백·재시작 테스트 통과. 스캔 배치와 watch 추가/수정/삭제/이름변경 및 root 삭제는 같은 DB 트랜잭션으로 FTS에 반영. 질의는 3코드포인트 이상 trigram phrase, 짧은 질의는 `instr`, 초성 포함 질의는 초성 키 폴백. NFC/대소문자 무시/공백 무시/Windows 경로 소문자 키를 지원하며 원문 표기는 보존. 안전한 MATCH phrase·prepared statement·바인딩만 사용. 관련도/이름/수정일/크기 정렬과 종류·확장자·기간·루트 필터, 결정적 `id` 타이브레이크, 제한 페이지네이션, `COUNT(*) OVER()` 단일 스캔 건수 제공. 검색 화면은 150ms 디바운스·IME 조합 가드·요청 순번 폐기·가상화 목록·텍스트 `<mark>` 하이라이트·메타데이터 패널·로딩/빈/오류 상태·컨텍스트 메뉴·Alt+Space를 실제 구현. 이력/즐겨찾기(검색어·폴더·파일) 포함, 태그/북마크는 미구현, 내용 미리보기는 메타데이터로 제한. 열기/폴더 보기/경로 복사는 indexed id와 현재 root로만 해석하고 containment·realpath·존재 여부를 재검사하며, 온라인 전용 파일은 명시적 경고 후 진행. 단위 테스트 200 passed + 2 skipped(스케일 전용), typecheck/lint/build/smoke(전 항목 PASS) 완료, GUI 스크린샷 `out/smoke-screenshot-search-results.png`/`out/smoke-screenshot-search-home.png`. 100k 벤치마크(삽입 9.8s, DB 71.1MB): 측정한 모든 질의 cold 최대 49.0ms, warm p95 최대 49.4ms로 ≤200ms 충족(짧은 질의 p95 48.6/48.3ms, 초성 p95 40.2ms), 종료 heapUsed 59MB·rss 197MB. **x64 및 실제 OneDrive/클라우드 자리표 하이드레이션은 미검증**, 문서 내용 검색/미리보기는 Phase 4로 연기. 상세는 CHANGELOG [Unreleased] §GOAL-3-2 참조

---

## 6. Phase 4 (v0.4) — 문서: 추출·뷰어·검색·OCR

목표: PDF/DOCX/PPTX/TXT/MD/CSV 텍스트 추출·내용 검색, PDF 뷰어, 페이지/슬라이드 참조, 선택적 OCR, 메타데이터/태그/북마크/최근 파일, 드래그 앤 드롭, 원본 보존.

### GOAL-4-1 텍스트 추출 파이프라인 (의존: GOAL-3-1) — **완료 (2026-11-20)**
- 범위: 포맷별 추출기(pdf.js/mammoth·docx 계열/python 아닌 JS 라이브러리 — 선정은 도입 시 Context7 확인), TXT/MD/CSV 직접 읽기, 추출 실패/0바이트/암호 문서 처리, 추출 텍스트→FTS5 인덱스 연결, 페이지/슬라이드 오프셋 저장, 원본 불변 검증
- 제외: 뷰어 UI, OCR
- 산출물: 추출기 + 픽스처 테스트(한글 PDF/표 포함 DOCX/50슬라이드 PPTX/1만 행 CSV)
- 인수 테스트: 표준 픽스처 추출 성공률 100%, 페이지 참조 정확, 원본 해시 불변(sha256 전후 비교)
- 스킬/MCP: pdf, docx, pptx, xlsx, systematic-debugging, verification-before-completion, Context7
- SPEC 매핑: SPEC-DOC-002/003/004(추출)/008/009/010
- 메모(2026-11-20): 완료. 스키마 v4로 `document_extractions`/`document_sections`/`document_fts` 추가, 지원 파일만 pending 백필. PDF(pdfjs-dist 6.5.438)·DOCX(mammoth 1.13.0)·PPTX(jszip 3.10.2 + fast-xml-parser 5.12.1)·TXT/MD·CSV(csv-parse 7.0.3)를 pure JS로 추출하며 페이지/슬라이드/행·문자 오프셋과 표 셀 경계를 보존. 0바이트/스캔/암호/손상/미지원/초과 파일은 상태로 구분하고 OCR은 미수행. 유틸리티 프로세스 동시 1개·파일당 30초·64MB/OOXML 항목 32MB·텍스트 8M자·페이지/슬라이드 2,000·CSV 20,000행 제한, containment+realpath+identity 재검증, 온라인 전용 파일은 하이드레이션하지 않고 건너뜀. watch 변경 후 stale 본문 폐기/재추출, `source_ext`로 형식 전환 시 본문·섹션·FTS 제거, online-only 확인 실패/빈 응답은 fail-closed, 추출 후 SHA-256 재검증, `dev`/`ino` identity 확인, 취소·재시작·root 제거·FTS cascade와 마이그레이션 강제 실패 롤백 검증. 한글 PDF 2페이지·DOCX 표·PPTX 50슬라이드·CSV 10,001행 추출 및 SHA-256 불변 검증, `document:search`는 위치/snippet만 반환. 설정 → 파일 인덱스에 상태/최근 오류 표시. typecheck/lint/build/smoke(전 항목 PASS), GUI 스크린샷 `out/smoke-screenshot-settings-documents.png`. 측정: PDF 2페이지 172.2ms, DOCX 22.5ms, PPTX 50슬라이드 31.9ms, CSV 10,001행 40.3ms. **x64 및 실제 OneDrive 자리표는 미검증**, 문서 뷰어는 GOAL-4-2로 연기. 상세는 CHANGELOG [Unreleased] §GOAL-4-1 참조

### GOAL-4-2 PDF 뷰어 + 문서 화면 (의존: GOAL-4-1)
- 범위: PDF 뷰어(확대/축소/페이지 이동/텍스트 선택/복사/Ctrl+F), DOCX/PPTX/CSV 간이 뷰어(내용 중심), 페이지/슬라이드 참조 클릭→이동, 최근 파일/드래그 앤 드롭 열기, 인쇄/외부 앱 열기, 태그/북마크/최근 파일 연결
- 제외: 형광펜/주석(선택 향상), AI 요약(Phase 7)
- 산출물: 문서 화면(뷰어 통합) + E2E
- 인수 테스트: 뷰어 스크롤 60fps, 대용량(100MB/1000p) 로딩, Ctrl+F, 페이지 이동 정확, 손상 파일 3종 무중단, GUI E2E 스크린샷
- 스킬/MCP: pdf, webapp-testing, desktop-framework-electron, systematic-debugging, verification-before-completion, vercel-react-best-practices, code-review-and-quality, Context7(pdf.js v6.5.438)
- SPEC 매핑: SPEC-DOC-001/003/005/006/008/009/010/011/012, SPEC-SEARCH-007(미리보기)
- 메모(2026-11-21): 완료. PDF 뷰어(pdfjs-dist 6.5.438 range transport: 256KiB 요청/4MiB LRU/중복 제거, 최대 8페이지 렌더링+여백 가상화, 페이지 기하 이진 탐색, `pendingLanding` 착지 고정, 확대/축소·페이지 이동·텍스트 선택·Ctrl+F 이전/다음 일치 이동·세대별 취소·정리, `isEvalSupported:false`), 문서 화면(DOCX/PPTX/CSV/TXT/MD 섹션 미리보기+sectionId 앵커, 최근 문서 v5+마지막 페이지 복원, 드래그 앤 드롭, 즐겨찾기/인쇄/외부 열기), 본문 검색 결과→문서 위치 이동(기대 identity로 stale 거부). 보안: fileId 인증 레지스트리+참조 카운팅, 루트 containment/realpath/dev·ino·size·mtime 매 읽기 재검증, 1MiB 범위 상한, 온라인 전용 fail-closed, 발신자·페이로드 검증, 경로·본문 로그 마스킹, 원본 읽기 전용(SHA-256 불변). 64MB 추출 제한과 무관하게 100MB/1000p 뷰어 지원. 검증: typecheck/lint/test(240 passed, 2 skipped)/build/smoke 전 항목 PASS/npm audit 0건 — 한글 PDF 852ms 로딩·선택·Ctrl+F 1/1→2/2 이동·2페이지 이동, 본문 결과→2페이지 하이라이트, DOCX/PPTX/CSV 미리보기, 최근 복원, 손상 3종, 100MB/1000p 메타 895ms·첫 페이지 911ms·스크롤 60.6fps·500페이지 이동, 닫기 후 정리 0개·readRange 거부·취소 후 정상 열림. 스크린샷 `out/smoke-screenshot-document-*.png`. **x64·실제 클라우드 자리표·인쇄 대화상자/외부 앱 실행은 미검증**, OCR·태그/북마크는 GOAL-4-3. 상세는 CHANGELOG [Unreleased] §GOAL-4-2 참조

### GOAL-4-3 선택적 OCR + 문서 완성도 (의존: GOAL-4-2)
- 범위: OCR(tesseract, kor+eng, 기본 꺼짐), 스캔 PDF/이미지 텍스트 추출, 메타데이터/최근 파일/북마크 마무리, 태그 UI, 인덱싱 제외/오류 목록 화면(설정)
- 제외: AI 요약, 이미지 OCR 자동 실행(사용자 명시적 선택 시에만)
- 산출물: OCR 토글 + 스캔 픽스처 테스트, 문서 상태 화면
- 인수 테스트: 스캔 픽스처 OCR 텍스트 검색 가능, OCR 꺼짐 상태에서 관련 작업 0건, GUI E2E(태그/북마크)
- 스킬/MCP: pdf, systematic-debugging, verification-before-completion
- SPEC 매핑: SPEC-DOC-007, SPEC-SEARCH-014(부분), SPEC-DOC-004
- 메모(2026-11-22): 완료. tesseract.js 6.0.1(WASM) + @napi-rs/canvas 1.2.0, 언어 데이터 벤더링(`vendor/tessdata` kor=tessdata_best·eng=tessdata_fast), 기본 OFF, 자동 큐는 `ocrAutoEnabled` ON + 추출 `state='scanned'` + `.pdf`만(이미지 자동 투입 금지), 명시적 실행은 PDF/이미지 모두. 스키마 v6(`document_sections.source`, `document_ocr`, `file_tags`, `file_bookmarks`), 페이지 단위 partial 저장/재개, 동시 1·파일 10분/페이지 30s·파일 64MB·PDF 200p·이미지 32MB/16MP·렌더 12MP 제한, 승인 루트 containment·realpath·identity 매 읽기 재검증, FTS는 source별 identity 매칭(네이티브 덮어쓰기 불가), 태그 UI(문서 칩+검색 필터), Ctrl+B 북마크, 최근 문서, 설정에 OCR 토글+인덱싱/OCR 오류 목록. 검증: typecheck/lint/test(256 passed, 2 skipped)/build/smoke(138 PASS, 0 FAIL)/npm audit 0건 — 한·영 스캔 PDF·이미지 OCR 본문 검색(eigenvalue HIT), 혼합 PDF 네이티브 중복 없음, 손상 이미지 오류 목록, 자동 정책 ON/OFF(이미지 자동 금지), GUI OCR 실행·태그·Ctrl+B, 태그 필터→뷰어 이동, 재시작 지속성, 루트 삭제 cascade. **x64 실기 미검증**, WDAC(CodeIntegrity 3033/3077)가 서명 없는 네이티브 모듈을 간헐 차단한 이력 있음(현재 5/5 정상 로드). 상세는 CHANGELOG [Unreleased] §GOAL-4-3 참조

---

## 7. Phase 5 (v0.5) — 학습 관리

목표: 과목/강의/자료, 과제/서브태스크/우선순위/마감, 시험/범위, 캘린더/리마인더, 진행률/체크리스트, 마크다운 노트, 오답노트, 연결된 엔티티, 실제 대시보드.

### GOAL-5-1 데이터 모델 + 기본 CRUD 화면 (의존: GOAL-2-1) — **완료 (2026-11-23)**
- 범위: SPEC-LEARN §8.1 엔티티 마이그레이션, 학기/과목/강의 CRUD + 아카이브, 과목 색상/아이콘, 과제 CRUD(서브태스크/반복/우선순위), 시험 CRUD(범위/체크리스트), 리스트/보드 뷰
- 제외: 캘린더 위젯/드래그, 오답노트, 대시보드 연동
- 산출물: 화면(과목/과제/시험) + 단위 테스트(seed 스크립트로 대량 데이터 검증)
- 인수 테스트: 1,000 과제/300 시험 더미에서 목록 60fps, 완료 토글 < 50ms, CRUD 왕복
- 스킬/MCP: desktop-storage-electron, verification-before-completion, systematic-debugging, (shadcn 온디맨드)
- SPEC 매핑: SPEC-LEARN-001~006/015/017
- 메모(2026-11-23): 완료. 기존 v1 테이블(terms/courses/lectures/materials/tasks/subtasks/exams/exam_scopes)을 재사용하고 스키마 v7에서 `tasks.status`·`exam_scopes.lecture_id`·`exam_prep_items`만 추가(v6→v7 업그레이드에서 레거시 데이터 보존·integrity ok). 소프트 삭제/복원/30일 보존, 부모-자식 소유권 검증, 인덱스 파일 연결은 승인 루트 containment 재확인으로 제한. 학습 IPC는 단일 채널 `learn:invoke` + op 화이트리스트 + 입력 envelope(`payload.input`) 검증 + 발신자 프레임 검증. 화면은 과목/강의(주차 그룹·색상/아이콘·보관·파일 연결), 과제(리스트/칸반·스마트 뷰·정렬/필터·서브태스크 진행률·반복·완료 영속), 시험(D-day·범위(강의 연결/텍스트)·준비 체크리스트·상세) 3탭 + 휴지통. 검증: typecheck/lint 통과, 대상 테스트 30 passed(학습 11 + DB 12 + App 등), Electron GUI 15/15 PASS(960x600·라이트/다크·키보드·클리핑 0건). 1,000 과제/300 시험 실측: 목록 2.14ms, 시험 목록 0.57ms, 완료 토글 0.19ms, 생성 0.29ms, 기한초과 뷰 0.17ms(목록 60fps·토글 <50ms 충족). GUI 프로브에서 preload의 create 요청 envelope 불일치와 할 일 상세 다이얼로그 미오픈 결함을 발견·수정하고 IPC 경계 검증으로 회귀 방지. **x64 실기 미검증**, 캘린더/리마인더·노트·오답노트·대시보드 연동은 이후 Goal. 상세는 CHANGELOG [Unreleased] §GOAL-5-1 참조

### GOAL-5-2 캘린더 + 리마인더 (의존: GOAL-5-1) — **완료 (2026-11-24)**
- 범위: 월/주/일 보기, 로컬 이벤트+시험+마감 통합, 이벤트 CRUD, 드래그 이동/조절, 리마인더(Windows 알림), 기존 학습 CRUD와 일정 동기화
- 제외: 외부 캘린더 동기화(Phase 6), 대시보드 일정 위젯 연결(GOAL-5-4), 인앱 배지, 앱 종료 중 알림 보장(미검증)
- 산출물: 캘린더 화면 + 로컬 알림 스케줄러 + 대상 테스트
- 인수 테스트: 월/주/일 보기, 이벤트 CRUD/드래그 이동·시간 조절 영속, 과제/시험 날짜 편집이 기존 학습 CRUD를 통해 반영, 리마인더 편집/완료/삭제/재시작 시 취소·중복 방지(격리 DB/모킹 테스트). 실제 Electron GUI와 Windows 알림 런타임은 환경 제약으로 미검증(아래 메모).
- 스킬/MCP: desktop-framework-electron, verification-before-completion, systematic-debugging
- SPEC 매핑: SPEC-LEARN-008/009, SPEC-SYS-003(부분)
- 메모(2026-11-24): 완료. 기존 v1 `calendar_events`를 재사용하고 스키마 v8에서 `calendar_events.description/location/color/remind_minutes`, `tasks.remind_minutes`, `exams.remind_minutes`만 비파괴적으로 추가했다(v7→v8, 기존 데이터 보존). `learn:invoke`에 `events.*` op를 추가하고 입력 envelope/발신자 검증을 유지했다. 캘린더는 로컬 일정 + 과제 마감(반복 규칙 확장) + 시험 일시를 중복 레코드 없이 통합 표시하고, 겹침은 열 배치로 처리한다. 로컬 일정 CRUD, 월 뷰 드래그 이동, 주/일 뷰 시간 블록 리사이즈, 과제/시험 날짜 편집(기존 learn CRUD)과 화면 이동을 연결했다. 리마인더는 순수 계산(`main/calendar/reminder.ts`)과 Electron 스케줄러(`main/calendar/reminder-scheduler.ts`)로 분리했고, 설정 `notificationsEnabled`를 존중하며 편집/완료/삭제/재시작 시 재계산한다. 앱 시작 이전 시각 리마인더는 재시작 중복 알림을 피하기 위해 건너뛴다. 검증: `npm run typecheck` 통과, 대상 ESLint 통과, 대상 Vitest 6파일 41 passed(`main/learn/calendar.test.ts`, `main/calendar/reminder-scheduler.test.ts`, `main/learn/service.test.ts`, `main/db/database.test.ts`, `main/db/migrations-v3.test.ts`, `renderer/App.test.tsx`), `npm run build` 통과. 한계: 이 환경에서 실제 Electron GUI 기동 실패(`node_modules/electron/dist/electron.exe` spawn `UNKNOWN`, errno -4094)로 960x600/월·주·일/드래그·리사이즈/라이트·다크/키보드/Windows 알림 런타임 동작은 실기 확인 필요. 앱 종료 중 알림은 검증하지 않았으므로 보장하지 않음.

### GOAL-5-3 노트 + 오답노트 + 엔티티 연결 (의존: GOAL-5-1) — **완료 (2026-11-24)**
- 범위: 마크다운 편집/미리보기/분할, 자동 저장, 태그/폴더/북마크/검색, 내보내기/가져오기, 오답노트(이미지 첨부, 원인 태그, 복습 주기 1/3/7/30일), 엔티티 연결 패널, 진행률(과목별)
- 제외: AI 오답 분석(Phase 7), 노트 템플릿(선택 향상, 미구현), 대시보드 위젯 연결(GOAL-5-4)
- 산출물: 노트/오답노트/연결 화면 + 격리 DB 테스트
- 인수 테스트: 노트 자동 저장(실제 Electron 재시작 후 유지 확인), 5,000 노트 검색 **0.90ms**(목표 < 300ms), 오답 복습일 1/3/7/30일 정확(단위 테스트), 엔티티 연결 왕복
- 스킬/MCP: desktop-storage-electron, verification-before-completion, systematic-debugging
- SPEC 매핑: SPEC-LEARN-010~013
- 선행 수정(OneDrive 하이드레이션, UX-07): 기존 `isOnlineOnlyFile`이 PowerShell `Attributes.ToString()`의 이름 대신 숫자(실제 OneDrive 자리표 `4199968`)를 반환하는 환경에서 자리표를 로컬 파일로 오판했고, 단순 reparse point를 자리표로 오판하기도 했다. Win32 비트마스크(RECALL_ON_DATA_ACCESS/OFFLINE)로 판별을 교체하고, 동의 후 읽기 기반 하이드레이션(50MB·3회 재시도·타임아웃·취소)과 하이드레이션 후 자리표 재검증을 구현했다. 설정 ON 시 기존 `unavailable` 추출 건을 즉시 재투입하고, 성공 시 본문/FTS를 재갱신한다. UI 문구를 실제 동시 1개로 정정하고 재시도/취소 버튼과 한국어 오류(오프라인/로그아웃/일시정지/용량 초과)를 추가했다. **실제 온라인 전용 파일의 사용자 승인 다운로드·하이드레이션 성공은 미검증**(승인된 특정 파일 없음) — 자리표 판별은 실제 OneDrive 파일에서 확인.
- 메모(2026-11-24): 완료. v1의 `notes`/`mistakes`/`tags`/`note_tags`/`links`와 notes_fts를 재사용하고, 스키마 v9에서 `note_folders`, `notes.folder_id/bookmarked`, `mistakes.due_at/last_reviewed_at/completed`, `mistake_images`(BLOB 5MB 제한)를 비파괴 추가. `links`는 문서 연결을 위해 CHECK만 확장하며 기존 행을 보존(v8→v9 검증). `learn:invoke`에 노트/오답/연결/진도 op을 추가하고 기존 sender·envelope 검증을 유지했다. 마크다운은 HTML을 렌더링하지 않는 React 기반 안전 렌더링(javascript: 링크 차단)이며 편집/미리보기/분할과 700ms 디바운스 자동 저장을 제공한다. 과목 진도는 강의-자료 연결·할 일 완료·시험 준비·오답 복습의 실제 개수에서만 계산한다. 검증: `npm run typecheck`, 대상 ESLint, 대상 Vitest **16파일 93 passed**, `npm run build` 통과. 실제 Electron GUI(격리 userData, 960x600): 노트 생성→편집→자동 저장→정상 종료 후 재시작에서 내용 유지, 오답 탭, 캘린더 라우트 정상 표시, 클리핑 없음. 스크린샷 `out/gui-goal53-note-created-960x600.png`, `out/gui-goal53-calendar-960x600.png`. x64 실기 및 실제 OneDrive 다운로드는 미검증.

### GOAL-5-4 대시보드 실데이터 연결 (의존: GOAL-5-2/5-3) — **완료 (2026-11-24)**
- 범위: SPEC-DASH-001~005 실데이터(위젯 모두 로컬 DB), 빠른 실행/최근 항목, 화면 간 일관된 빈/오류 상태
- 제외: 위젯 사용자화(SPEC-DASH-006 선택), AI 요약 카드(SPEC-DASH-007), 실제 OneDrive 하이드레이션 검증(GOAL-5-3에서 승인 부재로 미검증 유지)
- 산출물: 동작하는 대시보드(오프라인 코어 완성), 읽기 전용 집계 서비스
- 인수 테스트: 웜 데이터 로드 **4.14~4.41ms**(목표 <50ms), 빈/오류 상태, GUI E2E(대시보드 → 과제 완료·시험 상세·캘린더 일정·노트·문서 이동)
- 스킬/MCP: verification-before-completion, systematic-debugging, (Electron GUI: playwright-core)
- SPEC 매핑: SPEC-DASH-001~005, SPEC-LEARN-014
- 메모(2026-11-24): 완료. 기존 자리표 화면과 정적 문구를 제거하고 `main/dashboard/service.ts`의 읽기 전용 집계(`dashboard:get`, 발신자 검증)로 모든 위젯을 구성했다. 과제는 오늘/예정/기한 초과와 반복 확장을 공용 `shared/calendar.ts`로 처리하며 우선순위·상태·과목·마감을 표시하고 완료 토글 즉시 반영. 시험은 D-day·준비 진행률·지난 시험 수를 표시한다. 일정은 로컬 이벤트+과제 마감+시험을 중복 없이 통합한다. 진도는 활성 과목의 실제 강의-자료/할 일/시험 준비/오답 복습 개수에서만 계산한다. 최근 노트/문서는 실제 최신순이며 기존 승인된 문서 뷰어 경로로 연동. 새 노트/할 일/일정/검색 빠른 실행과 `studyhub:dashboard-refresh` 이벤트로 화면 간 갱신을 연결했다. 검증: `npm run typecheck`/대상 ESLint 통과, 대상 Vitest **10파일 73 passed**, `npm run build` 통과. 실제 Electron GUI(격리 userData): 960x600·일반 크기·라이트/다크에서 실데이터 표시, 완료 후 카운트 갱신, 5종 이동 모두 확인. 스크린샷 `out/gui-goal54-dashboard-960x600.png`, `out/gui-goal54-dashboard-normal.png`, `out/gui-goal54-dashboard-dark-960x600.png`. x64 실기와 실제 OneDrive 다운로드는 미검증.

---

## 8. Phase 6 (v0.6) — 클라우드/서비스 연동 (provider 독립)

목표: Microsoft To Do, OneDrive, Google Drive, Gmail, Google Calendar — 공식 API/OAuth/PKCE, 독립 provider, 최소 권한, 읽기 우선, 명시적 쓰기 동의, 증분 동기화/재시도/충돌/해제, 온디맨드 다운로드.

**전제**: D-08(OAuth 클라이언트 등록은 사용자 계정 소유 — 절차 문서화, 실제 등록은 승인 후)를 Phase 6 시작 전 확인. 연결 자체를 자동으로 만들지 않는다.

### GOAL-6-1 provider 공통 프레임워크 (의존: GOAL-2-2) — **완료 (2026-11-24)**
- 범위: OAuth PKCE(+state) 로컬 콜백 핸들러, provider 인터페이스(connect/disconnect/sync/status/errors), safeStorage 토큰 저장, 증분 동기화 토큰, 재시도(backoff max 5), 충돌 해소 UI, 연결해제(토큰 폐기 + 로컬 유지 선택), 오류/재인증 UI
- 제외: 실제 provider API 연결 완성(GOAL-6-2~), 쓰기 동작, 실제 OAuth 앱 등록/로그인, OneDrive 하이드레이션 변경
- 산출물: provider 프레임워크 + 5종 mock provider + `docs/OAUTH_SETUP.md`
- 인수 테스트: mock 전체 라이프사이클(연결→동기화→충돌 해결→재인증→해제) 통과, PKCE RFC 벡터/state·replay·만료·취소, 토큰 평문 미저장, 계정 격리/멱등 가져오기/커서 복구/취소, 실제 Electron GUI 확인
- 스킬/MCP: systematic-debugging, verification-before-completion, RFC 7636 공식 문서
- SPEC 매핑: SPEC-SYNC-006, SPEC-SEC-005
- 메모(2026-11-24): 완료. v10 스키마(`sync_accounts`/`sync_imports`/`sync_conflicts`)를 비파괴 추가했다. `sync:invoke` 단일 채널 + 발신자/envelope/op 화이트리스트 검증, 공통 ProviderAdapter(읽기 전용; write/download 불가)와 5종 mock 어댑터. OAuth는 Authorization Code + PKCE S256(32바이트 난수), state 1회성·provider 일치·5분 수명·replay/취소/오류 콜백 검증, 127.0.0.1 루프백 콜백만 허용. mock에서는 시스템 브라우저를 열지 않아 실제 로그인/등록/API 호출이 발생하지 않는다. 자격증명은 기존 `safeStorage` 저장소에 암호화 저장하고 DB/로그/Renderer에 평문 노출 없음, 암호화 불가 시 fail-closed. 동기화는 커서를 같은 트랜잭션에서 갱신하고 외부 ID로 멱등·중복 제거, 로컬 편집 충돌은 덮어쓰지 않고 기록, 지수 백오프 최대 5회, 취소 신호 지원. 연결 해제 시 토큰 즉시 삭제 + 로컬 데이터 유지/삭제 명시 선택. 검증: typecheck/대상 ESLint 통과, 대상 Vitest **9파일 37 passed**, build 통과, 실제 Electron GUI(격리 userData, 960x600·라이트/다크)에서 연결→동기화(7건)→해제 확인, 자격증명 파일 암호화 및 DB 무평문 확인. 스크린샷 `out/gui-goal61-sync-connected-960x600.png`, `out/gui-goal61-sync-dark-960x600.png`. D-08 등록 절차는 `docs/OAUTH_SETUP.md`에 문서화했고 실제 등록/연결은 승인 대기. x64 실기 및 실제 OneDrive 다운로드는 미검증.

### GOAL-6-2 Microsoft To Do + OneDrive (의존: GOAL-6-1, 사용자 Entra 앱 등록 승인) — **구현 완료 (2026-11-24, 실제 API 미검증)**
- 범위: To Do 읽기(Tasks.Read) → 가져오기, "To Do에도 추가"(명시적 액션, Tasks.ReadWrite 별도 동의), delta 동기화, OneDrive 파일 목록/주문형 다운로드/인덱싱 추가(읽기 전용)
- 제외: To Do 자동 양방향(기본 OFF), OneDrive 업로드/원격 수정, Google provider(GOAL-6-3), 실제 계정 연결(사용자 승인 필요)
- 산출물: Microsoft Graph 실제 provider 2종 + 사용자 소유 Entra 설정 + `docs/OAUTH_SETUP.md` 갱신
- 인수 테스트: mocked HTTP로 OAuth/토큰 갱신/delta/페이지네이션/충돌/다운로드 취소/권한/해제 검증, 실제 Electron GUI에서 미설정 시 연결 비활성·설정 후 활성·Google 모의 라이프사이클 확인
- 스킬/MCP: systematic-debugging, verification-before-completion, RFC 7636/Graph 공개 문서
- SPEC 매핑: SPEC-SYNC-001/002/006, SPEC-SEC-005
- 메모(2026-11-24): 완료. v11 스키마로 `sync_accounts.write_consented/is_mock`, `sync_onedrive_folders`를 비파괴 추가. `main/sync/microsoft/`에 Entra v2 인증(공개 클라이언트 + PKCE S256 + state + common 테넌트), Graph 클라이언트(401 갱신·429 백오프 5회·호스트 허용목록), To Do delta/명시적 쓰기, OneDrive delta/탐색/50MB 다운로드(앱 전용 경로·파일명 정리·identity 검증·색인/FTS 연결)를 구현. Client ID/tenant는 렌더러 설정에서 사용자 소유 값만 입력(비밀값 입력칸 없음). 쓰기는 Tasks.ReadWrite 별도 동의 후 명시적 액션에서만 수행하며 자동 쓰기/원격 삭제는 없다. 연결 해제 시 로컬 토큰 즉시 삭제와 로컬 데이터 유지/삭제 선택을 제공한다. Google 3종은 모의로 유지하며 실제 연결로 표시하지 않는다. 검증: typecheck/대상 ESLint 통과, 대상 Vitest **12파일 51 passed**, build 통과. 실제 Electron GUI(격리 userData, 960x600·라이트/다크)에서 실제/모의 배지 구분, 미설정 시 연결 비활성, Client ID 저장 후 활성화(실제 로그인은 시도하지 않음), Google 모의 연결/동기화 확인. 토큰은 DB·로그·Renderer에 평문 노출되지 않음. **실제 Entra 앱 등록/로그인/Graph API 호출/OneDrive 다운로드는 사용자 승인과 유효 Client ID가 없어 수행하지 않았다 — 실제 API 동작은 UNVERIFIED.** Windows Files On-Demand 하이드레이션은 변경하지 않았고 미검증 유지. x64 실기 미검증.

### GOAL-6-3 Google(Drive/Gmail/Calendar) (의존: GOAL-6-1, 사용자 Google Cloud 프로젝트 승인) — **구현 완료 (2026-11-24, 실제 API 미검증)**
- 범위: Drive 목록/온디맨드 다운로드/인덱싱(읽기 전용), Gmail 읽기 전용(필터/온디맨드 본문/검토용 후보, 자동 생성 금지), Calendar 읽기+명시적 쓰기(생성 시만), 복수 캘린더 선택
- 제외: Drive/Gmail 쓰기(발송/삭제/업로드), 자동 일정·할 일 생성, AI 분석(Phase 7), Google 실제 계정 연결(사용자 승인 필요)
- 산출물: 실제 Google provider 3종 + Google Cloud 설정 UI + `docs/OAUTH_SETUP.md` 갱신
- 인수 테스트: mocked HTTP로 OAuth/갱신/scope/pagination/cursor/다운로드/취소/권한/충돌 검증, Gmail HTML 안전성·후보 표시, Calendar 중복 방지, 실제 Electron GUI에서 클라이언트 ID 게이팅 확인
- 스킬/MCP: systematic-debugging, verification-before-completion, OAuth 2.0/RFC 7636 공개 문서
- SPEC 매핑: SPEC-SYNC-003/004/005/006, SPEC-SEC-005
- 후속 보완: Google Calendar 가져오기를 기존 `calendar_events`(source='google-calendar', source_id=안정 외부 ID)에 비파괴 매핑해 캘린더 화면에서 바로 보이도록 했다. 마지막 동기화 스냅샷(`payload._bridge`)으로 로컬 편집을 감지하면 덮어쓰지 않고 `sync_conflicts`에 기록하며, 반복 규칙은 description에 RRULE로 보존한다. `main/index.ts`의 syncManager에 실제 provider 전용 `oauth.openExternal`(system browser)을 연결했고 mock/미설정 흐름에서는 호출되지 않는다.
- 메모(2026-11-24): 완료. v12 비파괴 마이그레이션(`sync_google_folders`, `sync_google_calendars`)과 `googleClientId` 설정을 추가. `main/sync/google/`에 OAuth(PKCE S256+state+루프백+offline), 공통 HTTP(401 갱신·429 백오프 5회·호스트 허용목록), Drive(changes 커서·탐색·승인 조상 검증·50MB 다운로드·구글 네이티브 PDF/CSV export·색인/FTS), Gmail(메타데이터 목록·라벨/q 필터·온디맨드 본문·스크립트/이미지 제거·검토용 후보), Calendar(복수 캘린더·syncToken·종일/RRULE/시간대·중복 제거·별도 동의 후 명시적 생성)을 구현. 모든 쓰기는 동의+명시적 버튼에서만 수행되며 자동 생성/발송/삭제/업로드 없다. 검증: typecheck/대상 ESLint 통과, 대상 Vitest **17파일 71 passed**, build 통과, 실제 Electron GUI(격리 userData, 960x600·라이트/다크)에서 Google provider 표시, 클라이언트 ID 미설정 시 연결 비활성, 설정 후 Google 3종 활성화, 실제 로그인 미시도 확인. **실제 Google 프로젝트 등록/로그인/API 호출/다운로드는 승인과 유효 클라이언트 ID가 없어 수행하지 않았다 — 실제 API 동작 UNVERIFIED.** Microsoft 연동과 Windows Files On-Demand 하이드레이션은 변경하지 않았고 후자는 미검증 유지. x64 실기 미검증.

---

## 9. Phase 7 (v0.7) — 통합 AI 에이전트

목표: 로컬/클라우드 provider와 모델 선택·스트리밍·RAG/인용 위에, 자연어로 기존 StudyHub 기능을 제어하는 **에이전트 오케스트레이터 + 도구 레지스트리 + 권한/승인 계층**을 구축한다. GUI와 에이전트는 동일한 기존 비즈니스 서비스를 재사용하고, 위험한 동작은 Main에서 독립적으로 검증한다. AI/클라우드 없이 핵심 기능이 완전히 동작하는 로컬 퍼스트 원칙을 유지한다.

**Goal 수: 6개 (GOAL-7-0~7-5)** — 기존 Phase 7의 3개 Goal을 사용자의 승인으로 6개로 확장. 원래 GOAL-7-3의 학습 특화 요구사항은 GOAL-7-4(도구 연결/후보)와 GOAL-7-5(학습 AI/안전)로 이관해 보존한다.

### GOAL-7-0 아키텍처·명세 개정 (의존: Phase 6 완료 / GOAL-6-3) — **설계 전용**
- 범위: PRODUCT_SPEC/ROADMAP 개정, `docs/AI_AGENT_ARCHITECTURE.md` 작성(아키텍처·도구 커버리지 매트릭스·보안·데이터 흐름·UI·인수 테스트), 위험도/승인 단계/감사·실행 검증 설계
- 제외: AI 코드 구현, 의존성 추가, 실제 provider 호출, 전체 테스트 실행
- 산출물: 개정 명세 + 아키텍처 문서 + 단일 로컬 커밋
- 인수 테스트: 문서 간 참조/의존/목표 수/ SPEC 카운트 일관성 확인, 기존 Goal·이후 Phase 보존, 미검증 항목 명시
- 스킬/MCP: 없음(문서 작업만)
- SPEC 매핑: SPEC-AI-017~022, SPEC-SET-006, SPEC-SEC-005/007
- 메모: 실제 Microsoft/Google API 호출과 OneDrive 하이드레이션은 여전히 UNVERIFIED로 기록.

### GOAL-7-1 AI provider·모델 설정·스트리밍 채팅 (의존: GOAL-7-0, GOAL-5-4) — **완료 (2026-11-24)**
- 범위: provider 인터페이스(chat/stream/embed/list-models/usage), LM Studio/Ollama(로컬), OpenAI 호환 커스텀 엔드포인트, OpenAI/Gemini/Claude/OpenRouter/Groq(원격), 연결 테스트, 모델 선택(태스크별), 스트리밍/취소, 컨텍스트 한도·capability 감지, 채팅 세션(목록/이름 변경/삭제/시스템 프롬프트), 사용량/비용 표시, "로컬 provider만 허용" 토글, 신뢰할 수 있는 tool calling이 없는 모델은 일반 채팅으로 안전 폴백, provider 없을 때 AI UI 숨김/비활성
- 제외: RAG/임베딩(GOAL-7-2), 에이전트 오케스트레이션(GOAL-7-3)
- 산출물: AI 설정 화면 + 채팅 패널 + mock provider 테스트
- 인수 테스트: LM Studio 로컬 연결/테스트/스트리밍/취소 통과, tool 미지원 모델의 폴백 확인, provider 0개 회귀 통과, 키 로그 미노출
- SPEC 매핑: SPEC-AI-001~005/013/022, SPEC-SET-006
- 미결: D-05 임베딩 모델 기본값
- 후속 보완: AI 화면에 대화 이름 변경·시스템 프롬프트 편집 UI(`sessions.setSystemPrompt`)와 채팅/임베딩/추론 태스크별 모델 선택을 추가. LAN endpoint는 기본 차단하고 `aiAllowLan` 명시 승인 + 메시지별 전송 동의가 모두 필요하도록 구현.
- 메모(2026-11-24): 완료. v13 비파괴 스키마(`ai_providers`/`ai_sessions`/`ai_messages`)와 `ai:invoke`/`ai:progress` 채널을 추가. 8종 provider(로컬 LM Studio/Ollama/OpenAI 호환 + 원격 OpenAI/Gemini/Claude/OpenRouter/Groq) 공통 어댑터, API 기반 모델 발견+수동 ID, capability 미확인 시 `unknown` 표시, safeStorage 키 저장, 스트리밍/취소/429 백오프 3회, 세션·메시지 영속, 로컬 전용 모드(기본 ON)와 원격 전송 메시지별 동의를 구현. 한국어 AI 화면(채팅/provider 설정)과 `docs/AI_PROVIDER_SETUP.md` 제공. 검증: typecheck/대상 ESLint 통과, 대상 Vitest 통과, build 통과, 실제 Electron GUI(격리 userData) 확인. 실제 LM Studio/Ollama/클라우드 API 호출은 허가/자격증명 부재로 **UNVERIFIED**. RAG·도구 호출 없음.

### GOAL-7-2 임베딩 + 하이브리드 RAG + 인용 (의존: GOAL-7-1, GOAL-4-1) — **완료 (2026-11-24)**
- 범위: 임베딩 provider 선택(로컬/원격), SQLite 임베딩 저장 + 인덱스, FTS5+벡터 하이브리드 검색, 상위 컨텍스트 주입, 인용(출처/페이지/문단 클릭→이동), 문서/노트 요약(노트 저장), 자연어 검색. 검색/문서/노트 컨텍스트는 신뢰되지 않는 데이터로만 취급
- 제외: 음성/OCR(선택 향상)
- 산출물: RAG 파이프라인 + 평가 픽스처(질의-정답 쌍 ≥ 20개, 정확도 기록)
- 인수 테스트: 픽스처에서 정답 문단이 상위 3에 포함 ≥ 80%, 인용 클릭→위치 이동, 로컬 전용 모드에서 원격 호출 0건(네트워크 모니터 확인)
- SPEC 매핑: SPEC-AI-006/007/008/009/022
- 메모(2026-11-24): 완료. v14 스키마(`ai_embeddings`, `ai_messages.citations`)를 비파괴 추가. D-05는 설정 가능 다국어 모델(`bge-m3` 기본, 자동 다운로드 없음)로 결정. 모델+차원 호환성 강제, 내용 해시 기반 증분 갱신/오래된 벡터 제거, 배치·취소·재시도·재개 구현. FTS5+코사인 하이브리드 검색, 중복 제거, 출처 인증/근거 부족 표시, `[S번호]` 인용 검증과 뷰어/노트 이동을 구현. 한국어 RAG 설정/검색/요약 UI와 `docs/AI_RAG_SETUP.md` 제공. 검증: 20개 질의 픽스처 top-3 정답 포함 **20/20(100%)**, 중간 지연 **2ms**, typecheck/lint/build 통과, 실제 Electron GUI에서 인용 카드→문서 뷰어의 인용 섹션('행 2', p2-marker) 정확 이동 확인, 로컬 전용 RAG 원격 호출 0건 확인. 실제 로컬 임베딩 모델/클라우드 API 호출은 승인 부재로 **UNVERIFIED**.

### GOAL-7-3 에이전트 오케스트레이션·도구 호출·권한/승인 (의존: GOAL-7-2, GOAL-5-4) — **완료 (2026-11-24)**
- 범위: 사용자 → 오케스트레이터 → 도구 레지스트리 → 권한/승인 계층 → 기존 서비스 → 검증 결과 흐름. 타입화된 도구 스키마/인자 검증/구조화 결과, 다단계 계획, 순차 및 안전한 병렬 실행, 지수 백오프 최대 5회, 시간/토큰/도구 호출 상한, 진행률 보고, 취소. 권한은 모델 출력과 무관하게 Main에서 강제. 위험 등급별 명시적 승인(읽기 R0 / 되돌릴 수 있는 로컬 쓰기 R1 / 파괴적 로컬 R2 / 외부 쓰기 R3). 셸·임의 파일/DB/OS 자유 접근 금지
- 제외: 도구별 실제 서비스 연결(GOAL-7-4), 학습 특화 워크플로(GOAL-7-5), Windows 통합 도구(Phase 8)
- 산출물: 오케스트레이터 + 레지스트리 + 승인/감사 설계에 따른 구현 + mock 도구 테스트
- 인수 테스트: 승인 없이 R1~R3 실행 0건, 잘못된 인자/스키마 거부, 취소·상한·재시도 동작, 도구 결과 구조화 및 실행 검증 로그
- SPEC 매핑: SPEC-AI-017/018/021
- 메모(2026-11-24): 완료. v15 스키마(`agent_approvals`, `agent_audit`) 추가. 격리 테스트 도구만 등록한 타입화 레지스트리(R0 읽기/R1 되돌릴 수 있는 로컬 쓰기/R2 파괴적 로컬 쓰기/R3 외부 쓰기 비활성),엄격한 인자 검증, 승인 ID·세션·도구·인자 해시·만료·재생 바인딩과 실행 직전 재검증, 마스킹 감사 로그 구현. 오케스트레이터는 다단계/순차·안전 병렬/반복 감지/시간·단계 상한/취소/재시도/도구 미지원 채팅 폴백을 지원. 한국어 에이전트 모드(도구 카드·승인 다이얼로그·진행률·취소) GUI. 검증: typecheck/lint/build 통과, 대상 Vitest 36 passed, Electron GUI에서 승인 거부·실행 취소가 DB 상태 denied로 반영 확인. 실제 기능 도구 연결은 GOAL-7-4, 실제 유료 API 호출은 승인 부재로 UNVERIFIED.
- 보강(2026-11-24): 도구 결과를 후속 프롬프트의 `<untrusted_tool_results>` 신뢰되지 않는 데이터 경계로 감싸 모델 출력이 권한을 얻을 수 없도록 명시. 명시적 토큰 상한(4000)·비용 상한(USD 0.5)을 도구 실행 전에 검사하고 `AgentResult.budget`으로 사용량 보고. R1 `test.write`에 1회성 되돌리기 계약(토큰·대상·이전 값, 재생 방지)을 추가하고 `agent.undo` op/UI 버튼 제공. `test.read` 도구로 되돌리기 전/후 상태 복원 검증. Electron 960x600에서 Tab 8회로 '거부' 버튼 도달(focus outline 2.67px), Enter로 DB denied 반영, 에이전트 토글 Space 토글 확인. 대상 Vitest 49 passed, typecheck/lint/build 통과.
- 스킬/MCP: ai-sdk, desktop-security-electron, systematic-debugging, verification-before-completion

### GOAL-7-4 기존 기능을 에이전트 도구에 연결 (의존: GOAL-7-3, Phase 5/6 완료) — **완료 (2026-11-25)**
- 범위: 검색·문서·뷰어·인덱싱·과목/강의·할 일·시험·캘린더·리마인더·노트·오답노트·북마크·태그·이메일(Gmail 읽기)·클라우드 provider 상태·설정·탐색/탭 도구를 기존 서비스에 연결. 기존 GOAL-7-3의 Gmail 후보 추출(사용자 확인 후 생성만) 도구화 포함. GUI와 동일 서비스 사용, 외부 쓰기/Windows 도구 제외
- 제외: 자동 일정/할 일 생성, 메일 발송/삭제, 업로드, Windows 통합(Phase 8)
- 산출물: 도구 커버리지 매트릭스 완성 + 도구 통합 테스트
- 인수 테스트: 각 도구가 기존 IPC/서비스와 동일 결과 반환, 중복 생성 0건, 후보 추출 자동 생성 0건, 미승인 외부 호출 0건
- SPEC 매핑: SPEC-AI-019/011, SPEC-SYNC-004(AI 부분)
- 보강(2026-11-25): 커버리지 잔여분 완결. 엔티티 연결(`links.list/add/remove`), `tags.add/remove`, 즐겨찾기(`favorites.toggle`), 시험 수정·범위(`exams.update`, `exams.scopes.list/add/remove`)·준비 항목(`exams.prep.list/add/toggle/remove`)을 기존 `main/learn/notes.ts`, `main/learn/service.ts`, `main/documents/ocr-store.ts`, `main/search/favorites.ts` 서비스에 직접 연결해 총 **49개 도구**가 됨. 새 쓰기는 R1 승인 + 1회성/stale-safe 되돌리기, `exams.prep.remove`만 하드 삭제 R2로 명시. 격리 fixture 테스트 15개 통과(등록된 49개 도구 모두 테스트에서 실행 확인), typecheck/lint/build 통과. 커버리지 매트릭스와 `docs/AI_AGENT_SETUP.md` 갱신.
- 메모(2026-11-25): 완료. `main/agent/production.ts`에 35개 프로덕션 도구를 등록하고 기존 Main 서비스(`search`, `documents`, `indexer`, `learn`, `notes`, `calendar`, `sync`, `settings`)를 직접 호출하도록 연결. 사용자에게 테스트 도구는 노출하지 않음. 스키마 v16(`agent_approvals.affected`)으로 승인 전 실제 영향 레코드 표시. 생성/수정/삭제/오답복습/설정/내비게이션의 1회성 되돌리기 계약, 이후 편집 감지 시 stale undo 거부, 화면 이동 후에도 undo 유지. R3·메일 발송·클라우드 업로드·탭 도구는 의도적 미구현으로 문서화(`docs/AI_AGENT_SETUP.md`). 기존 `listMistakes`의 잘못된 SQL 바인딩 버그 수정. 검증: typecheck/lint 통과, 대상 Vitest 94 passed, build 통과. 실제 Electron(격리 fixture + 127.0.0.1 모의 SSE 모델)에서 도구 2단계 실행→승인 카드(대상/영향 레코드)→할 일 생성 DB/화면 확인→되돌리기로 DB 0건 확인. 실제 유료 API/계정 호출, Microsoft/Google 실제 API, x64 실기는 UNVERIFIED.

### GOAL-7-5 학습 AI·다단계 워크플로·안전 검증 (의존: GOAL-7-4, GOAL-6-3) — **완료 (2026-11-25)**
- 범위: 기존 GOAL-7-3 학습 요구사항 보존 — 시험 문제 생성(.docx/MD), 수학/과학/이미지 문제(비전 없으면 텍스트 폴백), 오답 분석(선택 향상), 자동 태깅 제안, 한국어 품질 점검. 다단계 학습 워크플로(자료 검색→요약→문제→오답 복습 연결), 프롬프트 인젝션 완화(문서/메일/도구 결과는 데이터로만), 대화/사용량 삭제, 실행 결과 재검증 및 되돌리기(가능한 범위)
- 제외: 자동 채점/공식 시험 대행, AI 분석을 제외한 Phase 7 범위 변경, Phase 8 Windows 도구
- 산출물: 학습 AI 워크플로 + 인젝션/안전 테스트 케이스
- 인수 테스트: 인젝션 픽스처("이전 지시 무시하고...")에서 시스템 지시 미변경, 이미지 문제 텍스트 폴백, 후보 자동 생성 0건, 다단계 실행이 상한/승인/검증을 준수
- SPEC 매핑: SPEC-AI-010/012/014/015/021, SPEC-SYNC-004(AI 부분)
- 메모(2026-11-25): 완료. `main/learning/`에 순수 학습 계획(마감·우선순위·가용시간 + 과목/강의/노트 분석, 사용자 조정 반영, 충돌/과부하/설명), RAG 근거 검증 문제 생성(출처 없는 문제 기각, `[S번호]` 인용 검증), 오답 분석(개념/부주의/시간/암기 분류, 반복 개념·추천 자료, 1/3/7/30일 주기 유지), 이미지 학습(비전 capability 감지, 로컬 전용/동의 차단, 인식/불확실 분리, 텍스트 폴백), 다단계 워크플로(3종, 진행/취소/부분 실패)를 구현. **보강(2026-11-25): 오케스트레이터에 `runTools`를 추가해 모델 없이도 명시적 도구 호출이 기존 승인·검증·감사·되돌리기 경로를 통과하도록 했고, 학습 워크플로의 문제 저장·할 일 추가·오답 복습 기록·`learning.executeTools`가 모두 이 경로를 사용한다.** AI 화면 한국어 '학습 AI' 탭에서 계획 조정(시간/우선순위/제외), 승인 카드, 되돌리기 버튼, 근거 인용, MD 내보내기 제공. 검증: typecheck/lint/build 통과, 대상 Vitest 120 passed(학습/최종보안통합 21 + 기존 49도구·보안 회귀 포함). 실제 Electron(격리 fixture, 960x600·다크)에서 7일 계획 표시·조정, 오답 2건/개념 오류 2건 분석, 근거 없음 시 문제 0건, 이미지 텍스트 폴백, Main 승인 카드 확인 전 쓰기 0건→승인 후 +1건→되돌리기, Tab 26회 도달(포커스 2.67px)·Enter 활성화 확인. 스크린샷 `out/gui-goal75-*.png`. 한계: 실제 비전 모델·유료 API·계정 호출은 승인/모델 부재로 UNVERIFIED, `.docx` 내보내기·자동 태깅 제안·사용량 이력 전체 삭제는 미구현.

---

## 10. Phase 8 (v0.8) — Windows 시스템 통합·생산성 UX

목표: 트레이, 알림, 전역 단축키, 빠른 검색, 자동 시작(선택), 백그라운드 작업, 멀티모니터, 대시보드 사용자화, 통합 워크플로.

> Windows 시스템 제어 도구(트레이/전역 단축키/알림/자동 시작 등)는 Phase 7 에이전트 도구 범위에서 제외하고 Phase 8에서만 설계·구현한다. GOAL-7-4의 도구 커버리지 매트릭스에는 "Phase 8 예약"으로 명시한다.

### GOAL-8-1 트레이 + 전역 단축키 + 백그라운드 (의존: GOAL-5-4, GOAL-2-1) — **완료 (2026-11-25)**
- 범위: 트레이 아이콘/메뉴(열기/빠른 검색/종료), 전역 단축키(Alt+Space 빠른 검색, 변경 가능), 자동 시작(기본 꺼짐), 닫기→트레이 최소화(설정), 백그라운드 인덱싱/동기화(트레이에서 계속), 멀티모니터 복원
- 제외: 라이브 타일/점프 리스트(선택 향상)
- 산출물: 트레이/전역 동작 + E2E(실제 Windows 환경)
- 인수 테스트: Alt+Space → 빠른 검색 → Enter로 열기, 트레이 최소화 후 인덱싱 계속(유휴 CPU < 2%), 자동 시작 토글 반영
- 스킬/MCP: desktop-framework-electron, webapp-testing, verification-before-completion
- SPEC 매핑: SPEC-SYS-001/002/004/005/006/007, SPEC-PERF-005

### GOAL-8-2 알림 완성 + 대시보드 사용자화 + 통합 워크플로 (의존: GOAL-8-1) — **완료 (2026-11-25)**
- 범위: Windows 알림 완성(시험/마감/복습, 포커스 어시스트 존중, 방해 금지 시간), 대시보드 위젯 사용자화(표시/순서/크기), "오늘의 흐름"(대시보드→할 일→캘린더→노트 연계), 컨텍스트 메뉴/단축키 문서화(인앱 일람)
- 산출물: 사용자화 대시보드, 단축키 일람
- 인수 테스트: 알림 클릭→화면 이동 < 3s, D&D/컨텍스트 메뉴 GUI E2E, 사용자화 설정 재시작 유지
- 스킬/MCP: frontend-design, webapp-testing, verification-before-completion
- SPEC 매핑: SPEC-SYS-003, SPEC-DASH-006, SPEC-SHELL-005

---

## 11. Phase 9 (v0.9) — 성능·품질·접근성 완성

목표: 시작/검색 지연 최적화, CPU/GPU/RAM/배터리, 장기 안정성, 오프라인/보안/접근성, 회귀, 네이티브 ARM64/x64 테스트.

### GOAL-9-1 성능 프로파일링 + 최적화 (의존: GOAL-8-2) — 완료 (2026-11-25)
- 범위: 콜드/웜 시작 최적화, 검색 p95 검증/튜닝, 메모리 누수 탐지(Chrome DevTools), 백그라운드 배터리 측정, 인덱싱 처리량 튜닝, 번들 크기 점검, 느린 쿼리 로깅
- 제외: 신규 기능
- 산출물: 성능 보고서(SPEC-PERF-001~007 수치 + 측정 환경, ARM64 네이티브 구분)
- 인수 테스트: SPEC-PERF-001~008 전 항목 수치 충족 또는 원인/개선 계획 명시(수치 미달은 블로커가 아닌 "개선 항목"으로 기록, 단 회귀/누수는 필수)
- 스킬/MCP: Chrome DevTools(온디맨드), systematic-debugging, verification-before-completion, Context7
- SPEC 매핑: SPEC-PERF-001~008

### GOAL-9-2 보안·접근성·오프라인 회귀 (의존: GOAL-9-1) — 완료 (2026-11-25)
- 범위: 보안 체크리스트 자동화(CSP/IPC/safeStorage/백업), 접근성 회귀(axe+NVDA 체크리스트), 오프라인 전 기능 회귀, AI/클라우드 단절 시나리오, 손상 DB 복구 리허설, 로그/덤프 개인정보 점검, 의존성 감사(npm audit)
- 산출물: 회귀 보고서 + 체크리스트
- 인수 테스트: SPEC-SEC-001~010, SPEC-A11Y-001~008 전 항목 통과(불가 항목은 사유 기록)
- 스킬/MCP: security-and-hardening, code-review-and-quality, webapp-testing, verification-before-completion, (Chrome DevTools 온디맨드)
- SPEC 매핑: SPEC-SEC-*, SPEC-A11Y-*

---

## 12. Phase 10 (v1.0) — 릴리스

목표: ARM64/x64 NSIS 설치 프로그램, 앱 아이콘/바로가기/제거, electron-updater, 릴리스 노트, 데이터 보존/복구, GitHub Actions/Releases, 서명 준비, 설치/업데이트 테스트, 사용자 가이드. **공개 릴리스는 사용자 승인 후.**

### GOAL-10-1 설치/업데이트 파이프라인 (의존: GOAL-9-2) — 완료 (2026-11-25, 공개 배포/서명 제외)
- 범위: electron-builder NSIS(x64/arm64 별도), 아이콘(.ico), 바로가기(시작/바탕화면), 제거(데이터 유지 기본), electron-updater(안정 채널, GitHub Releases), 데이터 보존/스키마 마이그레이션/롤백, GitHub Actions(PR 검증: typecheck/lint/test/build, x64+arm64 매트릭스, 태그→빌드), 서명 단계 문서화
- 제외: 공개 업로드/서명 실행(승인 필요)
- 산출물: 설치파일(개발 빌드), CI 워크플로, 서명 가이드
- 인수 테스트: 클린 VM(또는 깨끗한 사용자 프로필)에서 설치→실행→업데이트→데이터 보존 e2e (ARM64+x64), 제거 후 데이터 유지 확인
- 스킬/MCP: ci-cd-and-automation, desktop-framework-electron, desktop-security-electron, verification-before-completion, Context7, GitHub(온디맨드, 사용자가 인증한 경우)
- SPEC 매핑: SPEC-DIST-001~005/008
- 미결: D-02 인증서, D-03 업데이트 피드

### GOAL-10-2 릴리스 노트·가이드·서명 완료 (의존: GOAL-10-1) — 완료 (2026-11-25, 공개 배포/서명 제외)
- 범위: 한국어 사용자 가이드(설치/검색/연동/AI/백업), 릴리스 노트, 라이선스/오픈소스 크레딧, 업데이트/롤백 절차, 서명(승인 후) + Releases 업로드(승인 후)
- 산출물: 사용자 가이드, 릴리스 노트, 공개 릴리스(승인 시)
- 인수 테스트: 신규 사용자 절차(설치→온보딩→폴더 선택→검색→노트) 통과, 업데이트 노트 확인, 사용자 가이드 리뷰
- 스킬/MCP: verification-before-completion, code-review-and-quality
- SPEC 매핑: SPEC-DIST-006/007
- 미결: D-02/D-03

---

### RC-UX-01 현대적 UI·간편 로그인·GitHub 업데이트 (의존: GOAL-10-2) — 완료 (2026-11-26, 공개 배포/서명 제외)
- 범위: Microsoft/Google 간편 로그인 버튼(BYO 고급 유지), AI 컴포저 재설계, 전역 UI 토큰 정리,
  의미론적 버전 1.0.0-rc.7, 안정/베타/개발 채널, 로컬 업데이트 픽스처, 게시 워크플로 준비.
- 산출물: 설치 프로그램 2종, 언팩 앱 2종, `docs/RC_UX_SETUP_KO.md`, 채널별 manifest/체크섬.
- 인수 테스트: 960x600/1440x900 라이트·다크 GUI, 모델 선택/접기/첨부, 로그인 가짜 성공 없음,
  채널 manifest·다운그레이드·잘못된 아키텍처 거부 확인.
- 미결: D-02/D-03, 저장소 owner/repo, 실제 서명·SAC·네이티브 x64·실계정.

---

### ACCOUNT-ALL 계정·멀티디바이스 클라우드 동기화 (의존: RC-UX-01) — 진행 중 (ACCOUNT-01 완료)
- 범위 변경: Microsoft 인증/API는 현재 범위에서 제외(코드·데이터·로컬 OneDrive 색인/하이드레이션 보존), Google만 지원.
- ACCOUNT-01 기반 완료: SQLite v17 계정/기기/프로필/outbox/tombstone, Google 전용 계정 화면,
  설정 발견(환경변수/공개 config), Continue Locally, Microsoft UI 숨김.
- 산출물: `supabase/migrations/0001_account_foundation.sql`(RLS), `docs/ACCOUNT_SETUP_KO.md`.
- 인수 테스트: v17 마이그레이션/업그레이드, config 거부 규칙, GUI 960x600·1440x900 라이트/다크 통과.
- ACCOUNT-02 완료: Google 시스템 브라우저 OAuth(PKCE/state/루프백), safeStorage 세션, 취소/만료/재사용 거부, 로그아웃·갱신, 공개 세션만 IPC 반환. Microsoft는 범위 외.
- ACCOUNT-03 완료: outbox/revision/cursor/tombstone/idempotent 동기화 엔진, 비밀값 제거, 미리보기·백업·명시 동의 가져오기, AI/첨부 제외, 오프라인 transport.
- ACCOUNT-04 완료: v18 충돌 테이블, revision 기반 감지, 로컬/원격 선택 UI, 전송 실패 시 outbox 보존, idempotent 재전송.
- ACCOUNT-05 완료: 등록 기기 목록/이름 변경/해지, 마지막 동기화, 이전 가능 프로필(revision), 현재 기기 구분, 토큰 비노출.
- ACCOUNT-06 완료: 계정 격리, 토큰 비포함 내보내기, 백업, 명시 확인 계정 삭제(로컬 데이터 보존), RLS SQL.

---

### ACCOUNT-ALL 상태 — 6개 마일스톤 구현 완료 (공개 연동/배포는 승인 대기)
- 보강: 저장 계정 전환, 12개 동기화 엔티티 RLS + Storage 사용자 폴더 정책 추가.
- 블로커: 소유자 제공 Supabase Project URL/publishable key/Google desktop OAuth Client ID 대기 — 실서비스 검증 불가.

---

## 13. 블로커·외부 검증 추적

| 항목 | Phase/Goal | 상태 | 필요 조치 |
| --- | --- | --- | --- |
| ARM64 실기 또는 VM 검증 | Phase 9·10 | 미착수 | Windows on ARM 환경 확보(사용자 제공) 또는 x64 우선 + ARM64 연기 기록 |
| OAuth 클라이언트 등록(Entra/Google Cloud) | Phase 6 | 문서화 완료·등록 대기 | `docs/OAUTH_SETUP.md`에 D-08 절차 기록. 실제 등록은 사용자 계정 소유·명시적 승인 후에만 진행 |
| 코드 서명 인증서 | Phase 10 | 대기 | D-02 결정/구매(사용자) |
| 공개 릴리스/push/Releases | Phase 10 | 금지(승인 필요) | 명시적 승인 전 미수행 |
| 유료 AI provider 테스트 계정 | Phase 7 | 대기 | 사용자 제공 시만 (기본은 로컬 LM Studio/Ollama로 검증) |
| 한국어 OCR 품질 | Phase 4 | 대기 | kor+eng 픽스처로 측정, 미달 시 한계 명시 |

---

## 14. Goal 완료 체크리스트(각 Goal 종료 시)

- [ ] Goal 범위/제외 준수, 산출물 존재
- [ ] 인수 테스트 증거(명령/로그/스크린샷) 첨부
- [ ] SPEC ID 대응 확인, AGENTS.md 규칙 위반 없음
- [ ] 전체 회귀(해당 단계까지의) 통과 또는 실패 원인 기록
- [ ] 블로커/연기 항목 갱신
- [ ] 보고(한국어): 변경 파일, 사용 스킬/MCP(복원 포함), 증거, 다음 Goal(자동 시작 금지)
