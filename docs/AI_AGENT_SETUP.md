# AI 에이전트 사용 안내 (GOAL-7-4)

StudyHub의 에이전트 모드는 **기존 앱 서비스를 그대로 사용하는 프로덕션 도구**만 제공합니다. 테스트용 도구는 사용자 화면에 노출되지 않습니다.

## 1. 시작하기

1. AI 채팅 화면에서 대화를 선택하거나 새로 만듭니다.
2. 상단의 **에이전트 모드 (프로덕션 도구)** 체크박스를 켭니다.
3. 한국어로 요청을 입력합니다(예: "오늘 할 일 알려줘", "'자료 정리' 노트 만들어줘").
4. 도구가 필요한 작업이면 **승인 카드**가 나타납니다. 대상·인자·영향 레코드를 확인한 뒤 **승인** 또는 **거부**를 누릅니다.
5. 실행 결과와 영향 레코드가 카드로 표시되고, 되돌릴 수 있는 작업은 **되돌리기** 버튼이 함께 표시됩니다.

화면 이동 후에도 되돌리기 버튼은 유지됩니다(대화 세션을 다시 선택하면 표시).

## 2. 제공되는 도구 (49개)

| 영역 | 도구 |
| --- | --- |
| 검색/문서 | `search.files`, `search.content`, `search.rag`, `documents.list`, `documents.get`, `viewer.open` |
| 색인 | `index.status`, `index.rescan` |
| 학습 | `courses.list`, `lectures.list`, `tasks.list/get/create/update/delete`, `exams.list/get/update`, `exams.scopes.list/add/remove`, `exams.prep.list/add/toggle/remove` |
| 캘린더 | `calendar.list/create`, `reminders.list` |
| 노트/오답 | `notes.search/get/create/update/delete`, `mistakes.list/review` |
| 메타데이터/연결 | `tags.list/add/remove`, `favorites.toggle`, `bookmarks.list`, `links.list/add/remove` |
| 연동(읽기 전용) | `mail.list`, `mail.candidates`, `cloud.status` |
| 설정/화면 | `settings.get/set`, `nav.open` |

`exams.prep.remove`는 하드 삭제(R2)로 되돌리기를 제공하지 않으므로 승인 카드에서 대상을 반드시 확인하세요.

## 3. 위험 등급과 승인

- **R0 읽기 전용**: 별도 승인 없이 조회합니다. 문서·메일·검색 결과는 신뢰되지 않는 데이터로 취급하며, 프롬프트에 포함될 때 `<untrusted_tool_results>` 블록으로 감쌉니다.
- **R1 되돌릴 수 있는 로컬 쓰기**: 매번 명시 승인이 필요합니다. 승인은 도구·인자·대상·세션에 묶이며 재사용할 수 없습니다.
- **R2 파괴적 로컬 쓰기**: 소프트 삭제이며 휴지통에서 복구할 수 있습니다. 승인 카드에 삭제 대상이 표시됩니다.
- **R3 외부 쓰기**: Phase 7에서 구현하지 않습니다. 메일 발송/업로드 도구는 등록되어 있지 않습니다.

승인 후에도 실제 실행 직전에 권한·만료·현재 엔티티 상태를 다시 검증합니다. 이후 다른 편집이 있었다면 되돌리기가 거부되어 덮어쓰기를 막습니다.

## 4. 제공하지 않는 기능

- `documents.summarize`: RAG 요약(`rag.summary`)과 중복되어 별도 도구로 제공하지 않습니다. 문서 근거가 필요하면 채팅의 **문서 근거 사용**을 켜세요.
- `mail.send`, `cloud.upload`, `cloud.write`: 외부 쓰기(R3)로 Phase 7 범위에서 제외.
- `tabs.open/close`: Main 서비스가 없어 제공하지 않습니다. 화면 이동은 `nav.open`(승인 필요)을 사용합니다.
- Windows 트레이/단축키/알림 통합: Phase 8 예정.

## 5. 보안과 개인정보

- 로컬 전용 모드에서는 원격 AI 요청이 차단됩니다. `localhost` 모의 모델은 허용되며, LAN/원격 endpoint는 설정의 명시 승인과 메시지별 동의가 필요합니다.
- 자격증명·API 키·액세스 토큰은 도구 결과, 승인 카드, 감사 로그에 노출되지 않습니다(마스킹).
- Gmail 후보 추출은 **제안만** 하며 할 일/일정을 자동 생성하지 않습니다.
- 실행 기록은 토큰/키를 마스킹해 감사 테이블에 저장됩니다.

## 6. 제한

- 실제 클라우드 계정·유료 API 호출은 사용자 승인이 없으면 수행되지 않습니다. 연결 상태만 조회할 수 있습니다.
- 되돌리기는 지원되는 R1 작업에만 제공되며 토큰은 일정 시간 후 만료됩니다.
- 대규모 조회 결과는 20개로 제한되어 표시됩니다.
