# AI provider 설정 안내 (GOAL-7-1)

> AI는 선택 기능입니다. provider를 하나도 설정하지 않아도 인덱싱·검색·뷰어·학습 관리는 정상 동작합니다.
> 이 문서는 GOAL-7-1의 provider/채팅 설정만 다룹니다. RAG·도구 호출은 이후 Goal에서 구현합니다.

## 1. 로컬 전용 모드 (기본 ON)

- `설정 → 서비스 연동 → AI provider`의 **로컬 provider만 허용**이 기본 켜져 있습니다.
- 켜져 있으면 원격 AI endpoint에 대한 모든 요청(모델 목록 조회 포함)이 Main에서 차단됩니다. 브라우저/네트워크 모니터로 확인할 수 있습니다.
- 끄면 원격 provider를 사용할 수 있지만, **대화 내용을 원격으로 보낼 때는 채팅 화면의 "민감한 대화 내용을 원격 AI로 전송하는 데 동의" 체크가 메시지별로 필요합니다.**
- API 키는 OS 암호화(`safeStorage`)로 저장되고 Renderer·DB·로그에 평문으로 노출되지 않습니다. 키가 없는 경우도 로컬 provider는 동작합니다.

## 2. 로컬 provider

### LM Studio
1. [LM Studio](https://lmstudio.ai/)에서 사용할 모델을 다운로드하고 **Local Server**를 시작합니다.
2. 기본 주소는 `http://127.0.0.1:1234/v1`입니다. 서버 탭에 표시된 주소/포트가 다르면 그 값을 입력합니다.
3. StudyHub `AI 채팅 → provider 설정`에서 유형 **LM Studio (로컬)**, Base URL 위 주소를 입력하고 저장합니다.
4. **연결 테스트/모델 목록**을 누르면 서버가 제공하는 모델 ID가 표시됩니다. 목록이 비어 있으면 서버가 실행 중인지 확인하세요.
5. 채팅 탭에서 모델을 선택하고 질문을 입력합니다. 서버가 응답하지 않으면 오류 상태가 표시되고 취소할 수 있습니다.

### Ollama
1. [Ollama](https://ollama.com/)를 설치하고 `ollama serve`를 실행한 뒤 `ollama pull <모델>`로 모델을 받습니다.
2. 기본 주소는 `http://127.0.0.1:11434`입니다.
3. 유형 **Ollama (로컬)**, Base URL 위 주소를 입력하고 저장합니다.
4. 연결 테스트로 `/api/tags`에서 모델 목록을 불러옵니다.
5. 채팅은 `/api/chat` 스트리밍을 사용하며, 토큰 사용량이 제공되면 표시합니다(없으면 `-`).

### OpenAI 호환 엔드포인트
- vLLM, llama.cpp 서버, 기타 OpenAI 호환 API는 유형 **OpenAI 호환 엔드포인트**를 선택하고 base URL을 입력합니다.
- 자동 모델 발견이 되는 경우 목록이 표시되고, 안 되는 경우 **수동 모델 ID**에 정확한 ID를 쉼표로 입력합니다(카탈로그를 하드코딩하지 않습니다).

## 3. 클라우드 provider (사용자 소유 키)

| 유형 | 기본 Base URL | 키 입력 |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | 사용자 API 키 |
| OpenRouter | `https://openrouter.ai/api/v1` | 사용자 API 키 |
| Groq | `https://api.groq.com/openai/v1` | 사용자 API 키 |
| Gemini | `https://generativelanguage.googleapis.com/v1beta` | 사용자 API 키 |
| Claude | `https://api.anthropic.com/v1` | 사용자 API 키 |

- 클라이언트/계정 등록은 사용자가 직접 수행합니다. StudyHub는 앱 등록이나 로그인을 자동으로 만들지 않습니다.
- 원격 endpoint는 **HTTPS만** 허용됩니다. URL에 `user:pass@` 형태의 자격증명을 넣을 수 없습니다.
- 로컬 전용 모드를 끄고, 원격 전송에 동의한 뒤에만 채팅 요청이 전송됩니다.
- 사설 IP(LAN, 예: `http://192.168.0.10:11434`)는 **별도로 "LAN endpoint 허용" 체크**를 켜야 합니다. 체크만으로 충분하지 않고 채팅 메시지별 원격/LAN 전송 동의도 필요합니다(기본 OFF). localhost는 항상 허용됩니다.
- 키는 입력칸에 한 번 입력하면 암호화 저장되고, 기존 키를 유지하려면 비워 두고 저장하면 됩니다. **지우려면 별도 제거 동작이 필요합니다.**

## 4. 모델/capability 정책

- 모델 목록은 provider API에서 조회합니다(하드코딩 카탈로그 없음). 수동 모델 ID는 발견 실패 시 대체 수단입니다.
- `stream`, `tool calling`, `vision`, `reasoning`, 컨텍스트 한도는 provider가 명시한 값만 신뢰합니다. 알 수 없으면 **unknown**으로 표시하며 추정하지 않습니다.
- tool calling을 신뢰할 수 없는 모델은 일반 채팅으로 자동 폴백합니다(GOAL-7-1에서는 도구 실행 자체가 없음).
- 사용량(토큰 수)은 provider가 반환할 때만 표시합니다. 비용은 provider가 명시하지 않으면 표시하지 않으며 추정하지 않습니다.

## 5. 동작/제한

- 응답은 토큰 단위로 스트리밍되고, 취소 버튼으로 중단할 수 있습니다. 일시적 오류는 지수 백오프로 최대 3회 재시도합니다.
- 세션은 로컬 DB에 저장되며 **이름 변경과 시스템 프롬프트 편집**이 가능합니다(채팅 화면의 "대화 설정"). 대화 기록에는 자격증명이 저장되지 않습니다.
- provider 설정에서 **채팅/임베딩/추론 모델을 각각 선택**할 수 있습니다. 임베딩은 GOAL-7-2, 추론 모델 분리는 이후 단계에서 사용하며 지금은 설정 값만 보존합니다.
- 첨부/인용/문서 자동 업로드, RAG, 에이전트 도구 실행은 아직 구현되지 않았습니다.
- 실제 로컬 서버(LM Studio/Ollama) 연결과 클라우드 API 호출은 이 저장소의 자동화 테스트에서 **수행하지 않았습니다(UNVERIFIED)**. 테스트는 mocked HTTP 응답만 사용합니다.
- 실제 Microsoft/Google API 및 OneDrive 하이드레이션 역시 승인 부재로 **UNVERIFIED**입니다.
