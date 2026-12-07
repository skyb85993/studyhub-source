# StudyHub 성능 프로파일링 보고서 (GOAL-9-1)

작성: 2026-11-25 · 기준 커밋: `9691435` (Phase 8 완료) · 신규 기능 없음

## 1. 측정 환경 및 방법론

| 항목 | 값 |
|---|---|
| OS | Windows 11 (10.0.26300) |
| CPU | Snapdragon(R) X 10-core X1P64100 @ 3.40 GHz (10 논리 코어) |
| 아키텍처 | **ARM64 네이티브** (`process.arch = arm64`, Electron 45.3.4 ARM64 바이너리). x64 에뮬레이션 아님 |
| RAM | 15.6 GB |
| Node | v24.22.3 포터블 ARM64 — 빌드/벤치 하네스 전용 |
| 디스크 유형 | 미확인 → **UNVERIFIED** |
| 데이터셋 | 파일명 검색 100,000행(71.4MB DB), 본문 5,000문서/20,000섹션, RAG 5,000청크(384차원), 인덱싱 20,000 TXT |
| 격리 | 모든 Electron 측정은 `STUDYHUB_USER_DATA_DIR`로 분리된 userData 사용 |
| 표본 | 시작 각 3회, 검색·본문·RAG 각 질의 20회 웜업 표본, 유휴 600샘플(1초 간격), 프레임 170개 |

하네스: `out/perf-baseline-probe.cjs`, `out/perf-idle-probe.cjs`, `out/perf-indexing-probe.cjs`,
`out/perf-memory-probe.cjs`, `out/perf-foreground-cpu-probe.cjs`,
`main/search/search-bench.test.ts`, `main/search/document-content-bench.test.ts`, `main/rag/rag-bench.test.ts`.

- 시작 시간: `_electron.launch()` 직전 → 대시보드 "오늘의 할 일" 위젯 표시까지 벽시계 시간(Playwright 기동 오버헤드 포함).
  콜드/웜 모두 첫 실행(온보딩) 제외, 콜드는 매회 새로 초기화한 userData로 프로세스 재기동.
- CPU/메모리: `app.getAppMetrics()`의 `cpu.percentCPUUsage` 합계, `memory.workingSetSize`(Windows 단위 KB → MB).
- JS 힙: CDP `HeapProfiler.collectGarbage` 후 `Runtime.getHeapUsage().usedSize`.
- UI 프레임: renderer `requestAnimationFrame` 간격 수집(인덱싱 중 실제 입력·스크롤 반복).
- 모델 추론은 mock 임베딩/로컬 픽스처로 대체. 실제 API 호출 없음.

## 2. SPEC-PERF 목표 평가

| ID | 목표 | 측정 결과 | 판정 |
|---|---|---|---|
| PERF-001 | 콜드 시작 ≤ 3.0s | p50 1326ms / p95 1358ms | **충족** |
| PERF-002 | 웜 시작 ≤ 1.5s | p50 1318ms / p95 1372ms | **충족**(여유 약 130ms) |
| PERF-003 | 파일명 검색 p95 ≤ 200ms (100k) | 최대 p95 144.3ms / p99 149.4ms | **충족** |
| PERF-004 | 본문 FTS5 p95 ≤ 800ms | 최대 p95 53.4ms / p99 54.4ms | **충족** |
| PERF-005 | 유휴 CPU ≤ 1%, 10분 메모리 증가 < 20MB | CPU 평균 0.095%, 메모리 **-69.2MB** | **충족** |
| PERF-006 | 인덱싱 중 60fps | 프레임 p50 16.7ms / p95 16.8ms, 33ms 초과 0.6% | **충족** |
| PERF-007 | 5탭 ≤ 500MB / 대용량 뷰어 ≤ 800MB | 6경로 왕복 후 433.5MB(누수 없음) / 뷰어 미측정 | 부분 충족, 뷰어 **UNVERIFIED** |
| PERF-008 | 24시간 무크래시/자동복구/WAL | 24시간 미실시, WAL·복구 단위 테스트 통과 | **UNVERIFIED** |

## 3. 상세 측정 결과

### 3.1 시작 (PERF-001/002)
```
cold1 wall=1326ms rendererDCL=315ms rendererLoad=317ms rendererNow=886ms
cold2 wall=1219ms rendererDCL=338ms rendererLoad=339ms rendererNow=816ms
cold3 wall=1358ms rendererDCL=312ms rendererLoad=313ms rendererNow=949ms
warm1 wall=1372ms rendererDCL=320ms rendererLoad=321ms rendererNow=959ms
warm2 wall=1318ms rendererDCL=345ms rendererLoad=346ms rendererNow=864ms
warm3 wall=1144ms rendererDCL=315ms rendererLoad=316ms rendererNow=735ms
SYSTEM_STATUS {"trayActive":true,"shortcutRegistered":true,"globalShortcut":"Alt+Space"}
QUICK_SEARCH {"hash":"#/search","quick":true}
```
Main 로그 단계: `APP_START` → `CREDENTIALS` 2ms → `REMINDER_SCHEDULER` 약 70ms → `DESKTOP_INTEGRATION` 약 45ms.
Renderer DCL은 312~345ms. 트레이·전역 단축키 재기동 후 정상.
Preload 자체의 개별 로딩 시간은 분리 계측하지 못함 → **UNVERIFIED**.

### 3.2 파일명 검색 100k (PERF-003)
```
[bench] 100,000 files · 삽입 14.5s · DB 71.4MB · heap 82MB
선형대수  p50=108.4 p95=124.9 p99=140.7ms · 16,667건
미적분    p50=106.6 p95=125.7 p99=130.8ms · 16,667건
요약-     p50=112.0 p95=131.7 p99=142.5ms · 16,666건
dir001    p50=8.0   p95=8.8   p99=10.3ms  · 1,000건
대수      p50=129.6 p95=133.9 p99=140.6ms · 16,667건
선형      p50=128.6 p95=139.3 p99=144.7ms · 16,667건
초성      p50=107.4 p95=114.2 p99=116.7ms · 16,667건
.pdf      p50=134.3 p95=144.3 p99=149.4ms · 25,000건
(필터/정렬/offset 조합 p95 73~121ms)
```
정확성: `integrity_check=ok`, FTS5 행 100,000건, `totalCount`가 DB `instr()` 결과와 일치.
쿼리는 단일 SELECT + `COUNT(*) OVER()`로 N+1 없음.

### 3.3 본문 FTS5 검색 (PERF-004)
```
[docbench] 5,000 docs · 20,000 sections · build 1.8s
선형대수   cold=20.0ms p50=14.4 p95=18.0 p99=18.3ms · 5,000건
한국사     cold=15.3ms p50=12.1 p95=14.4 p99=16.5ms · 5,000건
알고리즘   cold=16.4ms p50=13.8 p95=17.8 p99=20.9ms · 5,000건
화학 반응식 cold=14.3ms p50=13.8 p95=15.8 p99=18.0ms · 5,000건
문서번호   cold=44.0ms p50=44.0 p95=53.4 p99=54.4ms · 20,000건
```
FTS5 integrity-check 통과. 실시간 본문 검색은 여유가 큼.

### 3.4 RAG 앱 오버헤드 (추가 측정, 모델 추론 제외)
```
[ragbench] build 1.1s chunks=5000 dims=384
검색 cold=195.4ms p50=121.5 p95=161.9 p99=162.9ms hits=8
```
5,000개 384차원 벡터를 JS로 로드·코사인 계산하는 비용. 모델 추론 속도와 혼동하지 않도록
mock 임베딩으로 측정했으며 실제 ONNX/LM Studio 지연은 포함되지 않음.

### 3.5 대시보드/DB 기타
- 대시보드 스냅샷 웜 쿼리: `WARM_DASHBOARD_MS=4.14~4.41ms` (5샘플 × 3회, 기존 하네스).
- `searchFiles`는 prepared statement + 바인딩, 읽기 트랜잭션, 인덱스(`idx_indexed_files_name/ext/mtime/root`) 사용.
- Renderer의 30개 `addEventListener`는 모두 대응 `removeEventListener` 존재(누수 없음).
- 폴링은 리마인더 30초 주기뿐이며 인덱싱은 이벤트 기반(감지기) → 불필요한 폴링 없음.

### 3.6 유휴/포그라운드 CPU (PERF-005)
```
IDLE_RESULT samples=600 cpuAvg=0.095% cpuP95=0.155% cpuMax=6.525%
            memStartMB=459.6 memEndMB=390.4 memDeltaMB=-69.2
FOREGROUND_CPU samples=12 avg=7.870% p95=10.379% max=10.379%
```
유휴 중 일시 CPU 스파이크(6.5%)는 백그라운드 작업 스케줄에 의한 것으로 보이나 원인 서비스를
개별 특정하지는 못함 → 개선 관찰 항목. 배터리/에너지 측정 API 없음 → **UNVERIFIED**.

### 3.7 인덱싱 중 UI (PERF-006)
```
INDEX_RESPONSIVE frames=170 p50=16.7ms p95=16.8ms p99=20.8ms over16.7=40.0% over33.3=0.6%
INDEX_STATUS status=scanning processedFiles=11490 filesPerSecond=3144 errorCount=0
```
p50 16.7ms ≈ 60fps, 33ms 초과 프레임 0.6%로 목표 충족. 처리량은 하드웨어 의존.

### 3.8 메모리 안정성 (PERF-007)
```
baseline  total=440.9MB heap=7.2MB  {Browser 119.8, GPU 151.7, Utility 54.7, Tab 114.7}
round10   total=433.5MB heap=11.8MB {Browser 119.9, GPU 127.3, Utility 54.6, Tab 132.0}
settled   total=433.5MB heap=11.7MB
MEM_GROWTH totalMB=-7.3 heapMB=4.6
```
10라운드(탭 6경로 왕복 + 4종 검색) 후에도 전체 working set은 감소했고, GC 후 힙 증가분은
4.6MB에서 평형을 이뤄 실제 누수로 판단되지 않음. 초기 545MB 관측은 GPU working set 일시 상승이었으며
재측정에서 재현되지 않음. 대용량 문서 뷰어(≤800MB)는 별도 측정 못 함 → **UNVERIFIED**.

### 3.9 번들/지연 로딩 (Section 6)
기준 빌드: `index 2,896KB`, `pdf.worker 2,379KB`(별도 청크), `Showcase 46KB`(이미 lazy), CSS 90KB.

시도: DocumentScreen/AIScreen을 `React.lazy`로 분리 → 초기 청크 1,971KB(-32%),
`DocumentScreen 839KB`, `AIScreen 87KB` 분리 성공. **그러나 회귀가 확인되어 모두 되돌렸다.**
- DocumentScreen 분리: SearchScreen이 `openRoute('documents')` 후 `requestAnimationFrame`으로
  `studyhub:open-document` 이벤트를 보내는데, 지연 로딩 상태에서는 리스너가 아직 등록되지 않아
  이벤트가 유실되고 `document.open`이 호출되지 않음(App 테스트 1건 실패).
- AIScreen 분리만 남겼을 때도 App 테스트 3건이 실패(긴 대기/타임아웃).
- 원복 후 App 테스트 7/7 통과, 초기 청크 2,896KB로 복구.

→ 결론: 번들 크기는 큰 편이나 측정된 시작 목표는 이미 충족하고, 안전한 분리 경로가 없으므로
**프로덕션 최적화를 적용하지 않았다**. 향후 SearchScreen→Viewer 전달을 이벤트가 아닌
명시적 대기열/라우트 파라미터로 바꾼 뒤 재시도 권장.

### 3.10 Preload / 모듈 로딩 프로파일
```
CDP_CONTEXTS ["Electron Isolated Context"(preload), default, playwright utility]
CONTEXT_TIMING (preload) nav dcl=119ms load=119ms, resources=[]
RENDERER_METRICS TaskDuration=0.146s ScriptDuration=0.096s LayoutDuration=0.023s RecalcStyleDuration=0.00004s JSHeapUsedSize=6.79MB
PROCESS_INIT_MS Browser=0 / GPU=+157 / Network Utility=+157 / Tab=+169 (프로세스 생성 시각 차이)
```
- CDP `Runtime.executionContextCreated`로 preload 격리 컨텍스트를 확인하고 해당 컨텍스트의
  navigation timing(DCL 119ms)을 읽었다. renderer 전체 DCL은 312~345ms(3.1절)이므로
  preload 격리 컨텍스트 준비는 그보다 앞서 완료된다.
- 파일 로드 방식(`file://`) 때문에 `performance.getEntriesByType('resource')`가 비어 있어
  **preload 스크립트 자체의 실행 시간만 분리 계측하지 못했다**. 개선 계획: 테스트 전용 환경변수로
  preload 진입/종료 시 `performance.mark()`를 남기고 CDP `measure`로 읽는다(프로덕션 코드 경로엔 영향 없음).

### 3.11 추출(extraction) 쿼리 프로파일
```
[extractbench] 10,000 files, 10 done extractions
listPendingExtractionJobs(전체) cold=9.0ms p50=8.9 p95=11.5 p99=13.1ms · 9,990건
listPendingExtractionJobs(root) cold=7.1ms p50=6.8 p95=7.8 p99=13.0ms · 9,990건
getExtractionStatus  cold=0.7ms p50=0.0 p95=0.1 p99=0.1ms
getExtractionJob     cold=0.1ms p95=0.0ms
getExtractionAttempts cold=0.1ms p95=0.0ms
```
10k 문서 기준 대기열 조회 p99 13.1ms로 병목 아님. `getExtractionStatus`는 집계 쿼리 1회,
`getExtractionJob`은 단일 인덱스 조회로 N+1 없음. WAL 파일 잠금으로 임시 디렉터리 삭제가
간헐적으로 실패해 하네스 cleanup만 예외 허용으로 수정(측정값에는 영향 없음).

### 3.12 문서 열기·채팅 취소 반복 / 취소 동작
```
FIXTURE_FILE_ID 4
WORKFLOW_MEM baseline total=573.4MB heap=6.1MB processes=5
WORKFLOW_MEM round10 total=552.8MB heap=10.6MB processes=4
WORKFLOW_MEM settled total=549.9MB heap=9.7MB
WORKFLOW_MEM_DELTA totalMB=-23.5 heapMB=3.6
INDEX_CANCEL {"cancelled":true,"status":"idle","processedFiles":12}
INDEX_RESCAN_AFTER_CANCEL {"status":"idle","processedFiles":12}
```
10라운드 동안 문서 열기 100회, 채팅/RAG 취소 50회, 6경로 탭 왕복, 검색 30회를 수행했고
전체 working set은 오히려 23.5MB 감소, GC 후 힙 증가는 3.6MB에서 평형. 프로세스 수 5→4는
임시 워커 종료(누수 아님). 인덱싱은 취소 후 `idle`로 전환되고 즉시 재스캔도 정상.
실제 모델 추론 스트리밍 중 취소는 승인된 API가 없어 **UNVERIFIED**(mock 취소 경로만 검증).

### 3.13 비필수 초기화 지연 판단
| 서비스 | 시작 시 동작 | 지연 가능 여부 | 결정 |
|---|---|---|---|
| DB (`createDbService`) | 마이그레이션/FTS 무결성 | 불가(모든 IPC 선행) | 유지 |
| indexingService.start() | 중단 루트 정리 + `fs.watch(recursive)` 복구 | 불가(파일 변경 감지 준비성) | 유지 |
| documentExtractionService.start() | 중단 추출 정리 + 자동 정책 예약 | 가능하나 DB_ONLY, 수 ms | 유지 |
| documentOcrService.start() | 중단 OCR 정리 + purge + scheduleAuto | 워커 fork 없음(`forkWorker`는 작업 실행 시) | 유지 |
| reminderScheduler.start() | 30초 타이머 + 1회 평가 | 가능하나 알림 준비성 | 유지 |
| desktopService.initialize() | 트레이·전역 단축키·자동 시작 | 불가(복원/단축키 준비성) | 유지 |

Main 로그 단계는 `APP_START → CREDENTIALS 2ms → REMINDER_SCHEDULER 약 70ms →
DESKTOP_INTEGRATION 약 45ms`로 전체 초기화가 약 120ms이며,Renderer DCL(312~345ms)보다 앞선다.
지연으로 얻을 수 있는 시간이 수 ms~수십 ms에 불과하고 watcher/트레이/알림 준비성을 깨뜨릴 위험이
커서 **지연 적용하지 않음**이 측정에 근거한 결정이다.

## 4. 변경 사항

- `main/search/search-bench.test.ts`: p99 컬럼 추가(측정 하네스만).
- `main/search/document-content-bench.test.ts`: 신규 본문 FTS5 벤치(`DOC_BENCH=1`).
- `main/rag/rag-bench.test.ts`: 신규 RAG 앱 오버헤드 벤치(`RAG_BENCH=1`).
- `main/documents/extraction-bench.test.ts`: 신규 추출 큐 쿼리 벤치(`EXTRACT_BENCH=1`, Windows WAL 잠금 허용 cleanup).
- `out/perf-preload-probe.cjs`, `out/perf-workflow-memory-probe.cjs` 포함 `out/perf-*.cjs`: 재현용 하네스/원본 로그.
- 프로덕션 코드 변경 없음(최적화 시도는 회귀 due to revert).

## 5. 검증

- `npm run typecheck` 통과.
- `npx eslint` 신규 벤치 파일 통과.
- `npx vitest run renderer/App.test.tsx main/calendar/reminder-scheduler.test.ts` 통과(7 + 3건).
- 벤치 4종 모두 `SEARCH_BENCH=1`/`DOC_BENCH=1`/`RAG_BENCH=1`/`EXTRACT_BENCH=1`에서 통과, FTS integrity-check 통과.
- 워크플로 메모리 하네스: 문서 100회 열기 + 취소 50회 + 탭/검색 반복 후 누수 없음, 인덱싱 취소/재스캔 정상.
- `npm run build` 통과.

## 6. 남은 리스크 / 미검증 / 개선 계획

| 항목 | 상태 | 계획 |
|---|---|---|
| 24시간 연속 실행(PERF-008) | UNVERIFIED | 장기 구동 테스트를 별도 머신에서 예약 실행 |
| 배터리/에너지 영향 | UNVERIFIED | Windows 전원 API 연동 필요, 현재 Electron API 미지원 |
| 대용량 문서 뷰어 메모리 ≤800MB | UNVERIFIED | 100MB+ PDF 픽스처로 별도 측정 |
| x64 네이티브 / 멀티모니터·DPI 실기 | UNVERIFIED | x64 빌드·실기 필요 |
| 실제 클라우드/유료 API, OneDrive 하이드레이션 | UNVERIFIED | 자격증명/사용자 승인 필요(GOAL-8-2와 동일) |
| Phase 7 잔여 항목 | 미해결 | GOAL-9-1 범위 밖 |
| 디스크 유형 | UNVERIFIED | OS 보고 신뢰 불가 |
| 유휴 CPU 스파이크 6.5% | 관찰 | 백그라운드 작업별 CPU 로깅 추가 후 원인 특정 |
| 웜 시작 여유 130ms | 개선 여지 | Viewer 이벤트 전달 구조 개선 후 lazy 분리 재검토 |
| Preload 스크립트 자체 실행 시간 | 부분 측정 | 격리 컨텍스트 DCL 119ms까지 확인; file:// resource timing 비어 있어 개별 분리 불가 → 테스트 전용 `performance.mark()` 하네스로 보완 |
| 추출 쿼리 | 측정 완료 | 10k 기준 p99 13.1ms, 병목 없음 → 조치 불필요 |
| 문서 열기/채팅 취소 반복 | 측정 완료 | 힙 +3.6MB 평형, 프로세스 5→4 → 누수 없음 |
| 인덱싱 취소/재스캔 | 측정 완료 | cancel 후 idle, 즉시 재스캔 정상 |
| 실 모델 스트리밍 중 취소 | UNVERIFIED | API 자격증명/승인 필요 — mock 취소 경로만 검증 |
