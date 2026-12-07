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

#### 소스 저장소에 직접 설정할 항목

**Settings → Secrets and variables → Actions**에서 아래 항목을 등록한다.

| 종류 | 이름 | 값 |
|---|---|---|
| Variable | `STUDYHUB_RELEASE_REPOSITORY` | 공개 배포 저장소의 `owner/repo` |
| Variable | `STUDYHUB_WINDOWS_PUBLISHER` | Windows 코드 서명 인증서와 정확히 일치하는 게시자 이름 |
| Secret | `STUDYHUB_RELEASE_TOKEN` | 공개 배포 저장소 하나에만 접근하는 fine-grained PAT. 해당 저장소의 Repository permissions → Contents를 Read and write로 설정 |
| Secret | `STUDYHUB_WIN_CSC_LINK` | CI에서 사용할 수 있는 코드 서명용 `.pfx` 또는 `.p12` 파일을 Base64로 변환한 값 |
| Secret | `STUDYHUB_WIN_CSC_KEY_PASSWORD` | 위 인증서 파일의 내보내기 암호 |

로그인과 Google 서비스 연동도 포함하려면 공개 설정만 변수로 등록한다. `STUDYHUB_SUPABASE_URL`, `STUDYHUB_SUPABASE_PUBLISHABLE_KEY`(Publishable 또는 기존 anon), `STUDYHUB_GOOGLE_CLIENT_ID`(데스크톱 OAuth ID) 세 값을 함께 설정한다. 서비스 역할 키, OAuth Client Secret, 사용자 토큰은 배포 파일에 포함하면 안 된다.

Windows에서 인증서의 게시자 이름은 서명된 시험 파일을 우클릭해 **속성 → 디지털 서명**에서 확인할 수 있다. 인증서 파일을 GitHub Secret으로 등록할 때만 다음 PowerShell 명령으로 Base64 값을 클립보드에 복사한다. 경로는 실제 인증서 파일의 경로로 바꾼다.

```powershell
$certificatePath = (Resolve-Path -LiteralPath 'C:\secure\StudyHub-signing.pfx').Path
Set-Clipboard -Value ([Convert]::ToBase64String([IO.File]::ReadAllBytes($certificatePath)))
```

워크플로의 현재 서명 설정은 CI에서 사용할 수 있는 PFX/P12 방식이다. 내보내기가 불가능한 USB 토큰, HSM, 클라우드 서명은 발급사나 서비스에 맞는 별도 서명 설정이 필요하다. 자체 서명은 공개 설치본용 Windows 신뢰 서명을 대체하지 않는다.

#### 첫 설치와 실제 업데이트 확인

1. 소스 저장소에 이 변경을 반영한 뒤 **Actions → Package (Windows ARM64/x64) → Run workflow**를 연다. `channel: beta`, `prepare_update_feed: true`, `create_release_draft: true`로 실행한다. 초안 없이 빌드만 하려면 마지막 옵션을 끈다.
2. 배포 저장소 **Releases**에서 `v1.0.0-rc.11` 초안에 ARM64·x64 설치 파일과 두 블록맵, 두 메타데이터가 모두 있는지 확인하고 **Publish release**를 누른다. 초안은 설치된 앱에서 조회할 수 없다.
3. **rc.10에 피드 정보가 없으므로** 처음 한 번은 rc.11의 서명된 설치 파일로 직접 업그레이드한다. 앱의 **설정 → 업데이트 → 베타**를 선택한다.
4. 소스 버전을 `1.0.0-rc.12`로 올리고 같은 절차로 `v1.0.0-rc.12`를 게시한다. rc.11의 **업데이트 확인 → 다운로드 → 재시작하여 설치**를 실행하고 정보 화면에 rc.12가 표시되는지 확인한다. ARM64와 네이티브 x64에서 각각 확인한다.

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
