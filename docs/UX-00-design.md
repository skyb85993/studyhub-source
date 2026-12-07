# UX-00 설계 문서 — Phase 4.5 UI/UX 설계 베이스라인

- 작성일: 2026-11-23
- 범위: Phase 4.5 UX-00 (설계 문서). 제품 코드 변경 없음.
- 기준 커밋: `06dd71d` (GOAL-4-3 완료)
- 증거 출처: `out/ux-audit.log`, `out/ux-audit.mjs`, 스크린샷 `out/ux-01`~`out/ux-16` PNG 16장, 그리고 코드 직접 확인(`renderer/styles.css`, `renderer/components/Sidebar.tsx`, `renderer/components/CommandPalette.tsx`, `renderer/components/Titlebar.tsx`, `renderer/screens/SettingsScreen.tsx`, `renderer/lib/workspace.tsx`)

## 1. 검증된 UI 발견사항 (감사 증거)

감사 방법(`out/ux-audit.mjs`): Electron 앱 1회 실행, Playwright `_electron`으로 화면별 스크린샷 16장 촬영 + DOM 메트릭 수집(가로 넘침 `overflowX`, 잘림 요소 `scrollWidth > clientWidth + 1`, 본문 font-size/font-family, 테마). 검증(assert)은 하지 않고 관찰만 기록.

| # | 화면 (스크린샷) | 뷰포트 | overflowX | 잘림 수 | 비고 |
| --- | --- | --- | --- | --- | --- |
| 1 | 온보딩 (`ux-01`) | 1280x800 | 0 | 0 | 양호 |
| 2 | 대시보드 (`ux-02`) | 1280x800 | 0 | 1 | h2 "명령 팔레이트" sw95→cw1 |
| 3 | 명령 팔레트 (`ux-03`) | 1280x800 | — | — | 메트릭 미기록 |
| 4 | 사이드바 접힘 (`ux-04`) | 1280x800 | — | — | 메트릭 미기록 |
| 5 | 검색-파일명 (`ux-05`) | 1280x800 | 0 | 1 | 동일 h2 |
| 6 | 검색-본문+태그 필터 (`ux-06`, `ux-07`) | 1280x800 | 0 | 1 | 동일 h2 |
| 8 | 문서 뷰어 (`ux-08`) | 1280x800 | 0 | 1 | 동일 h2 |
| 9 | 문서 태그/북마크 (`ux-09`) | 1280x800 | — | — | 메트릭 미기록 |
| 10 | 설정 상단 (`ux-10`) | 1280x800 | 0 | 2 | span "최근 로그" sw60→cw1 + 동일 h2, 세로 스크롤 1583px |
| 11 | 설정-인덱스 (`ux-11`) | 1280x800 | — | — | 메트릭 미기록 |
| 12 | 대시보드 라이트 (`ux-12`) | 1280x800 | 0 | 1 | 동일 h2, 테마 light |
| 13 | 분할 화면 (`ux-13`) | 1280x800 | 0 | 1 | 동일 h2 |
| 14 | 축소 대시보드 (`ux-14`) | 960x600 | 0 | 5 | 사이드바 라벨 4개 잘림 + 동일 h2 |
| 15 | 축소 검색 (`ux-15`) | 960x600 | 0 | 5 | 동일 5개 |
| 16 | 설정 다크 (`ux-16`) | 1280x800 | — | — | 메트릭 미기록 |

### 코드로 확인한 잘림 항목의 실체

- **h2 "명령 팔레이트" (모든 화면, sw 95 → cw 1)**: `CommandPalette.tsx:175`의 `CommandDialog`에 전달되는 `title={Strings.palette.title}`에서 오는 sr-only 제목이다. cw=1은 sr-only 클립 패턴의 전형값이므로 **의도된 접근성 heading으로 판정(위양성)**. 다만 팔레트가 닫힌 상태에서도 모든 화면의 DOM에 상주하는지는 미확인.
- **span "최근 로그" (설정 상단, sw 60 → cw 1)**: `SettingsScreen.tsx:385`의 `<span className="sr-only">`로 **명시적으로 의도된 sr-only** — 위양성 확정.
- **960x600 탭 라벨 잘림 (실제 결함, UX-01에서 수정)**: `ux-14`/`ux-15`에서 분할 패널의 탭 라벨 span이 잘림 — "대시보드" sw47→cw34, "통합 검색" sw52→cw38, "문서" sw24→cw14, "설정" sw24→cw14. 위치는 `TabStrip.tsx`의 `<span className="truncate">`(탭 항목)이며, 사이드바 라벨은 잘리지 않았음. UX-01에서 탭 항목을 `shrink-0`으로 변경하여 가로 스크롤로 전환. **사이드바 자체는 정상(P1은 탭으로 정정)**.

### 공통 메트릭

- 본문 font-size **14px**, font-family `"Malgun Gothic", "맑은 고딕", Pretendard, "Apple SD Gothic Neo", system-ui` (`styles.css:118-119`), 캡처 시점 테마 light, 다크는 `ux-16`에서 확인.
- 1280x800 및 960x600 모두 **가로 넘침 overflowX = 0** — 페이지 레벨 가로 스크롤 없음(양호).

## 2. 문제점 정리

| ID | 심각도 | 문제 | 증거 |
| --- | --- | --- | --- |
| P1 | 상 | 960x600 축소 창의 분할 패널에서 탭 라벨 4개가 잘려 읽기 어려움 (UX-01에서 shrink-0로 수정) | `ux-14`, `ux-15`, audit log, TabStrip.tsx |
| P2 | 중 | 감사 메트릭이 sr-only 요소(h2 팔레트 제목, span 최근 로그)를 잘림으로 오탐 — 재감사 시 잡음 | audit log + 코드 확인 |
| P3 | 중 | 설정 화면이 세로로 1583px까지 스크롤 — 섹션 간 이동이 불편할 수 있음 (미확인: UX상 문제인지 단순 길이인지) | `ux-10` docScroll |
| P4 | 하 | 감사 스크립트가 일부 화면(팔레트/접힘/태그/설정-인덱스/다크)에 메트릭을 기록하지 않아 비교 기준 불완전 | audit log 공백 |
| P5 | 하 | 디자인 토큰/레이아웃 수치가 코드에만 흩어져 있고 문서화되어 있지 않아 Phase 5 이후 화면 추가 시 일관성 저하 위험 | styles.css, Sidebar.tsx |

## 3. 디자인 토큰 명세 (현재값 — `renderer/styles.css`)

### 3.1 색상 (계층: bg < surface < surface-2 < overlay)

| 토큰 | 다크 | 라이트 | 용도 |
| --- | --- | --- | --- |
| `--sh-bg` | `#10151c` | `#f6f7f9` | 앱 배경 |
| `--sh-surface` | `#171e27` | `#ffffff` | 카드/사이드바/타이틀바 |
| `--sh-surface-2` | `#1e2630` | `#eceef2` | 올려진 표면/호버 |
| `--sh-overlay` | `#222b36` | `#ffffff` | 팝오버/다이얼로그 |
| `--sh-border` | `#28323e` | `#dde2e9` | 기본 보더 |
| `--sh-border-strong` | `#39454f` | `#c3cbd5` | 입력 상자 보더 |
| `--sh-text` | `#eaeaea` | `#1a212b` | 본문 텍스트 |
| `--sh-text-muted` | `#a5adba` | `#49535f` | 보조 텍스트 |
| `--sh-text-faint` | `#76808d` | `#76808d` | 비활성 텍스트 |
| `--sh-accent` | `#63a3ff` | `#1d4ed8` | 텍스트/아이콘/보더 악센트 |
| `--sh-accent-solid` (+hover) | `#2563eb` / `#1d4ed8` | 동일 | 채운 버튼 |
| `--sh-on-accent` | `#ffffff` | `#ffffff` | 악센트 위 텍스트 |
| `--sh-ok` / `--sh-warn` | `#3ecf8e` / `#fbbf24` | `#0e7a4d` / `#b45309` | 상태 |
| `--sh-danger` / `--sh-danger-text` | `#dc2626` / `#f87171` | `#dc2626` / `#b91c1c` | 위험 |
| `--sh-focus` | `#8ab4ff` | `#2563eb` | 포커스 링 |

라이트 테마는 `:root[data-theme='light']` 오버라이드, shadcn 변수(`--background` 등)는 `@theme inline`으로 StudyHub 토큰에 연결됨.

### 3.2 기타 토큰

- 반경: `--sh-radius-sm/md/lg/xl` = 6/8/12/16px (`--radius` = md)
- 그림자: `--sh-shadow-sm/md/lg` (다크는 흑색 알파, 라이트는 `rgb(16 24 40)` 알파)
- 모션: `--sh-motion-fast/md` = 120/200ms, ease `cubic-bezier(0.2, 0.8, 0.2, 1)`; `prefers-reduced-motion` 존중 블록 포함 (`styles.css:150-160`)
- 타이포: body 14px / line-height 1.55 / letter-spacing -0.01em, Malgun Gothic 우선 (`styles.css:122-130`)
- 포커스: `:focus-visible` 2px `var(--sh-focus)` 아웃라인

## 4. 레이아웃 명세 (현재값)

| 영역 | 명세 | 출처 |
| --- | --- | --- |
| 타이틀바 | `h-10`(40px), 하단 보더, `bg-[var(--sh-surface)]`, shrink-0 | `Titlebar.tsx:47` |
| 사이드바 | 펼침 `w-56`(224px) / 접힘 `w-16`(64px), `transition-[width]` 220ms, 내비 항목 `px-2.5 py-2 text-[13px]`, 라벨 `<span className="truncate">` | `Sidebar.tsx:74-118` |
| 내비 라우트 | 9개: 대시보드/통합 검색/문서/할 일/시험/캘린더/노트/오답노트/설정 | `workspace.tsx:30-40` |
| 루트 | `html,body,#root` height 100%, overflow hidden, `#root` flex column | `styles.css:132-142` |
| 명령 팔레트 | `CommandDialog max-w-[560px]`, 항목 순차 등장 애니메이션(최대 140ms 스태거) | `CommandPalette.tsx:181,200-201` |
| 분할 화면 | 사이드바 우클릭 → 분할에서 열기, `SplitDivider` 컴포넌트 | audit `ux-13`, `SplitDivider.tsx` |
| 기준 뷰포트 | 감사 기준 1280x800 및 축소 960x600 | `ux-audit.mjs:78,206` |
| DPI | 175% 스모크 스크린샷 존재(`out/smoke-screenshot-dpi175.png`) — 이번 감사에서는 미측정(미검증) | out/ |

## 5. 컴포넌트 변경 명세 (설계만 — 코드 변경 없음)

| 컴포넌트 | 변경 내용 | 근거 |
| --- | --- | --- |
| `Sidebar.tsx` | 펼침/축소 모드 모두 라벨 전체를 `title` 툴팁으로 노출(UX-01). 사이드바 라벨 자체는 960x600에서 잘리지 않음 | P1(정정) |
| `TabStrip.tsx` | 960x600 분할 패널 탭 라벨 잘림을 `shrink-0` + 가로 스크롤로 해결(UX-01) | P1 |
| `ux-audit.mjs` (감사 스크립트) | 잘림 메트릭 수집 시 `.sr-only` 요소 제외, 메트릭 누락 화면(팔레트/접힘/태그/설정 하위/다크)에 메트릭 추가 | P2, P4 |
| `SettingsScreen.tsx` | 세로 스크롤 길이(1583px) 완화: 섹션 앵커 내비 또는 sticky 섹션 헤더 검토 (P3, 실제 문제 여부는 UX-05 구현 시 확인) | P3 |
| `styles.css` | 본 문서 §3의 토큰을 단일 진실 공급원으로 유지, Phase 5 화면도 동일 토큰만 사용하도록 가드 | P5 |
| 공통 | 모든 화면에서 overflowX=0 유지, 잘림 0 (sr-only 제외) | §7 인수 기준 |

## 6. UX-01 ~ UX-06 구현 계획

각 항목은 후속 Goal에서 구현하며, 본 문서는 계획만 정의한다.

| ID | 항목 | 범위 (화면/컴포넌트) | 증거 스크린샷 | 산출물 |
| --- | --- | --- | --- | --- |
| UX-01 | 축소 창(960x600) 사이드바 라벨 잘림 해결 | `Sidebar.tsx`, 반응형 임계값 | `ux-14`, `ux-15` | 960x600에서 라벨 잘림 0 |
| UX-02 | 잘림 메트릭 위양성 제거 + 감사 스크립트 보강 | `out/ux-audit.mjs` (sr-only 제외, 메트릭 누락 화면 추가) | audit log 전체 | 재감사 시 잘림 = 실결함만 |
| UX-03 | 검색 화면 UX (파일/본문/태그 필터, 축소 대응) | `SearchScreen.tsx` | `ux-05`, `ux-06`, `ux-07`, `ux-15` | 태그 필터·본문 결과·축소 모두 잘림 0 |
| UX-04 | 문서 뷰어/태그/북마크 화면 UX | `DocumentScreen.tsx`, `PdfViewer.tsx` | `ux-08`, `ux-09` | 뷰어 내 잘림 0, 태그 칩/북마크 일관성 |
| UX-05 | 설정 화면 UX (섹션 구조, 스크롤, 테마 전환, 오류 목록) | `SettingsScreen.tsx` | `ux-10`, `ux-11`, `ux-16` | P3 처리, 라이트/다크 전환 확인 |
| UX-06 | 셸 공통 UX (온보딩/대시보드/팔레트/접힘/분할/라이트) | `OnboardingScreen`, `DashboardScreen`, `CommandPalette`, `Sidebar`, `TabStrip`, `SplitDivider` | `ux-01`~`ux-04`, `ux-12`, `ux-13` | 모든 화면 overflowX=0, 잘림 0 |

의존: UX-02(감사 스크립트)가 먼저 선행되면 UX-01/03/04/05/06의 검증이 용이 — 구현 순서 제안 UX-02 → UX-01 → UX-03 → UX-04 → UX-05 → UX-06.

## 7. 인수 기준 (acceptance criteria)

1. 1280x800 및 960x600에서 모든 화면 `overflowX = 0`.
2. 잘림 메트릭에서 sr-only 요소를 제외한 `clippedCount = 0` (특히 960x600 사이드바 라벨).
3. 본문 14px, Malgun Gothic 스택, 다크/라이트 테마 토큰이 §3과 일치.
4. UX-01~UX-06 각 항목당 минимум 1장의 Before/After 스크린샷 (`out/ux-*.png`).
5. `prefers-reduced-motion` 및 `:focus-visible` 동작 유지.
6. 제품 코드 변경 없이 본 문서만으로 Phase 4.5 UX-00 완료로 간주.

## 8. 최소 검증 정책 (minimal verification policy)

문서-only Goal 및 UX 구현 Goal 모두에 적용:

- **재실행만**: 기존 `out/ux-audit.mjs` 패턴으로 Electron 1회 실행 + 스크린샷 + 메트릭만 재수집. 스크린샷은 `out/`에 gitignore 산출물로.
- **금지**: typecheck/lint/unit/build/전체 Electron 스모크/npm audit/성능 벤치마크는 본 Goal에서 수행하지 않음 (별도 Goal에서 수행).
- **화면 수동 확인**: Before/After 스크린샷 비교로 잘림/겹침/대비만 확인.
- **미검증 표기**: x64 실기, DPI 175%, 실제 클라우드 자리표 등은 미검증으로 명시.
- **코드 변경 최소화**: UX-01~06은 스타일/클래스 단위 변경을 우선, 로직 변경 금지.

## 9. 미검증 및 제약

- 팔레트 h2의 닫힘 상태 DOM 상주 여부 — 코드상 sr-only 의도는 확인했으나 런타임 상주 여부 미확인.
- P3(설정 세로 스크롤 1583px)가 실제 UX 문제인지 미확인 — UX-05에서 판단.
- DPI 125/150/175%는 이번 감사에서 미측정 (기존 스모크 스크린샷만 존재).
- x64 네이티브 실기 미검증 (환경은 Windows 11 ARM64).
- `out/ux-audit.log`는 EUC-KR 이중인코딩된 상태로 저장되어 일부 글자가 깨져 있으나 수치와 항목은 판독 가능.
