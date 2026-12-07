# RC-UX-01 설정·검증 가이드 (한국어)

## 1. 버전과 산출물

- 앱/설치 프로그램 버전: **1.0.0-rc.7** (의미론적 버전, prerelease).
- 설치 프로그램: `dist/StudyHub-Setup-1.0.0-rc.7-arm64.exe`, `dist/StudyHub-Setup-1.0.0-rc.7-x64.exe`.
- 언팩 앱: `dist/win-arm64-unpacked/StudyHub.exe`(PE `aa64`), `dist/win-unpacked/StudyHub.exe`(PE `8664`).
- 내부 앱은 ARM64 실기에서 검증, x64는 에뮬레이션 기동만 확인(네이티브 x64 UNVERIFIED).

## 2. 간편 로그인

- `설정 → 서비스 연동 → Microsoft로 시작하기 / Google로 시작하기` 두 버튼으로 시작합니다.
- 시스템 브라우저에서 공식 OAuth 화면이 열리고, 앱은 PKCE S256 + state + 127.0.0.1 루프백 콜백만 허용합니다.
- Client ID/secret 입력은 `고급: 자체 OAuth 앱 등록 (BYO)`에만 있습니다.
- 개발자 소유 등록 정보는 `STUDYHUB_DEV_MS_CLIENT_ID` / `STUDYHUB_DEV_GOOGLE_CLIENT_ID` 환경변수로 주입합니다.
  값이 없으면 로그인이 시작되지 않거나 오류가 표시되며 가짜 성공을 표시하지 않습니다.
- 자세한 등록 절차는 `docs/OAUTH_SETUP.md` 참조. 실제 계정 호출은 승인 대기.

## 3. AI 어시스턴트

- 왼쪽 대화 목록은 접기/펼치기 가능합니다(아이콘 버튼).
- 하단 플로팅 컴포저에 모델 선택(검색 가능, provider별 그룹), 근거 사용/첨부,
  에이전트 모드, 전송/취소가 모여 있습니다.
- API 키·엔드포인트·채팅/임베딩/추론 모델 파라미터는 `설정 → AI`로 이동했습니다.
- Enter 전송, Shift+Enter 줄바꿈, 한글 IME 조합 중에는 전송하지 않습니다.

## 4. 업데이트 채널

| 채널 | 설정값 | manifest |
|---|---|---|
| 안정 | `stable` | `latest.yml`, `latest-arm64.yml` |
| 베타 | `beta` | `beta.yml`, `beta-arm64.yml` |
| 개발 | `dev` | `dev.yml`, `dev-arm64.yml` |

- `설정 → 업데이트`에서 채널, 자동 확인/다운로드, 시작 시 확인을 명시적으로 켭니다(기본 OFF).
- 확인/다운로드/재시작 설치는 모두 사용자 승인이 필요합니다. 재시작 버튼은 두 번 눌러야 동작하며,
  첫 클릭에서 `studyhub:flush-saves`로 노트 초안을 저장합니다.
- 하위 버전(`allowDowngrade=false`)과 잘못된 아키텍처 manifest는 거부/무시됩니다.
- 로컬 검증 픽스처: `out/update-fixture/{stable,beta,dev}/` (각 yml + 설치 프로그램 + blockmap + SHA256SUMS).
  생성: `node scripts/generate-update-fixture.mjs`.
- 검증 결과: stable/beta `not-available`, 신규 `1.0.0-rc.7` beta `available`,
  다운그레이드 `0.1.0` 및 arm64 manifest 누락 `not-available` 거부.
  blockmap 포함/미포함 모두 다운로드 `downloaded(100%)` 성공(차분 경로 + full-download 폴백).
- 설치 프로그램(`/S`)으로 설치 → 노트/설정 생성 → 재시작 후 유지 → 제거 후 DB 유지 확인.

## 5. GitHub Releases 준비 (미실행)

- 저장소 원격이 설정되어 있지 않아 게시 대상 owner/repo가 **미확정**입니다.
  소유자가 `STUDYHUB_REPO_OWNER` / `STUDYHUB_REPO_NAME`을 제공해야 합니다.
- `electron-builder.publish.yml`은 env 기반 게시 설정 템플릿이며, 기본 `electron-builder.yml`은
  `publish: null`로 공개 업데이트를 비활성화합니다. 토큰은 저장소에 넣지 않고 CI secret으로만 전달합니다.
- `.github/workflows/package.yml`은 태그/수동 실행 시 x64+ARM64 매트릭스 빌드, 체크섬,
  아티팩트 보관을 수행하고 게시 job은 명시적으로 중단됩니다.
- 실제 서명, SAC 클린 검증, 공개 피드 업로드는 인증서/저장소/승인 대기로 **UNVERIFIED**입니다.
- 서명 실패(fail-closed) 실물 검증도 인증서가 없어 수행하지 못했습니다. 개발 픽스처에 잘못된
  `publisherName`을 넣어 시도했으나 서명되지 않은 빌드에서는 거부 경로가 발동하지 않아
  **UNVERIFIED**로 기록합니다(실서명 빌드에서 재검증 필요).
- 모의 OAuth는 단위 테스트 16건(PKCE/state/콜백/계정 격리)으로 검증했고, GUI에서는
  등록 정보 부재 시 계정 수 변화 0건(가짜 성공 없음)만 확인했습니다.
  실제 로그인 완주는 사용자 계정/등록 정보 승인 대기입니다.
