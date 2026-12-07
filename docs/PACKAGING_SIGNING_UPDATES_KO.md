# StudyHub Windows 패키징·서명·업데이트 안내 (GOAL-10-1)

작성: 2026-11-25 · 기준 커밋(직전): `01640f1` · **공개 배포/서명/태그/푸시 없음**

## 1. 빌드 산출물

| 아키텍처 | 산출물 | 크기 | SHA-256 |
|---|---|---|---|
| ARM64 | `dist/StudyHub-Setup-1.0.0-rc.7-arm64.exe` | 156.8 MB (164,691,839 B) | `97fe536b8ef494f1742e1e6ba69b885f20ca1187860133b40229b14dc44338ed` |
| x64 | `dist/StudyHub-Setup-1.0.0-rc.7-x64.exe` | 162.4 MB (170,527,506 B) | `c0702da55274529f4b123222cfaa726cd008cfcdba4d365b8105b4aa678242c9` |

확인 명령: `node -e "... crypto.createHash('sha256') ..."`, PE 헤더 `Machine` 직접 판독.

- NSIS 설치 프로그램 자체는 32비트(0x14c)이며, 내부 앱 실행 파일은 아키텍처별로 다르다.
  - `dist/win-arm64-unpacked/StudyHub.exe` → PE `aa64` (ARM64)
  - `dist/win-unpacked/StudyHub.exe` → PE `8664` (x64)
- better-sqlite3 v13의 `prebuilds/win32-{arm64,x64}.node`를 `app.asar.unpacked`에 포함하고,
  `npmRebuild: false`로 불필요한 소스 리빌드를 비활성화했다. 런타임은 해당 아키텍처 파일만 로드한다.
- PDF 워커(`pdf.worker-*.mjs`), OCR 워커, `resources/tessdata/{kor,eng}.traineddata`,
  `resources/tray-icon.png`, 다중해상도 `resources/app-icon.ico`가 패키지에 포함된다.
  앱 아이콘 생성: `node scripts/make-app-icon.mjs`.

### 패키징 설정
`electron-builder.yml`:
- `appId: com.studyhub.desktop`, `productName: StudyHub`, 버전 `0.1.0`, 다중해상도 아이콘
- `nsis.oneClick: false`, `perMachine: false`, `allowElevation: false` → **사용자별 설치, 관리자 권한 불필요**
- `createStartMenuShortcut: true`, `createDesktopShortcut: true`, `menuCategory: false`
- `deleteAppDataOnUninstall: false` → **제거 시 사용자 데이터 유지(기본)**
- artifactName: `StudyHub-Setup-${version}-${arch}.${ext}`
- `publish: null` → 공개 업데이트 피드/배포 **비활성**
- `win.verifyUpdateCodeSignature: true` → 서명 검증 유지(해제하지 않음)

## 2. 설치·데이터 안전

- 격리 사용자 프로필에서 패키징된 ARM64 앱을 실행해 `appGetInfo()`가
  `{arch:'arm64', electron:'45.3.4', appVersion:'0.1.0'}`를 반환하고 대시보드/검색/설정/IPC가 정상 동작함을 확인.
  스모크: `out/p10-packaged-smoke.cjs` → `PACKAGED_ERRORS []`.
- 동일 userData에서 할 일 생성 + 설정 변경 후 재시작:
  `DATA_PERSIST {"foundInDashboard":true,"todayTasks":1,"ocrAutoEnabled":true}` →
  SQLite/설정이 패키징 앱 재시작 후에도 유지됨.
- 스키마 마이그레이션은 `main/db/service.ts`가 트랜잭션 + pre-migration 백업을 수행하며,
  손상/버전불일치 시 원본을 보존한다(GOAL-9-2 `database.test.ts`, `backup.test.ts` 통과).
- 롤백 호환: 마이그레이션은 비파괴追加(v16까지)이며 이전 버전 DB를 열 수 있다.
  실패 시 `backups/`의 pre-migration 백업으로 복원하고 이전 설치 프로그램으로 되돌린다.
-재설치/제거 시 `%APPDATA%\studyhub`는 삭제하지 않는다(`deleteAppDataOnUninstall: false`).
  사용자가 명시적으로 요청한 경우에만 백업/초기화 UI를 통해 삭제한다.

### NSIS 설치·기능·제거 E2E (격리 프로필)
`out/p10-installed-app-probe.cjs`로 ARM64 설치 프로그램을 `StudyHub-Setup-...exe /S /D=<임시 폴더>`로
조용히 설치한 뒤, 설치된 실행 파일을 격리 userData로 기동해 다음을 확인했다.
```
INSTALL_EXE true
INSTALLED_INFO {"arch":"arm64","version":"0.1.0","tray":true,"shortcut":"Alt+Space"}
INSTALLED_SEARCH {"hits":4,"viewerOpened":true}
INSTALLED_WORKFLOW {"toggled":true,"providerCount":0,"aiLocalOnly":true}
INSTALLED_QUICK_SEARCH {"hash":"#/search","quick":true}
RESTART_PERSIST {"found":true,"status":"done","aiLocalOnly":true}
UNINSTALLER_EXISTS true
AFTER_UNINSTALL {"installExeGone":true,"userDataFiles":25,"dbFiles":["studyhub.db"]}
```
검색(4건) → 문서 뷰어 열기 → 학습 할 일 생성/토글 → AI 설정(로컬 전용) → 트레이 상태와
전역 단축키(Alt+Space)까지 **설치된 앱**에서 동작했고, 재시작 후 할 일/설정이 유지되었으며,
조용히 제거한 뒤에도 userData/SQLite는 남아 있다. 실제 Windows 시작 메뉴/바탕화면 바로가기
렌더링은 자동 검증하지 않았다.

### 패키징 앱 마이그레이션·롤백 리허설
`out/p10-migration-probe.cjs`가 일회용 userData에서 다음을 수행했다.
```
DB_STATE fresh-v16                → version 16 / integrity ok / affected 컬럼 있음
DB_STATE simulated-v15            → version 15 / integrity ok / affected 컬럼 없음 (데이터 유지)
PACKAGED_MIGRATION_DATA           → {"survived":true}
DB_STATE after-packaged-migration → version 16 / integrity ok / affected 컬럼 복원
DB_STATE restored-backup          → pre-migration 백업 복원, version 16 / integrity ok
DB_STATE after-rollback-relaunch  → version 16 / integrity ok / 데이터 유지
ROLLBACK_RESULT                   → {"dataIntact":true,"version":16,"hasAffected":true}
MIGRATION_OK true
```
v16 → v15 강등(affected 컬럼 + `schema_migrations` 행 제거) 후 패키징된 ARM64 앱을 기동하면
자동으로 v16으로 재마이그레이션되고 데이터가 유지된다. pre-migration 백업을 복원해 재기동해도
동일하게 무결성과 데이터가 보존된다. WAL은 사본 생성 전 `wal_checkpoint(TRUNCATE)` 후 정리했다.

## 3. 업데이트 파이프라인

- `main/updates/service.ts`는 `electron-updater`의 `NsisUpdater`로 안정, 베타, 개발 채널을 확인한다.
- **신뢰 피드만 사용**: 패키징 시 생성되는 `app-update.yml`, 또는 격리 E2E에서만
  `STUDYHUB_TEST_UPDATE_FEED`로 지정한 로컬 주소. 렌더러는 피드 URL을 지정할 수 없다.
- 업데이트 확인은 자동 또는 수동으로 실행할 수 있다. 다운로드와 재시작 설치는 사용자의 버튼 입력으로 진행한다.
- UI(설정→업데이트): 상태 메시지, 진행률(%), `업데이트 확인` / `다운로드` / `재시작하여 설치` 버튼.
  이벤트는 `update:event`로 Main→Renderer push.
- 실패 시 한국어 오류 메시지와 `error` 상태를 표시하며, 서명 검증은 끄지 않는다.
- 기본 로컬 빌드는 `publish: null` 설정으로 패키징되며, 설정 화면에서 업데이트 피드가 없다고 표시한다.

### 로컬 피드 검증(외부 네트워크 없음)
`out/p10-update-probe.cjs`가 `127.0.0.1` 임시 HTTP 서버로 `latest*.yml`과 더미 설치 파일을 제공:
```
initial    → {"state":"idle"}
check(0.2.0) → {"state":"available","version":"0.2.0"}
download   → {"state":"downloaded","version":"0.2.0","percent":100}
2차 download → "먼저 업데이트를 확인해 주세요" (상태 idle)
install    → recommit 확인 후 quitAndInstall 호출 (UPDATE_INSTALL_CONSENT 로그)
check(0.1.0) → {"state":"not-available","message":"현재 최신 버전입니다."}
잘못된 피드 → {"state":"error","message":"업데이트 확인에 실패했습니다..."}
```
`dev-app-update.yml`은 테스트 중에만 생성하고 삭제했다(저장소에 없음).

### GitHub Releases 연결

공개 소스 저장소 `skyb85993/studyhub-source`에서 소스와 빌드 워크플로를 관리한다. 공개 배포 저장소 `skyb85993/studyhub-releases`에는 설치 파일, 블록맵, 메타데이터만 게시한다. 새 배포 저장소를 만들 때 README로 초기 커밋을 만들어 둔다. 앱은 배포 저장소의 공개 릴리스를 인증 없이 조회하고, 선택한 채널에서 현재 PC에 맞는 설치 파일이 있는 최신 버전의 태그를 사용한다.

#### 자체 업데이트 키를 사용하는 빌드

SignPath 연결을 기다리는 동안 Windows 인증서 없이 업데이트 피드를 구성할 수 있다. 이 빌드는 Ed25519 공개키를 앱에 포함한다. 앱은 해당 키로 서명된 JSON에서 저장소, 채널, 아키텍처, 버전, 설치 파일명과 SHA-512를 검증하고 실행 직전 파일을 다시 검사한다. 설치 파일에는 Windows Authenticode 서명이 없어 PC의 Windows 실행 정책이 설치를 차단할 수 있다.

전용 키는 한 번만 만든다. 개인 키는 저장소나 설치 파일에 넣지 않고 제한된 접근 권한과 복구 가능한 백업을 갖춘 위치에 보관한다.

```powershell
$keyDir = Join-Path $env:LOCALAPPDATA "StudyHubReleaseKeys"
node scripts/sign-update-manifests.mjs keygen $keyDir
$env:STUDYHUB_RELEASE_REPOSITORY = "skyb85993/studyhub-releases"
$publicKey = Join-Path $keyDir "update-public.der"
npm run build
./scripts/build-update-installer.ps1 -Architecture arm64 -Channel beta -ManifestPublicKey $publicKey
./scripts/build-update-installer.ps1 -Architecture x64 -Channel beta -ManifestPublicKey $publicKey

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$env:STUDYHUB_UPDATE_SIGNING_KEY_FILE = Join-Path $keyDir "update-private.pem"
try {
    node scripts/sign-update-manifests.mjs sign dist beta $env:STUDYHUB_RELEASE_REPOSITORY $version $publicKey arm64 x64
} finally {
    Remove-Item Env:STUDYHUB_UPDATE_SIGNING_KEY_FILE
}
```

공개 승인을 받은 뒤 해당 버전의 사전 출시 릴리스에 두 설치 파일과 아키텍처별 `*.manifest.json` 및 `*.manifest.json.sig` 파일을 추가한다. 이 방식은 전체 설치 파일을 다운로드한다. 기존 `rc.11` 사용자에게는 공개키가 포함된 버전을 한 번 직접 설치하게 안내한다. 이후 Windows 코드 서명도 사용하게 되면 기존 설치본을 위해 자체 키로 서명한 메타데이터를 계속 제공한다.

비공개 저장소의 `update-rehearsal/manifest` 계열 브랜치는 임시 키로 두 아키텍처의 실제 설치와 업데이트를 검증한다.

#### SignPath 연동

SignPath Foundation의 승인을 받은 뒤 공개 소스 저장소를 GitHub.com Trusted Build System에 연결한다. SignPath 프로젝트에 [설치 파일 서명 설정](../.github/signpath/studyhub-installer.xml)을 등록하고 릴리스 서명 정책을 선택한다. 이 설정은 Actions가 올린 ZIP에서 지정한 ARM64 또는 x64 NSIS 설치 파일의 제품명과 버전을 확인한 후 Authenticode로 서명한다.

공개 소스 저장소의 **Settings → Secrets and variables → Actions**에 값을 등록한다.

| 종류 | 이름 | 값 |
| --- | --- | --- |
| Variable | `STUDYHUB_RELEASE_REPOSITORY` | 공개 배포 저장소의 `owner/repo` |
| Variable | `STUDYHUB_WINDOWS_PUBLISHER` | 실제 서명 인증서와 일치하는 게시자 이름 |
| Variable | `SIGNPATH_ORGANIZATION_ID` | SignPath 조직 ID |
| Variable | `SIGNPATH_PROJECT_SLUG` | SignPath 프로젝트 slug |
| Variable | `SIGNPATH_SIGNING_POLICY_SLUG` | 담당자 승인이 필요한 릴리스 서명 정책의 slug |
| Variable | `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` | 위 XML을 등록한 구성의 slug |
| Secret | `SIGNPATH_API_TOKEN` | 지정한 서명 정책에 요청을 제출할 수 있는 SignPath API 토큰 |
| Secret | `STUDYHUB_RELEASE_TOKEN` | 별도 공개 배포 저장소의 Contents 읽기·쓰기에만 접근하는 fine-grained PAT. 릴리스 초안을 만드는 경우 필요 |

Google 연결과 계정 로그인을 포함하는 설치본에는 `STUDYHUB_SUPABASE_URL`, `STUDYHUB_SUPABASE_PUBLISHABLE_KEY`, `STUDYHUB_GOOGLE_CLIENT_ID` 공개 설정을 함께 등록한다.

#### 비공개 리허설과 공개 업데이트 확인

1. 비공개 소스 저장소에서 **Windows update rehearsal**을 실행한다. Windows ARM64와 x64 실행기에서 임시 인증서로 설치본을 서명하여 루프백 피드의 다운그레이드, 파일 변조, 다른 게시자 거부와 실제 NSIS 업그레이드를 확인한다. 테스트는 GitHub-hosted 가상 머신에서 실행한다.
2. SignPath 연결 후 공개 소스 저장소에서 **Package (Windows ARM64/x64)**를 `channel: beta`, `prepare_update_feed: true`로 실행한다. SignPath에서 서명을 승인하면 Actions가 최종 설치 파일의 게시자, Authenticode, 제품명과 버전을 검사하고, SHA-512와 블록맵을 다시 생성한다. `create_release_draft: true`일 때 배포 저장소에는 초안이 생성된다.
3. 공개가 승인된 뒤 첫 서명 베타와 그 다음 서명 베타를 게시한다. 첫 서명 베타를 ARM64와 x64에 각각 직접 설치하고 **설정 → 업데이트 → 베타 → 업데이트 확인 → 다운로드 → 재시작하여 설치**를 실행한다. 다음 버전으로 변경되고 이용자 데이터가 유지되는지 확인한다. 기존 피드 없는 설치본은 첫 서명 베타를 한 번 직접 설치해야 한다.

| 채널 | 태그 규칙 | x64 메타데이터 | ARM64 메타데이터 |
|---|---|---|---|
| 안정 | `v1.0.0` | `latest.yml` | `latest-arm64.yml` |
| 베타 | `v1.0.0-rc.11` 또는 `v1.0.0-beta.11` | `beta.yml` | `beta-arm64.yml` |
| 개발 | `v1.0.0-dev.11` | `dev.yml` | `dev-arm64.yml` |

채널별 피드 URL은 앱을 빌드할 때 배포 저장소 이름에서 자동으로 생성한다. 앱과 워크플로는 아키텍처별 메타데이터와 서명된 설치 파일을 검사한다. 이미 게시한 파일은 유지하고 새 버전은 별도 태그로 게시한다.

## 4. CI/CD

- `.github/workflows/ci.yml`: PR/push에서 `typecheck → lint → test → build → npm audit --audit-level=high`.
- `.github/workflows/package.yml`:
  - `v*` 태그 또는 수동 dispatch로 x64/arm64 매트릭스 빌드, SHA-256 체크섬 생성,
    `actions/upload-artifact`로 30일 보관.
  - 수동 업데이트 피드 빌드는 서명 유효성, 게시자, 체크섬과 아키텍처별 메타데이터를 검사한 뒤 산출물을 보관한다. 선택하면 별도 공개 배포 저장소에 릴리스 초안을 생성하며, 공개 전환은 저장소에서 수행한다.

## 5. 서명·인증서·스마트 앱 컨트롤

| 결정 | 상태 | 권고 / 근거 |
|---|---|---|
| D-02 서명 인증서 | **미결정·미구매** | SmartScreen 평판 즉시 확보와 과거 SAC DLL 차단 이력을 고려하면 **EV 코드 서명 인증서 권장**. OV는 저렴하나 평판 적립 지연. 구매/발급/사용은 사용자 승인 후 |
| D-03 업데이트 피드 | **주소 미설정** | 공개 배포 저장소와 서명 정보는 배포 담당자가 설정 |
| 실제 서명 | **UNVERIFIED** | 인증서 없음. NSIS/StudyHub.exe/uninstaller에 "no code signing certificate configured, signing is skipped" 로그 확인 |
| 서명 설정 준비 | **준비 완료(실행 안 함)** | `electron-builder.signing.yml`이 `electron-builder.yml`을 상속하고 `win.signtoolOptions`에 `${env.WIN_CSC_LINK}` / `${env.WIN_CSC_KEY_PASSWORD}` / `${env.WIN_CSC_SHA1}`과 sha256을 설정. 더미 인증서로 config 로드·서명 단계 진입 확인(`spawn EPERM`으로 중단), 실제 서명은 수행하지 않음 |
| SAC 활성 클린 Windows 검증 | **UNVERIFIED** | 이 머신은 SAC 정책 상태 0(off). 서명 없는 네이티브 모듈 차단 이력(WDAC 3033/3077)이 있어, 승인된 인증서로 서명 후 클린 SAC 환경에서 재검증 필요 |

**서명되지 않은 설치 프로그램은 프로덕션 준비 완료가 아니다.** Windows SmartScreen 경고가 표시될 수 있으며
사용자가 수동으로 '추가 정보 → 실행'을 선택해야 한다. 보안 설정을 끄거나 서명 검증을 우회하지 않는다.

## 6. 검증 상태

- 통과: typecheck 0, lint 0, 전체 Vitest **487 passed / 5 skipped**, build 0,
  `npm audit --audit-level=high` 0(고위험 0). `npm audit` 전체는 **moderate 6건**으로
  모두 electron-builder 빌드 도구 체인(배포 런타임 아님). 해결책이 electron-builder 25.1.0 다운그레이드뿐이며
  이전 고위험 취약점을 재도입하므로 **현재 버전 유지**가 타당함.
- 패키징 앱 실행/데이터 보존/업데이트 로컬 피드: 위 증거 참조.
### 명시적 UNVERIFIED 항목과 다음 조치

| 항목 | 상태 | 사유 | 다음 조치(승인/환경 필요) |
|---|---|---|---|
| 네이티브 x64 실행 | **UNVERIFIED** | 이 머신은 ARM64 host. x64 설치 프로그램과 앱은 PE `8664`/에뮬레이션 기동만 확인 | x64 Windows 실기 또는 ARM64 VM에서 x64 전용 빌드 설치·기동 |
| 실제 Authenticode 서명 | **UNVERIFIED** | 인증서 미보유·미승인. 빌드 로그는 `signing is skipped` | D-02 결정 후 EV/OV 인증서 발급 → `electron-builder.signing.yml`로 서명 실행 |
| 서명 업데이트 검증 | **UNVERIFIED** | 서명된 설치 프로그램/공개 피드가 없어 `publisherName` 기반 검증을 실물로 확인하지 못함 | 서명 빌드 + 프라이빗 피드에서 `verifyUpdateCodeSignature` fail-closed 경로 검증 |
| 다운그레이드 차단 | **UNVERIFIED** | 로컬 피드에서 신규 버전(0.2.0)만 확인. 하위 버전 피드 및 `allowDowngrade` 경로 미시험 | 다운그레이드 yaml 픽스처로 거부/무시 동작 확인 |
| SAC 활성 클린 Windows | **UNVERIFIED** | 이 머신 SAC 정책 상태 0(off). 과거 WDAC 3033/3077 DLL 차단 이력 | 서명 완료 후 SAC 활성 클린 프로필에서 설치·기동·업데이트 확인 |
| 실제 공개 GitHub Releases 피드 | **UNVERIFIED** | `publish: null`, 계정/토큰/등록 승인 없음 | 공개 배포 저장소와 서명 설정 후 rc.11 → rc.12 업데이트 검증 |
| 실제 클라우드/AI API | **UNVERIFIED** | 자격증명/사용자 승인 없음(mock/local fixture만 사용) | 사용자가 로컬 서버/계정 승인 시 실호출 검증 |
| OneDrive 하이드레이션 | **UNVERIFIED** | 실제 온라인 전용 파일 승인 없음 | 승인된 특정 파일로 동의 후 다운로드 경로 확인 |
| 멀티모니터/DPI 실기, Phase 7 잔여 | **UNVERIFIED/미구현** | 단일 디스플레이, GOAL-7-5 미구현 항목 | 실기/별도 Goal에서 처리 |

위 항목은 **릴리스 블로커**로 간주하며, 승인된 인증서·실기·계정이 준비되기 전에는 공개 배포하지 않는다.
