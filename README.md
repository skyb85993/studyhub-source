# StudyHub

StudyHub는 Windows 11 ARM64와 x64용 로컬 학습 앱입니다. 파일을 검색하고 문서를 열어 보면서 과목, 할 일, 시험, 노트를 관리할 수 있습니다. Google Drive·Gmail·Calendar 연결과 AI 기능은 설정에서 선택할 수 있습니다.

## 다운로드

Windows 설치 파일을 배포하는 곳은 [GitHub Releases](https://github.com/skyb85993/studyhub-releases/releases)입니다.

[Code signing policy](docs/CODE_SIGNING_POLICY.md) · [개인정보 처리 안내](docs/PRIVACY_KO.md)

## 로컬 개발

Windows 11에서 Git과 Node.js 24를 준비한 뒤 실행합니다.

```powershell
npm ci
npm run dev
npm run verify
```

계정 연동은 [계정 설정 가이드](docs/ACCOUNT_SETUP_KO.md), Windows 패키징은 [배포 가이드](docs/PACKAGING_SIGNING_UPDATES_KO.md)를 참고하세요.

## 문서 본문 추출 (GOAL-4-1)

- `pdfjs-dist` 6.5.438: PDF 페이지별 텍스트, 스캔/암호/손상 문서 구분
- `mammoth` 1.13.0: DOCX 본문과 표 셀/행 경계
- `jszip` 3.10.2 + `fast-xml-parser` 5.12.1: PPTX 슬라이드별 OOXML 텍스트와 표 경계
- `csv-parse` 7.0.3: CSV 행별 텍스트와 위치
- TXT/MD는 읽기 전용 직접 디코딩하며, 외부 네트워크·Python·Office 자동화·클라우드 OCR은 사용하지 않습니다(로컬 WASM OCR은 아래 GOAL-4-3 참조).

설정 → 파일 인덱스에서 추출 진행 상태와 최근 오류를 확인하고 진행 중 추출을 취소할 수 있습니다. 본문 검색 IPC는 원본 경로나 전체 문서 바이트가 아닌 파일 ID·위치·제한된 snippet만 반환합니다.

## 문서 뷰어·미리보기 (GOAL-4-2)

- PDF 뷰어(`renderer/components/PdfViewer.tsx`, pdfjs-dist 6.5.438): Main의 인증된 `document:read-range` IPC만 쓰는 range transport(요청당 256KiB, LRU 캐시 4MiB, 중복 요청 제거)로 대형 PDF를 스트리밍합니다. 보이는 페이지만 렌더링(최대 8장)하고 나머지는 여백으로 가상화하며, 페이지 위치는 미리 계산한 기하를 이진 탐색해 스크롤마다 DOM을 읽지 않습니다. 확대/축소(0.5~3.0), 페이지 번호 이동, 텍스트 레イヤ 선택/복사, Ctrl+F 문서 내 검색(일치 상한 200, 이전/다음 일치 이동, 세대별 취소)을 지원합니다. PDF JS eval은 비활성화합니다.
- 100MB/1000페이지 PDF는 본문 추출의 64MB 제한과 독립적으로 뷰어에서 열립니다(추출 상태는 `too_large` 유지). ARM64 실측: 메타데이터 895ms, 첫 페이지 렌더 911ms, 스크롤 60.6fps.
- DOCX/PPTX/TXT/MD/CSV 미리보기: 추출 섹션을 100개씩 페이지네이션하고 `sectionId` 앵커로 이동해 비연속 ordinal(PPTX 슬라이드/CSV 행)도 정확히 가리킵니다. 검색어 `<mark>` 하이라이트, 인쇄(네이티브 대화상자), 외부 앱으로 열기, 즐겨찾기 토글을 제공합니다.
- 최근 문서: 스키마 v5 `recent_documents`에 마지막 페이지를 저장해 다시 열 때 복원합니다(최대 12개). 드래그 앤 드롭으로 여는 파일은 인덱싱 루트 containment + realpath + 인덱스 존재 여부로 검증합니다.
- 보안: 뷰어는 fileId 기반 인증 레지스트리(참조 카운팅)로만 파일을 열고, 매 읽기마다 경로·크기·mtime·dev/ino을 재검증합니다. 루트 밖 경로는 realpath 조회 전에 거부하고, 온라인 전용 파일은 사용자 승인 없이는 클라우드에서 다운로드하지 않습니다. 원본은 읽기 전용으로만 열고 SHA-256 불변을 검증합니다.

## 선택적 로컬 OCR·문서 완성도 (GOAL-4-3)

- OCR: tesseract.js 6.0.1(WASM) + `@napi-rs/canvas`, 언어 데이터 `vendor/tessdata`(kor+eng)를 로컬에 벤더링해 네트워크 없이 동작합니다. 기본은 꺼져 있고, 설정에서 자동 실행을 켜면 스캔으로 판정된 PDF만 자동으로 처리합니다(이미지 자동 OCR은 금지, 명시적 실행만). 페이지 단위로 저장해 취소/재시작 시 이어지고, 동시 1개·파일당 10분·페이지당 30초 제한이 있습니다. 파일 64MB·PDF 200페이지·이미지 32MB/16MP·페이지 렌더 12MP 상한, 승인 루트 containment + realpath + 파일 identity를 매 읽기마다 재검증합니다.
- 문서 완성도: 태그(문서 화면 칩 + 검색 화면 본문 검색 필터), 북마크(Ctrl+B), 최근 문서 관리, 설정 화면의 인덱싱/추출/OCR 진행 상태와 최근 오류 목록.

## 저장소 구조

| 경로 | 내용 |
| --- | --- |
| `AGENTS.md` | 에이전트 작업 규칙 (한국어) |
| `PRODUCT_SPEC.md` | 제품 요구사항 명세 (한국어, SPEC-* ID) |
| `ROADMAP.md` | Phase 0~10 단계 계획 및 Goal (한국어) |
| `DEV_TOOLS.md` | 설치된 스킬 22개/MCP 5개, 검증 결과, 환경 사실 |
| `components.json` | shadcn/ui 설정 (new-york 스타일, `@/components`, `@/lib/utils`) |
| `skills-lock.json` | 스킬 버전 고정 (커밋 해시) |
| `.agents/skills/` | 설치된 스킬 (Git 제외, `skills-lock.json`으로 재현) |
| `opencode.json` | MCP 설정 (Git 제외, 머신 전용 경로 포함, 재생성 방법은 DEV_TOOLS.md) |
| `main/`, `preload/`, `renderer/`, `shared/` | 앱 코드. Main은 DB(SQLite, WAL·FTS5·버전드 마이그레이션)/창/IPC, Preload는 타입 IPC 브리지, Renderer는 UI, shared는 공용 계약(`ipc.ts`, `settings.ts`) |

## 라이선스

StudyHub 코드와 프로젝트 문서는 [MIT](LICENSE)로 배포합니다. 포함된 외부 구성 요소에는 [각 구성 요소의 라이선스](docs/THIRD_PARTY_LICENSES.md)가 적용됩니다.
