# StudyHub 최종 품질·보안·회귀 감사 보고서 (GOAL-9-2)

작성: 2026-11-25 · 기준 커밋: `34dfe3e` (GOAL-9-1 완료) · 신규 기능 확장 없음

## 1. 환경 및 방법론

| 항목 | 값 |
|---|---|
| OS / CPU | Windows 11 (10.0.26300), Snapdragon X X1P64100 10코어, **ARM64 네이티브** |
| Electron / Node | 45.3.4 / v24.22.3 포터블 ARM64 |
| 격리 | 모든 Electron 프로브는 `STUDYHUB_USER_DATA_DIR` + 일회용 픽스처, 실제 사용자 데이터 미사용 |
| 하네스 | `out/quality-gui-probe.cjs`, `out/quality-dpi-probe.cjs`, 기존 `out/goal8*-probe.cjs` |
| 스킬 | `security-and-hardening` 로드(위협 경계/자산/STRIDE 관점), 나머지는 내장 도구 |

감사 순서: 정적 검토 → 자동 게이트 → 전체 테스트 → Electron GUI/오프라인/복구 → 잔여 항목 정리.

## 2. 검증 게이트 (최종 1회 전체 회귀)

```
npm audit --json        → {"vulnerabilities":{"info":0,"low":0,"moderate":0,"high":0,"critical":0,"total":0}}
npm run typecheck       → EXIT=0
npm run lint            → EXIT=0 (최초 실패 1건 수정 후)
npx vitest run          → Test Files 69 passed | 5 skipped (74)
                          Tests     487 passed | 5 skipped (492)
npm run build           → EXIT=0
```

5개 skipped는 플래그 전용 벤치(`SEARCH_BENCH`, `DOC_BENCH`, `RAG_BENCH`, `EXTRACT_BENCH`, `SCALE_TEST`)이며
GOAL-9-1에서 각 플래그를 켜 실행해 통과한 이력이 있다. 표본/수치는 `docs/PERFORMANCE_REPORT.md` 참조.

### 발견·수정한 결함
- **전체 lint 실패**: `scripts/make-tray-icon.mjs`가 `Buffer`를 Node 내장 전역으로만 사용해
  `no-undef` 11건 발생. `import { Buffer } from 'node:buffer'` 추가로 해결(스크립트 실행 OK).
  프로덕션 코드/기능에는 영향 없음.
- 프로브 자체 결함 2건(GUI closure 변수, 추출 벤치 WAL 잠금 cleanup)은 하네스만 수정, 측정값 무영향.

## 3. SPEC-SEC-001~010 감사

| ID | 판정 | 근거 |
|---|---|---|
| SEC-001 샌드박스/격리 | **PASS** | `main/window-options.ts`: `contextIsolation:true`, `sandbox:true`, `webSecurity:true`, `nodeIntegration:false`, `allowRunningInsecureContent:false`, `webviewTag:false`; `main/window-options.test.ts` 통과 |
| SEC-002 CSP | **PASS** | `main/csp.ts` 프로덕션 `default-src 'self'`, `script-src 'self'`(인라인 금지), `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`; `file://`에서 헤더 미적용 issue 대응 `renderer/index.html` meta CSP; `main/csp.test.ts`가 두 경로 일치 검증 |
| SEC-003 IPC/경로 | **PASS** | 모든 `ipcMain.handle`가 `requireAllowedSender(event)` 호출, preload가 스키마 검증 후 최소 API만 노출. `main/security.test.ts`(오리진/외부 URL), `main/search/file-actions.ts`의 containment+realpath 재검증, `main/documents/viewer.test.ts` 등 통과 |
| SEC-004 safeStorage | **PASS** | `main/credentials.test.ts`, GOAL-6-1/6-2 GUI에서 자격증명 암호화 파일·DB/로그/Renderer 평문 0 확인; 암호화 불가 시 fail-closed |
| SEC-005 OAuth | **PASS**(실 API UNVERIFIED) | `main/sync/oauth.test.ts`, `token-store.test.ts`: PKCE S256, 1회성 state·provider 일치·5분 수명, 127.0.0.1 루프백, 갱신/폐기, 연결 해제 시 토큰 삭제 검증 |
| SEC-006 원본 읽기 전용 | **PASS** | `main/documents/store.ts`/`viewer.ts`가 읽기 전용 범위 API만 사용; 추출·뷰어 테스트에서 SHA-256 불변, 쓰기 API 부재 확인 |
| SEC-007 외부 입력/CMD | **PASS** | notes 마크다운은 React 기반 안전 렌더(`javascript:` 차단), `isSafeExternalUrl` https 허용목록, FTS 쿼리 phrase 이스케이프, 에이전트 도구 화이트리스트 + 승인; `main/agent/production.test.ts`, `main/learning/final-security.test.ts` 통과 |
| SEC-008 텔레메트리 | **PASS** | 저장소에 telemetry/crash-report 전송 코드 없음(검색 결과 없음); 로컬 로그만 사용, 전송 없음 |
| SEC-009 로그 마스킹 | **PASS** | `main/redact.ts`, `main/log.test.ts` 통과 — 경로/토큰/자격증명 마스킹, 로그 내보내기는 UI에서 검토 후 진행 |
| SEC-010 의존성·라이선스 | **PASS** | `npm audit` 취약점 0건. `scripts/generate-licenses.mjs`로 `shared/licenses.ts`(직접 의존성 48개)와 `docs/THIRD_PARTY_LICENSES.md` 생성, 설정→정보에 "오픈소스 라이선스 (48개)" 크레딧 표시. 실GUI `LICENSE_CREDITS {"present":true}` |

### 추가 보안 통제(요청 시점)

| 항목 | 판정 | 근거 |
|---|---|---|
| 요청 토큰/비용 상한 | **PASS** | `main/agent/orchestrator.ts:209`이 매 요청 `budget:{tokensUsed, tokenLimit:AGENT_TOKEN_LIMIT, cost, costLimit:AGENT_COST_LIMIT}` 반환. `main/agent/agent.test.ts:240~257`에서 토큰 5000>4000·비용 1.0>0.5이면 `stopped='limit'`, `toolCalls=[]`로 도구 실행 전 중단 확인 |
| 원격 전송 동의 | **PASS** | `main/ai/endpoint.ts:33~47` `assertRemoteAllowed()`가 localOnly+remote, allowLan 미승인, `consent=false`를 각각 `AUTH_FAILED`로 차단. `main/ai/manager.test.ts:154/179`에서 동의 없이는 fetch 0회, LAN은 명시 승인+전송 동의 모두 필요 확인 |
| 대상 테스트 결과 | **PASS** | `npx vitest run main/agent/agent.test.ts main/ai/manager.test.ts` → **2 files / 29 tests passed** |

## 4. SPEC-A11Y-001~008 감사

| ID | 판정 | 근거 |
|---|---|---|
| A11Y-001 키보드/포커스 | **PASS** | Electron GUI: 사이드바 버튼 포커스 시 `outlineStyle=solid, outlineWidth=2px`, Enter → `#/search`; 컨텍스트 메뉴 Arrow/Enter/Esc; `App.test.tsx` Tab 26회 도달 이력 |
| A11Y-002 대비 | **PASS** | `renderer/lib/contrast.test.ts` 통과(axe는 대비 제외하고 실행) |
| A11Y-003 라벨/랜드마크 | **PASS** | axe 치명/심각 0건, 10개 화면에서 `unlabeledIconButtons=0`, navigation/heading role 존재 |
| A11Y-004 모션 | **PASS** | `prefers-reduced-motion`은 CSS/`useReducedMotionSafe()`가 존중하고, 인앱 `motionReducedEnabled` 설정·토글 추가로 시스템 설정과 OR 적용. 실GUI: 토글 ON → `html.reduce-motion=true` + 설정값 true, 재시작 후에도 유지, OFF 시 해제. `MOTION_TOGGLE {"before":false,"afterOn":{"cls":true,"setting":true},"afterReload":true,"afterOff":false}` |
| A11Y-005 DPI | **PASS**(모의) | `--force-device-scale-factor=1/1.25/1.5/1.75`에서 `devicePixelRatio` 일치, `overflowX/Y=0`, 잘림 요소 0. 실제 물리 모니터 DPI 변경은 **UNVERIFIED** |
| A11Y-006 IME | **PASS** | `isComposing`/keyCode 229 가드가 단축키를 무시. GUI에서 조합 이벤트 주입 후 해시 `#/dashboard` 유지, `App.test.tsx` IME 테스트 통과 |
| A11Y-007 한국어 오류 | **PASS** | `main/index.ts`의 `ipc()`가 서비스 예외를 한국어 메시지로 정규화, 오류 UI/토스트는 ko-KR, 테스트에서 문구 검증 |
| A11Y-008 NVDA | **UNVERIFIED** | NVDA 실행 파일 미설치(`C:\Program Files*\NVDA\NVDA.exe` 없음, `Get-Command nvda` 없음). 대체로 axe + aria-label 감사 및 실제 GUI 스크린리더 속성 확인 완료 |

## 5. 전체 기능 회귀

| 영역 | 결과 | 근거 |
|---|---|---|
| 검색/색인/추출 | PASS | `search.test.ts`, `scanner*.test.ts`, `documents/*` 전체 통과, 100k/본문 벤치 통과 |
| PDF/DOCX/PPTX/TXT/CSV 뷰어 | PASS | `documents/viewer.test.ts`, `extract.test.ts` 통과, GUI `#/documents` 렌더 |
| OCR | PASS | `ocr-manager.test.ts`, `ocr-store.test.ts` 통과, 실제 한/영 스캔은 GOAL-4-3에서 검증 이력 |
| 학습 CRUD/캘린더/노트/오답/대시보드 | PASS | `learn/*`, `learning/*`, `dashboard/service.test.ts` 통과 + GUI 10개 화면 정상 |
| 동기화/AI/RAG/에이전트 | PASS(모의) | `sync/*`, `ai/manager.test.ts`, `rag/rag.test.ts`, `agent/*` 통과; 실제 API는 UNVERIFIED |
| 알림/트레이/단축키 | PASS | GOAL-8-1/8-2 E2E + `desktop.test.ts`, `reminder-scheduler.test.ts` 통과 |
| 오프라인/provider-free | PASS | GUI에서 `context.setOffline(true)` 후 `providerCount=0`, 검색 3건, 대시보드 정상, 테마 유지 |
| 취소/복구 | PASS | `index.cancel()` → idle → 재스캔 정상, AI/학습 취소 단위 테스트 통과 |
| 페이지 오류 | PASS | GUI 프로브 `PAGE_ERRORS []` |

Electron GUI(960×600): 10개 화면 모두 `overflowX=0`, `unlabeledIconButtons=0`, 텍스트 존재,
라이트/다크 스크린샷 `out/quality-quality-960x600-light.png`, `out/quality-quality-960x600-dark.png`.

일반 창 크기(1440×900) 및 다이얼로그:
```
NORMAL_SIZE {"size":"1440x900","overflowX":0,"overflowY":0,"clipped":0}
SHORTCUT_DIALOG {"present":true,"focusedInside":true,"focusTag":"BUTTON","closedByEscape":true}
COMMAND_PALETTE {"input":true,"text":true,"closedByEscape":true}
CONTEXT_MENU {"items":["상세 보기","완료"],"closed":true}
PAGE_ERRORS []
```
스크린샷 `out/quality-normal-1440x900.png`에서 잘림/겹침 없음 확인.
단축키 일람(`Ctrl+/`)은 포커스가 다이얼로그 안에 들어가며 Esc로 닫힘, 명령 팔레트(`Ctrl+K`)도
Esc로 닫히고, 할 일 컨텍스트 메뉴도 Esc로 종료됨.

## 6. 데이터 복구 리허설 (일회성 복사본)

| 시나리오 | 결과 | 근거 |
|---|---|---|
| 백업 생성 → 설정 변경 → 복구 | PASS | GUI: `BACKUP {"created":true,"count":2}`, `RESTORE_SETTING_MATCH=true` |
| 비정상 종료 감지/복구 배너 | PASS | `ABNORMAL_RECOVERY {"banner":true}`, 설정(theme=dark, onboardingDone=true) 유지 |
| 손상 DB / 버전 불일치 / 마이그레이션 실패 롤백 | PASS | `main/db/database.test.ts`의 `DB_CORRUPT`, `DB_TOO_NEW`, pre-migration 백업 복구 케이스 |
| v3~v10 마이그레이션 + 데이터 보존 | PASS | `migrations-v{3,4,5,6,10}.test.ts` 통과 |
| WAL/트랜잭션 | PASS | `database.test.ts`, `backup.test.ts`,세션Marker 테스트 통과 |

실제 사용자 DB는 변경하지 않았고 모든 시험은 `mkdtemp`/격리 userData에서 수행.

## 7. 미검증·잔여 항목 (사유와 개선 계획)

| 항목 | 상태 | 사유 / 계획 |
|---|---|---|
| 실제 LM Studio/Ollama/클라우드 AI 호출 | UNVERIFIED | 자격증명/승인 부재 — mock/local fixture만 사용. 사용자가 로컬 서버 기동을 승인하면 실호출 검증 |
| Microsoft/Google 실제 API, OneDrive 하이드레이션 | UNVERIFIED | 앱 등록/Client ID/사용자 로그인 승인 필요. 승인 후 별도 검증 세션 |
| x64 네이티브 | UNVERIFIED | 이 머신은 ARM64 단일. x64 빌드/실기 별도 |
| 멀티모니터 실기 | UNVERIFIED | 단일 디스플레이 환경. GOAL-8-1 코드는 구현·단위 테스트 완료 |
| 물리 모니터 DPI 전환 / NVDA | UNVERIFIED | force-device-scale-factor로 대체(결과 PASS), NVDA 미설치 |
| 실제 Windows 알림 클릭 / 절전 복귀 / 배터리 | UNVERIFIED | GOAL-8-2에서 E2E 경로는 검증했으나 물리 알림센터·powerMonitor 실이벤트·전원 API 미지원 |
| 24시간 연속 실행 | UNVERIFIED | GOAL-9-1 10분 유휴·메모리 plateau까지 검증, 장기 구동은 예약 실행 필요 |
| RAG 정확도 실모델 | UNVERIFIED | GOAL-7-2에서 20/20(100%) 픽스처 검증 이력, 실제 임베딩 모델은 승인 부재 |
| Phase 7 잔여 | 미구현 | `.docx` 학습 내보내기, 자동 태깅 제안, 사용량 이력 전체 삭제(ROADMAP GOAL-7-5 메모) |
| D-09 DB 암호화 / 백업 위치 변경 | 미구현 | SQLCipher 도입은 별도 승인 필요(ROADMAP GOAL-2-1 메모) |
| SPEC-SEC-010 라이선스 크레딧 / A11Y-004 인앱 모션 토글 | PASS(이번 Goal에서 처리) | 크레딧 48개, 모션 토글 재시작 유지 실GUI 확인 — 위 표 참조 |

## 8. 결론

확인된 보안 취약점(npm audit 0), 확인된 회귀/메모리 누수/데이터 손상은 없었다.
전체 lint 결함 1건(`Buffer` import)과 PARTIAL이던 SPEC-SEC-010 라이선스 크레딧·SPEC-A11Y-004
인앱 모션 토글은 이번 Goal에서 구현·실GUI 검증까지 완료해 PASS로 전환했다.
위 UNVERIFIED/미구현 항목은 배포 승인 전 별도 검증이 필요한 항목이며,
이번 GOAL에서는 외부 호출/다운로드/릴리스 작업을 수행하지 않았다.
