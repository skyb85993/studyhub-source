# StudyHub v1.0 RC 릴리스 노트

작성: 2026-11-26 · 앱 버전: **1.0.0-rc.7** · 기준: RC-UX-01

> **상태: 릴리스 후보(RC). 공개 배포·서명 없음.** 실제 서명, 네이티브 x64 실기,
> 실제 클라우드/AI API는 검증되지 않았으므로 "완료"로 광고하지 않습니다.

## 1. 이 릴리스에 포함된 기능

- **Windows 패키징**: ARM64/x64 별도 NSIS 설치 프로그램, 사용자별 설치(권한 상승 없음),
  시작 메뉴/바탕화면 바로가기, 제거 시 데이터 보존.
- **로컬 검색·색인**: FTS5 기반 파일명/본문 검색, 100k 파일 벤치 where p95 144ms,
  이벤트 기반 증분 색인, 취소/일시정지/재개.
- **문서**: PDF/DOCX/PPTX/TXT/MD/CSV 뷰어, 본문 위치 이동, 태그·북마크, 로컬 OCR(한/영).
- **학습 관리**: 과목/강의/할 일/시험/캘린더/노트/오답노트, 휴지통·복원, 복습 알림.
- **대시보드**: 실데이터 위젯, 표시/숨김·순서·크기·초기화, 재시작 유지.
- **Windows 통합**: 트레이, 전역 단축키(Alt+Space), 자동 시작, 백그라운드 작업, 알림/방해 금지.
- **AI/RAG/에이전트**: 로컬 전용 기본, 공급자/스트리밍/취소, 인용 기반 RAG,
  승인 바인딩·1회성 되돌리기·요청 토큰/비용 상한.
- **안정성**: WAL·트랜잭션, pre-migration 백업, 비정상 종료 복구 배너, 백업/복원 UI.
- **업데이트 파이프라인**: 안정 채널, 명시적 확인/다운로드/재시작 동의, 로컬 피드 검증 완료.
- **품질/보안**: SPEC-SEC-001~010 / SPEC-A11Y-001~008 감사, npm audit 고위험 0.
- **RC-UX-01**: Microsoft/Google 간편 로그인, 플로팅 AI 컴포저·검색형 모델 선택, 중립 UI 토큰,
  안정/베타/개발 채널과 2단계 안전 재시작.

## 2. 지원 플랫폼

| 항목 | 상태 |
|---|---|
| Windows 11 ARM64 네이티브 | 지원·실기 검증 완료 |
| Windows 11 x64 네이티브 | 설치 프로그램 제공, **실기 검증 UNVERIFIED**(ARM64 에뮬레이션 기동만 확인) |
| Windows 10 / 다른 OS | 미검증 |
| Node.js 개발 환경 | v24.22.3 포터블(빌드/테스트 전용) |

## 3. 설치·업데이트·제거

- 설치: `StudyHub-Setup-1.0.0-rc.7-<arch>.exe /S /D=<대상 폴더>` 또는 GUI.
- 업데이트: 설정 → 업데이트에서 사용자가 직접 확인/다운로드/재시작 설치를 승인.
- 롤백: 마이그레이션 전 백업(`backups/`) 복원 후 이전 설치 프로그램 재설치.
- 제거: 프로그램 추가/제거 또는 설치 폴더의 `Uninstall StudyHub.exe /S`.
  `%APPDATA%\studyhub`는 유지됩니다.

자세한 절차와 체크섬은 `docs/PACKAGING_SIGNING_UPDATES_KO.md`,
사용 절차는 `docs/USER_GUIDE.md` 참조.

## 4. 산출물 체크섬

| 파일 | 크기 | SHA-256 |
|---|---|---|
| `dist/StudyHub-Setup-1.0.0-rc.7-arm64.exe` | 156.8 MB | `97fe536b8ef494f1742e1e6ba69b885f20ca1187860133b40229b14dc44338ed` |
| `dist/StudyHub-Setup-1.0.0-rc.7-x64.exe` | 162.4 MB | `c0702da55274529f4b123222cfaa726cd008cfcdba4d365b8105b4aa678242c9` |

내부 앱 PE: ARM64 `aa64`, x64 `8664`. 설치 프로그램 PE는 32비트 NSIS 스텁입니다.

## 5. 검증 요약

- 전체 Vitest: **487 passed / 5 skipped (492)**. skipped 5건은 플래그 전용 벤치(`SEARCH_BENCH`,
  `DOC_BENCH`, `RAG_BENCH`, `EXTRACT_BENCH`, `SCALE_TEST`)이며 GOAL-9-1에서 각 플래그로 실행 통과.
- typecheck/lint/build 0, `npm audit --audit-level=high` 0. 전체 moderate 6건은 빌드 도구 체인.
- 클린 프로필 E2E: 설치→온보딩→폴더 선택→색인(5 files)→검색(5 hits)→뷰어→노트 생성→
  재시작 후 노트/설정/루트 유지→제거 후 DB 유지.
- 패키징 앱에서 v16→v15 강등/재마이그레이션/백업 복원 `MIGRATION_OK true`.
- 로컬 업데이트 피드: idle→available→downloaded→설치 동의, not-available, error 경로 확인.

## 6. 계정·동기화 (ACCOUNT-ALL, Google 전용)

- 로컬 우선 SQLite + Supabase/PostgreSQL 기반(v18), Google 데스크톱 OAuth(PKCE/state/루프백),
  safeStorage 세션, 증분 양방향 동기화, 충돌 선택 UI, 기기/프로필 관리, 토큰 비포함 내보내기와 명시 삭제.
- Microsoft Entra/To Do/OneDrive API는 현재 범위 제외(코드·데이터·로컬 OneDrive 색인 유지).
- 실제 Google/Supabase 자격증명, 스테이징 쓰기, RLS 적용은 사용자 승인 대기 — UNVERIFIED.

## 7. 알려진 문제 / 제한

- **서명 없음**: SmartScreen 경고 가능. 프로덕션 준비 완료가 아님.
- **SAC**: 서명 없는 네이티브 모듈 차단 이력(WDAC 3033/3077)이 있어 클린 SAC 환경 검증 필요.
- **x64**: 네이티브 실기 미검증(에뮬레이션만 확인).
- **실제 연동**: Microsoft/Google 계정·LM Studio/Ollama·OneDrive 하이드레이션은 승인/환경 부재로 UNVERIFIED.
- **업데이트 피드**: 공개 배포 비활성(`publish: null`), 서명 피드/다운그레이드 검증 미실시.
- **접근성**: NVDA 실기 검사 미실시(NVDA 미설치). axe 치명/심각 0건은 통과.
- **Phase 7 잔여**: `.docx` 학습 내보내기, 자동 태깅 제안, 사용량 이력 전체 삭제는 미구현.
- **D-09**: DB 암호화(SQLCipher) 미적용, 백업 위치 변경 미구현.

## 8. 오픈소스 라이선스

직접 의존성 48개 목록과 라이선스는 `docs/THIRD_PARTY_LICENSES.md` 및
설정 → 정보 → "오픈소스 라이선스"에서 확인할 수 있습니다. 앱 자체 라이선스(D-10)는
아직 최종 결정 전이며 `UNLICENSED`로 남겨 두었습니다.
