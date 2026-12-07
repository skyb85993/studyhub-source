# StudyHub v1.0 릴리스 준비 상태 보고서 (GOAL-10-2)

작성: 2026-11-25 · 기준 커밋: `ef900d6` · **결론: 배포 불가 (릴리스 블로커 존재)**

이 보고서는 구현 완료와 릴리스 준비를 분리한다. 기능 구현은 대부분 완료되었으나,
서명·실기·실계정 검증이 남아 있어 **프로덕션 준비 완료로 선언하지 않는다**.

## 1. 요구사항별 판정 매트릭스

| 요구사항 | 구현 | 릴리스 준비 | 근거 |
|---|---|---|---|
| SPEC-DIST-001 ARM64/x64 NSIS 별도 설치 | 완료 | **PASS** | 두 설치 프로그램 빌드, PE `aa64`/`8664`, `/S` 설치 확인 |
| SPEC-DIST-002 아이콘·바로가기·제거·데이터 보존 | 완료 | **PARTIAL PASS** | 다중해상도 ICO, 시작/바탕화면 바로가기 설정, `/S` 제거 후 userData 유지 확인. 바로가기 **렌더링** 자동 검증 없음 |
| SPEC-DIST-003 electron-updater 안정 채널 | 완료 | **PARTIAL PASS** | 로컬 피드 idle→available→downloaded→consent, not-available/error 확인. 공개 피드 비활성, 실제 Releases 미검증 |
| SPEC-DIST-004 데이터·마이그레이션·롤백 | 완료 | **PASS** | v16→v15→재마이그레이션, pre-migration 백업 복원 `MIGRATION_OK true`, 재시작 데이터 유지 |
| SPEC-DIST-005 코드 서명 준비 | 설정 준비 완료 | **UNVERIFIED** | `electron-builder.signing.yml` env 기반, 실제 서명/인증서 없음 |
| SPEC-DIST-006 GitHub Actions 매트릭스·게시 게이팅 | 완료 | **PASS(파일)** | `ci.yml`, `package.yml` 작성. 워크플로 실행/태그/업로드는 미실시 |
| SPEC-DIST-007 릴리스 노트·가이드·절차서 | 완료 | **PASS** | `RELEASE_NOTES.md`, `USER_GUIDE.md`, `PACKAGING_SIGNING_UPDATES_KO.md` |
| SPEC-DIST-008 x64↔ARM64 아키텍처 검증 | 부분 | **UNVERIFIED** | ARM64 실기 PASS, x64는 에뮬레이션 기동만 |
| SPEC-SEC-001~010 | 구현 완료 | **PASS(감사)** | GOAL-9-2 101개 보안/복구 대상 테스트 통과, npm audit 고위험 0, moderate 6은 빌드 도구 |
| SPEC-A11Y-001~008 | 구현 완료 | **PARTIAL PASS** | axe 치명/심각 0, DPI 모의 100~175% PASS, NVDA 실기 UNVERIFIED |
| SPEC-PERF-001~008 | 측정 완료 | **PARTIAL PASS** | 8개 목표 중 7개 충족, 24시간 실행/배터리/x64 UNVERIFIED (`PERFORMANCE_REPORT.md`) |
| 요청 토큰/비용 상한 | 완료 | **PASS** | `agent.test.ts` 5000>4000 토큰, 1.0>0.5 비용에서 `stopped='limit'`, 도구 0건 |
| skipped 회귀 5건 | 의도적 skip | **PASS** | 플래그 전용 벤치, GOAL-9-1에서 각 플래그로 실행 통과 |

`FAIL` 판정은 없다. 미충족은 모두 `UNVERIFIED`/`DEFERRED`로 분류했다.

## 2. 구현 완료 vs 릴리스 준비

- **구현 완료**: 설치/업데이트 파이프라인 문서와 코드, CI 워크플로, 사용자 가이드,
  릴리스 노트, 업데이트 동의 UI, 마이그레이션/복구 경로.
- **릴리스 준비 미달**: 서명 인증서, 서명된 업데이트 검증, 다운그레이드 차단 실험,
  SAC 활성 클린 Windows, 네이티브 x64, 실제 공개 피드/계정.
- **배포 상태**: 공개 저장소 업로드·태그·릴리스·패키지 서명 모두 미수행.

## 3. 미결 결정

| 결정 | 상태 | 필요한 것 |
|---|---|---|
| D-02 코드 서명 인증서 | **미결정** | EV 권장(OV는 평판 지연). 인증서 종류·구매·보관 위치 승인 |
| D-03 업데이트 피드 | **미결정** | 프라이빗 GitHub Releases + CI secret 토큰 또는 S3 선택 승인 |
| D-10 앱 라이선스 | **미결정** | 현재 `UNLICENSED`. MIT/독점 중 선택과 크레딧 정책 승인. 크레딧은 `docs/THIRD_PARTY_LICENSES.md`에 이미 정리 |

## 4. 릴리스 블로커와 수락 절차

| 블로커 | 필요한 리소스 | 수락 절차 |
|---|---|---|
| Authenticode 서명 | D-02 결정, EV/OV 인증서, 안전한 키 보관 | `electron-builder.signing.yml`로 ARM64/x64 설치 프로그램·exe·uninstaller 서명 → `signtool verify` |
| SAC 클린 검증 | 서명 빌드, SAC 활성 클린 프로필/VM | 설치→기동→업데이트→재부팅에서 차단 이력(3033/3077) 없음 확인 |
| 서명 업데이트 검증 | 서명 빌드 + 프라이빗 피드 | `publisherName` 불일치/서명 없는 설치 프로그램 거부 확인(fail-closed) |
| 다운그레이드 차단 | 하위 버전 latest.yml 픽스처 | 하위 버전이 무시되거나 명시 거부되는지 확인 |
| 네이티브 x64 | x64 Windows 실기 또는 VM | x64 설치 프로그램 설치→기동→검색/뷰어 확인(에뮬레이션 아님) |
| 실제 AI/클라우드 | 사용자 계정·Client ID·로컬 모델 서버 승인 | 승인 후 LM Studio/Ollama/Graph/Google 호출 및 OneDrive 하이드레이션 확인 |
| GitHub 업데이트 저장소 | 소유자 제공 owner/repo + 인증 | `electron-builder.publish.yml`에 env 주입 후 스테이징 피드에서 채널 manifest 검증 |
| 서명 실패 fail-closed | 실제 Authenticode 서명 빌드/인증서 | 서명 빌드 + 잘못된 publisherName/변조 installer로 거부 확인(개발 unsigned fixture에서는 발동 안 함) |
| Google OAuth 실로그인 | Google 데스크톱 OAuth Client ID + Supabase URL/publishable key | 시스템 브라우저 → 루프백 콜백 → safeStorage 세션까지 실계정 승인 후 검증 (Microsoft Entra는 현재 범위 제외) |
| Phase 7 잔여 | 별도 Goal | `.docx` 내보내기·자동 태깅 사용량 이력 삭제 구현/검증 |

## 5. 산출물(재빌드 없이 확인)

```
StudyHub-Setup-1.0.0-rc.7-arm64.exe  156.8MB  sha256 97fe536b8ef494f1742e1e6ba69b885f20ca1187860133b40229b14dc44338ed
StudyHub-Setup-1.0.0-rc.7-x64.exe    162.4MB  sha256 c0702da55274529f4b123222cfaa726cd008cfcdba4d365b8105b4aa678242c9
```
문서 체크섬과 실제 파일 일치(`docMatch true`) 확인. 내부 PE `aa64`/`8664`.

## 6. 배포 지시서(실행하지 않음)

1. D-02/D-03/D-10 승인을 받는다.
2. 승인된 인증서로 `npx electron-builder --win --arm64 --config electron-builder.signing.yml --publish never` 및 x64 동일 실행.
3. 서명 검증, SAC 클린 VM, 다운그레이드 차단, x64 실기를 위 수락 절차대로 수행한다.
4. `package.yml`의 `publish_feed` 게이트를 켜기 전에 저장소/토큰/릴리스 권한을 확인한다.
5. **사용자 명시 승인 후에만** 태그 생성/푸시/Releases 업로드를 수행한다.
6. 공개 후 체크섬과 릴리스 노트를 대조하고 실패 시 이전 설치 프로그램으로 롤백한다.

이 단계는 문서화만 되어 있으며 이번 Goal에서는 **어떤 단계도 실행하지 않았다**.

## 7. 최종 결정

**릴리스 준비 상태: NOT READY.** 구현은 완료 수준이나 위 블로커가 해소되기 전까지
프로덕션 배포, 서명 실행, 공개 업로드를 하지 않는다.
