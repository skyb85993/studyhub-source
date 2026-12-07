# DEV_TOOLS.md — StudyHub 개발 도구 환경 (Phase 0-A)

작성일: 2026-11-18 · OpenCode v2.3.2 (V2) · Windows 11 (10.0.26300) ARM64

## 1. 환경 요약

| 항목 | 상태 |
| --- | --- |
| OS / CPU | Windows 11 ARM64 (10.0.26300.0) |
| OpenCode | 2.3.2 (`opencode-cli.exe`, 데스크톱 앱 v2.3.2) |
| Git | 2.56.0.windows.4 |
| Node.js | **시스템 미설치** → 사용자 로컬 포터블 설치: `%LOCALAPPDATA%\nodejs-portable\node-v24.22.3-win-arm64` (node/npm/npx v24.22.3 / 11.19.1, ARM64 공식 빌드, nodejs.org 다운로드, 관리자 권한 불필요) |
| npm/npx | 포터블 Node에 포함 (11.19.1) |
| Docker | 미설치 (GitHub MCP 로컬 Docker 방식 불가 → 원격 OAuth 방식 사용) |
| Chrome | `C:\Program Files\Google\Chrome\Application\chrome.exe` 설치됨 |
| Git 저장소 | 아님 (Phase 0-A에서 git init 금지) |
| 기존 OpenCode 설정 | 프로젝트/전역 opencode.json 없었음 → 신규 생성 (기존 모델/Provider/API 키/권한 설정 없음, 덮어쓴 설정 없음). 전역 `~/.config/opencode/service.json`은 미수정. |
| 프로젝트 상태 | 작업 시작 시 비어 있었음 (파일 0개) |

참고: OpenCode 데스크톱 배경 서비스는 PATH에 Node/npm이 없어, 로컬 MCP 실행을 위해 `opencode.json`의 각 로컬 서버 `environment.PATH`에 포터블 Node 경로를 추가함. 이 경로가 바뀌면(Node 삭제/재설치) 해당 항목을 함께 갱신해야 함.

## 2. 프로젝트 범위 스킬 (설치 위치: `C:\studyhub\.agents\skills\<name>\SKILL.md`, OpenCode 프로젝트 호환 경로, 22개)

공식 `skills` CLI(`npx skills`, vercel-labs/skills) 사용. 글로벌 설치 없음. `skills-lock.json`(v2)에 커밋 해시 고정됨. 설치 후 모든 스킬 SKILL.md 존재 확인(22/22). 스크립트 포함 스킬 본문/스크립트 검토 완료(난독화·원격 실행·자격증명 탈취 패턴 없음).

| # | 스킬 | 제작자 / 출처 | 용도 |
| --- | --- | --- | --- |
| 1 | frontend-design | anthropics/skills (Anthropic) | GUI/디자인 방향, 타이포그래피, 의도적 비주얼 디자인 |
| 2 | pdf | anthropics/skills (Anthropic) | PDF 구조 이해·생성·검증 |
| 3 | docx | anthropics/skills (Anthropic) | DOCX 구조 이해·생성·검증 |
| 4 | pptx | anthropics/skills (Anthropic) | PPTX 구조 이해·생성·검증 |
| 5 | xlsx | anthropics/skills (Anthropic) | XLSX 구조 이해·생성·검증 |
| 6 | webapp-testing | anthropics/skills (Anthropic) | Playwright 기반 로컬 웹앱 테스트/스크린샷 |
| 7 | skill-creator | anthropics/skills (Anthropic) | 스킬 작성/개선 가이드 (향후 확장용) |
| 8 | shadcn | shadcn-ui/ui (shadcn) | shadcn 컴포넌트/레지스트리 사용법·검색·설치 가이드 (초기화는 별도 Phase) |
| 9 | vercel-react-best-practices | vercel-labs/agent-skills (Vercel) | React/Next.js 성능 베스트 프랙티스 |
| 10 | vercel-composition-patterns | vercel-labs/agent-skills (Vercel) | React 컴포지션/컴파운드 컴포넌트 패턴 |
| 11 | web-design-guidelines | vercel-labs/agent-skills (Vercel) | Web Interface Guidelines 기반 UI/접근성 리뷰 |
| 12 | web-animation-design | vercel-labs/open-agents (Vercel Labs) | 웹 애니메이션(이징/스프링/성능) 설계 |
| 13 | desktop-framework-electron | agents-inc/skills (Agents Inc) | Electron Main/Preload/Renderer, IPC/contextBridge, 네이티브 API, 패키징 |
| 14 | desktop-security-electron | agents-inc/skills (Agents Inc) | Electron 보안: fuses, ASAR 무결성, CSP, 권한/내비게이션 제한 |
| 15 | desktop-storage-electron | agents-inc/skills (Agents Inc) | Electron 저장소: userData, electron-store, better-sqlite3, safeStorage |
| 16 | systematic-debugging | obra/superpowers (Obra) | 체계적 디버깅 절차 (Superpowers 전체 프레임워크는 미설치) |
| 17 | verification-before-completion | obra/superpowers (Obra) | 완료 선언 전 검증 명령 실행 의무화 |
| 18 | code-review-and-quality | addyosmani/agent-skills (Addy Osmani) | 다축 코드 리뷰 |
| 19 | security-and-hardening | addyosmani/agent-skills (Addy Osmani) | OWASP 기반 취약점 하드닝/공급망 |
| 20 | ci-cd-and-automation | addyosmani/agent-skills (Addy Osmani) | CI/CD 파이프라인(GitHub Actions) 자동화 |
| 21 | ai-sdk | vercel/ai (Vercel) | AI SDK 기반 기능 구현 가이드(스트리밍/도구호출/RAG/구조화 출력). `use-ai-sdk`는 공식 저장소에 없어 공식 동등 스킬로 대체. 특정 SDK 사용을 프로젝트에 강제하지 않음 |
| 22 | find-skills | vercel-labs/skills (Vercel) | 스킬 탐색(`npx skills find`)용 |

Electron 스킬 확인 결과: Main/Preload/Renderer·IPC·contextBridge, `contextIsolation`/`sandbox`/`nodeIntegration: false` 등 공식 Electron 보안 가이드와 일치(약화 유도 없음). Windows 통합(네이티브 API)과 `userData`/SQLite/safeStorage를 다룸. ARM64/x64 호환성은 별도 언급이 적어 패키징 시 공식 문서(docs.electronjs.org)와 병행 확인 권장.

### 5절 조사 — 추가 전문 스킬 결론: **추가 설치 없음**

- SQLite/FTS5: 신뢰 가능한 공식 스킬 없음(`martinholovsky/claude-skills-generator` 등 서드파티만 존재). 대신 공식 문서 참조: https://www.sqlite.org/fts5.html , https://nodejs.org/api/sqlite.html (또는 better-sqlite3 공식)
- 파일 시스템/검색 인덱싱: 적합/신뢰 가능한 전용 스킬 확인 못함. 참조: Node `fs` 문서, Windows Search/USN(Chromium 기반 아님, 네이티브 연동 시 MS 문서)
- PDF.js/문서 파싱: 별도 신뢰 스킬 없음. 참조: https://mozilla.github.io/pdf.js/
- OAuth 2.0 / PKCE: 공식 제작자 스킬 없음(서드파티만 존재). 참조: https://datatracker.ietf.org/doc/html/rfc7636 (PKCE), https://www.oauth.com/
- Microsoft Graph API: microsoft org 스킬은 Kusto/Postgres용만 해당 없음. 참조: https://learn.microsoft.com/graph/overview
- Google Workspace API: `googleworkspace/cli`의 gws-* 스킬들은 85K+ 설치의 공식 org 제작이나, gws **CLI** 조작 스킬로 Electron 앱에 Google API를 내장하는 용도와 부적합 → 설치 안 함. 참조: https://developers.google.com/workspace/guides/create-credentials , https://developers.google.com/gmail/api , https://developers.google.com/calendar
- Electron 패키징(electron-builder/NSIS): 공식 스킬 없음(서드파티 452 installs 수준). 참조: https://www.electron.build/ , NSIS: https://nsis.sourceforge.io/
- Windows ARM64 호환성: 신뢰 가능한 전용 스킬 없음. 참조: https://learn.microsoft.com/windows/arm/apps32-arm64-about , Electron ARM64: https://www.electronjs.org/docs/latest/tutorial/application-distribution
- 접근성/성능: web-design-guidelines(접근성 리뷰 포함)로 커버. 참조: https://www.w3.org/WAI/ARIA/apg/

## 3. MCP 서버 (`C:\studyhub\opencode.json`, OpenCode V2 스키마 `mcp.servers`)

상태: `disabled:true` = 등록됨·비활성(필요 시 `/mcps`로 연결). Context7만 기본 활성.

| MCP | 출처 | 전송/명령 | 상태 | 검증 |
| --- | --- | --- | --- | --- |
| **Context7** (upstash/context7) | https://github.com/upstash/context7 · 원격 https://mcp.context7.com/mcp | remote, `oauth:false`(무키 익명 사용) | **활성·연결됨** | `opencode mcp list` → connected. 공개 문서 조회(React resolve-library-id) 정상 |
| Playwright (`@playwright/mcp` 0.0.85) | https://github.com/microsoft/playwright-mcp | local `npx.cmd -y @playwright/mcp@0.0.85 --isolated` | **비활성** (검증 후 재비활성화) | 일시 활성화 → connected(25 tools) 확인 → disabled:true로 복원 |
| shadcn (`shadcn` 4.23.0) | https://ui.shadcn.com/docs/mcp | local `npx.cmd -y shadcn@4.23.0 mcp` | **비활성** (검증 후 재비활성화) | 일시 활성화 → connected(7 tools) 확인 → disabled:true로 복원. **주의: shadcn 프로젝트 초기화/컴포넌트 설치/components.json 미실행 — MCP 등록만 수행** |
| Chrome DevTools (`chrome-devtools-mcp` 1.13.0) | https://github.com/ChromeDevTools/chrome-devtools-mcp | local `npx.cmd -y chrome-devtools-mcp@1.13.0 --no-usage-statistics --no-performance-crux --isolated` + env `CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1`, `CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1` | **비활성** (검증 후 재비활성화) | 일시 활성화 → connected(33 tools) 확인 → disabled:true로 복원. CrUX 전송·사용 통계·업데이트 체크 비활성화, 임시 프로필(`--isolated`)로 사용자 브라우저/로그인 세션 미연결 |
| GitHub (github/github-mcp-server) | https://github.com/github/github-mcp-server · 원격 https://api.githubcopilot.com/mcp/ | remote (OAuth 기본, 토큰 미저장) | **비활성·인증 필요** | `opencode mcp list` → needs authentication. 인증은 사용자가 `/mcps`에서 Sign in 수행. push/릴리스/외부 변경 미수행. Docker 미설치로 로컬 방식 불가 |

공통 보안: Filesystem/Shell/컴퓨터제어 MCP 미설치. 실제 사용자 Chrome 프로필 연결 금지(`--isolated`/`--user-data-dir` 기본값 준수). GitHub 토큰 등 비밀값은 opencode.json에 평문 저장하지 않음(필요 시 `{env:VAR}` 사용).

## 4. 별도 준비/주의 사항

- **Node 포터블 경로**: 배경 서비스에 Node가 PATH로 없으므로 opencode.json의 로컬 서버 `environment.PATH`가 포터블 설치 경로를 가리킴. Node 재설치 시 갱신 필요. 장기적으로는 Node LTS를 시스템 설치(관리자 권한 필요)하고 `environment.PATH`를 제거하는 것을 권장.
- **Playwright 브라우저 바이너리**: 연결 검증만 수행. 실제 GUI 테스트 전 `npx playwright install chromium`(또는 `--browser chrome` 사용 — Chrome은 설치됨) 필요. 다수 브라우저 다운로드는 하지 않음.
- **일반 브라우저 테스트 ≠ Electron E2E**: Playwright MCP는 웹 페이지 자동화용. Electron 앱 E2E는 `playwright`의 `_electron` 지원 또는 Spectron 계열 도구를 별도 구성해야 함.
- **Context7 무키 사용**: 익명(레이트 리밋) 모드. 더 높은 한도는 https://context7.com/dashboard 에서 무료 API 키 발급 후 `Authorization: Bearer {env:CONTEXT7_API_KEY}` + `oauth:false` 조합 권장. 키를 설정 파일에 평문 저장하지 말 것.
- **GitHub MCP**: 인증 전까지 도구 사용 불가. 인증 시 `/mcps` → github → Sign in (OAuth). 미인증 상태로 등록만 유지.
- **신규 MCP/스킬 인식**: 이번 세션에서 Context7/shadcn/playwright/chrome-devtools가 실제로 도구로 로드됨을 확인. 다른 세션/재시작 후에도 `.agents/skills`는 OpenCode가 프로젝트 경로로 자동 검색함.
- **shadcn MCP vs shadcn 초기화**: 구분됨. `shadcn mcp`는 컴포넌트 검색/조회/추가 명령 생성만 하며, `init`/`add` 실행 및 components.json/Tailwind/React 코드 생성 없음. GUI 개발 Phase에서 별도 진행.
- **ARM64 + 네이티브 모듈**: better-sqlite3 등 네이티브 모듈은 `@electron/rebuild` 필요(desktop-storage-electron 스킬 참조).
- **텔레메트리**: skills CLI는 `DISABLE_TELEMETRY=1`로 실행(설치 시점). chrome-devtools는 통계/CrUX/업데이트체크 비활성화.

## 5. 검증 결과 요약

- 스킬 설치: 22/22 성공, SKILL.md 존재 확인, `.agents/skills`에 저장, skills-lock.json v2 기록.
- MCP: Context7 연결 확인(공개 문서 조회). Playwright/shadcn/chrome-devtools 연결 가능 확인 후 비활성 복원. GitHub 인증 필요(비활성 유지).
- 금지 파일/디렉터리 생성 없음 (package.json, node_modules, src/, components.json 등). `C:\studyhub` 변경 파일: `.agents/skills/**`, `skills-lock.json`, `opencode.json`, `DEV_TOOLS.md`.
