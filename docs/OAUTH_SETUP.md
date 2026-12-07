# OAuth 클라이언트 등록 안내 (D-08)

> 이 문서는 **사용자 계정 소유** 클라이언트 등록 절차만 설명한다. StudyHub는 어떤 OAuth 앱도 등록하지 않고, client secret을 코드·설정·번들에 포함하지 않으며, 실제 계정 로그인/API 호출을 수행하지 않는다.

## 현재 상태 (GOAL-6-2)

- **Microsoft To Do / OneDrive**: 실제 Microsoft Graph provider. 사용자가 아래 절차로 발급한 Entra **Client ID**를 설정하고 명시적으로 연결해야 동작한다. 읽기(가져오기)가 기본이며, To Do 쓰기는 별도 동의 후 명시적 액션에서만 수행한다. OneDrive는 승인된 폴더의 파일만 주문형 다운로드한다.
- **Google Drive / Gmail / Google Calendar**: 실제 Google API provider(GOAL-6-3). 사용자가 Google Cloud OAuth 클라이언트 ID를 설정하고 명시적으로 연결해야 동작한다. 읽기/가져오기만 기본이며 캘린더 쓰기는 별도 동의 후 명시적 액션에서만 수행한다. Gmail 자동 생성, 메일 발송/삭제, Drive 업로드는 없다.
- OAuth는 모든 provider에서 Authorization Code + PKCE S256 + state + 127.0.0.1 루프백 콜백을 사용한다. mock의 승인 URL은 로컬 `/authorize → /mock-authorize → /callback`, Microsoft의 승인 URL은 `login.microsoftonline.com`이다.
- 자격증명은 Main의 `safeStorage`(OS 키체인/DPAPI)로만 암호화 저장하며 렌더러·로그·DB에 평문으로 저장되지 않는다. 암호화 불가 시 fail-closed.
- 자동 쓰기·원격 삭제·계정 전체 일괄 다운로드는 없다. Windows Files On-Demand 하이드레이션 로직은 변경하지 않았다(실제 동작은 미검증).

## RC-UX-01 간편 로그인 / 개발자 등록 정보

- 일반 사용자는 `설정 → 서비스 연동 → Microsoft로 시작하기 / Google로 시작하기`만 누릅니다.
  **Client ID 입력칸은 고급(BYO) 섹션에만 있으며, client secret 입력칸은 없습니다.**
- 개발자 소유 데스크톱 앱 등록 정보는 빌드/배포 환경에서 주입합니다.
  - `STUDYHUB_DEV_MS_CLIENT_ID`: Entra 공개 클라이언트(데스크톱/모바일) 애플리케이션 ID
  - `STUDYHUB_DEV_GOOGLE_CLIENT_ID`: Google Cloud **데스크톱 앱** OAuth 클라이언트 ID
  - 값이 없으면 간편 로그인은 오류/대기 상태로 끝나고 **가짜 연결 성공을 표시하지 않습니다.**
- 등록 요구사항: 리다이렉트는 `http://127.0.0.1/callback`(루프백, 임시 포트 허용),
  인증은 Authorization Code + PKCE S256, state 1회성·5분 만료, **공개 클라이언트(secret 없음)**,
  최소 스코프(`Tasks.Read`/`Files.Read`/Drive/Gmail/Calendar 읽기 전용).
- 쓰기 권한은 별도 동의 후 명시적 액션에서만 요청합니다. 토큰은 safeStorage에만 저장하고
  계정별로 격리합니다. 실제 계정/API 호출은 소유자 승인 전까지 수행하지 않습니다.

## 보안 프로토콜 (구현 기준)

1. **Authorization Code + PKCE S256** — `code_verifier`는 32바이트 난수(base64url, 43자), `code_challenge = BASE64URL(SHA256(ASCII(verifier)))`, `code_challenge_method=S256`. RFC 7636 §4.1~4.2/Appendix B 준수. `plain`은 사용하지 않는다.
2. **state** — 세션마다 32바이트 난수를 발급하고 authorize URL과 콜백에 포함. 콜백은 state 일치·미사용·미만료·provider 일치를 검증하며, 성공 시 즉시 소비해 replay를 차단한다.
3. **리다이렉트** — `http://127.0.0.1:<OS가 정한 임시 포트>/callback`만 허용. 다른 경로는 404. 바인딩은 루프백 한정.
4. **세션 수명** — 기본 5분(설정 가능). 만료·취소·오류 콜백은 세션과 서버를 정리하고 재인증을 요구한다.
5. **자격증명** — `main/credentials.ts`의 `createCredentialStore`에 위임. 암호화 불가 시 fail-closed(저장/사용 불가), 평문 저장 경로 없음. 연결 해제 시 즉시 삭제.
6. **IPC** — `sync:invoke`는 발신자 프레임 검증 + op 화이트리스트 + `{ input }` envelope 검증을 통과해야 한다. 토큰/검증자/인증 코드는 IPC 응답에 포함되지 않는다.

## 실제provider를 연결할 때 (GOAL-6-2 이후, 승인 필요)

아래는 **사용자가 직접** 수행하고 승인해야 하는 절차다. StudyHub가 자동으로 계정을 만들거나 등록하지 않는다.

### Microsoft (To Do / OneDrive) — GOAL-6-2 실제 연결 절차

1. **앱 등록**: 사용자가 [Entra 관리 센터 → 앱 등록](https://entra.microsoft.com/)에 로그인해 **새 등록**을 만듭니다. 이름은 예: `StudyHub Local`.
2. **지원 계정 종류**: 개인 Microsoft 계정과 조직 계정을 함께 쓰려면 **모든 Microsoft 계정 사용자 및 개인Microsoft 계정사용자*(`common`)**를 선택합니다. 조직 전용이면 해당 테넌트 ID를 앱 설정의 `테넌트` 칸에 입력합니다.
3. **리다이렉트 URI**: 플랫폼 구성을 추가하고 **모바일 및 데스크톱 애플리케이션**을 선택한 뒤 리다이렉트 URI로 `http://127.0.0.1/callback`을 등록합니다. StudyHub는 `127.0.0.1`의 임시 포트로 `/callback`을 열고, 포트가 바뀌어도 Entra의 일치 규칙(호스트+경로, 루프백 포트 허용)에 따라 콜백이 처리됩니다. 다른 호스트/경로는 앱에서 거부합니다.
4. **인증 방식**: **공개 클라이언트/네이티브 앱**으로 등록하고 client secret을 만들지 않습니다(만들었다면 사용하지 않습니다). 코드는 Authorization Code + **PKCE S256**만 사용합니다.
5. **최소 권한(위임)** — `Microsoft Graph`:
   - Microsoft To Do 읽기: `Tasks.Read`, `offline_access`
   - OneDrive 읽기: `Files.Read`, `offline_access`
   - **별도 쓰기 동의**: To Do에 할 일을 추가할 때만 `Tasks.ReadWrite`를 추가로 요청합니다(설정 화면의 "쓰기 권한에 동의" 버튼). 자동 승격/자동 쓰기/원격 삭제는 없습니다.
6. **Client ID 복사**: 앱 등록의 **애플리케이션(클라이언트) ID**를 복사해 StudyHub `설정 → 서비스 연동 → 사용자 소유 Entra 앱 설정`의 `Client ID`에 입력하고 저장합니다. 이 값은 공개 식별자이며 비밀이 아닙니다. Client secret은 입력칸이 없습니다.
7. **연결**: 같은 화면의 Microsoft To Do/OneDrive 카드에서 **연결**을 누르면 시스템 브라우저로 로그인/동의 페이지가 열립니다. 승인 후 루프백 콜백으로 돌아오면 앱이 state/PKCE를 검증하고 토큰을 OS 암호화 저장소에 보관합니다. 연결 직후에는 읽기 권한만 활성입니다.
8. **동기화/해제**: 연결 후 **동기화**로 증분 가져오기를 실행합니다. OneDrive는 폴더를 열어 파일을 확인하고, 승인된 폴더의 파일만 앱 전용 다운로드 폴더(최대 50MB/파일)에 저장해 기존 색인/추출에 연결합니다. **연결 해제** 시 토큰은 즉시 삭제되고 가져온 로컬 데이터 유지/삭제를 사용자가 선택합니다. 원격 서비스의 데이터는 변경하지 않습니다.
9. **정리**: 더 이상 쓰지 않으면 사용자가 Entra 앱 등록과 관리자 동의를 직접 취소/삭제합니다. 앱은 자동으로 등록이나 동의를 철회하지 않습니다.

> 실제 API 호출/로그인은 위 설정과 사용자의 명시적 연결 클릭이 있어야 발생합니다. 이 저장소의 자동화된 테스트는 mocked HTTP 응답만 사용하며 실제 계정에 연결하지 않습니다.

### Google (Drive / Gmail / Calendar) — GOAL-6-3 실제 연결 절차

1. **프로젝트/API 활성화**: 사용자가 [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 만들고 **Google Drive API, Gmail API, Google Calendar API**를 활성화합니다.
2. **OAuth 동의 화면**: 사용자 유형(내부/외부)과 테스트 사용자를 사용자가 지정합니다. 게시/검토 여부도 사용자가 결정합니다. 앱이 자동으로 게시하거나 테스트 사용자를 추가하지 않습니다.
3. **OAuth 클라이언트**: **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID → 앱 종류 "데스크톱 앱"**을 선택합니다. 승인된 리다이렉트 URI에 `http://127.0.0.1`을 추가합니다(StudyHub는 127.0.0.1의 임시 포트 `/callback`만 허용합니다).
4. **클라이언트 ID 입력**: 발급된 `000000000000-xxxx.apps.googleusercontent.com` 형태의 **Client ID만** StudyHub `설정 → 서비스 연동 → Google Cloud OAuth 클라이언트 ID`에 입력하고 저장합니다. client secret 입력칸은 없으며 앱에 포함하지 않습니다.
5. **최소 권한(읽기)**: Drive `https://www.googleapis.com/auth/drive.readonly`, Gmail `https://www.googleapis.com/auth/gmail.readonly`, Calendar `https://www.googleapis.com/auth/calendar.readonly`, 그리고 `openid`/`offline_access` 동의를 요청합니다. `access_type=offline`과 PKCE S256을 사용합니다.
6. **연결**: 각 provider 카드의 **연결**을 누르면 시스템 브라우저에서 Google 로그인/동의가 진행되고, 루프백 콜백으로 돌아와 state/PKCE를 검증한 뒤 토큰을 safeStorage에 암호화 저장합니다. 클라이언트 ID가 없으면 연결 버튼이 비활성입니다.
7. **Drive**: 폴더를 열어 파일을 확인하고 **승인**한 폴더의 파일만 주문형 다운로드합니다(파일당 50MB). 구글 네이티브 문서는 PDF/CSV로 내보내 기존 색인/추출에 연결합니다. Main이 `sync_google_folders`와 파일의 조상 폴더를 대조해 미승인 다운로드를 거부합니다. 업로드/원격 수정은 없습니다.
8. **Gmail**: 라벨/검색 필터로 메타데이터만 가져오고, 사용자가 선택한 메시지의 본문만 온디맨드로 읽습니다. 스크립트/원격 이미지는 제거한 평문으로 표시하며 "할 일/일정 후보"는 **검토용 표시일 뿐 자동 생성되지 않습니다**. 발송/삭제/메일함 수정은 없습니다.
9. **Calendar**: 여러 캘린더를 선택해 증분 가져오며 종일·반복(RRULE)·시간대를 보존하고 기존 캘린더 화면의 충돌 해결을 사용합니다. 원격 생성은 **캘린더 쓰기 권한(`calendar.events`) 별도 동의** 후 명시적 "캘린더에 추가" 버튼에서만 수행됩니다.
10. **연결 해제/폐기**: 연결 해제 시 로컬 암호화 토큰을 삭제하고 Google 토큰 폐기를 시도합니다(실패해도 로컬 삭제는 진행). 가져온 로컬 데이터 유지/삭제는 사용자가 선택하며 원격 데이터는 변경하지 않습니다.

### 연결 해제 시

- 로컬 암호화 토큰은 즉시 삭제하고, 사용자가 **가져온 데이터 유지 / 삭제**를 명시적으로 선택한다.
- 원격 서비스의 데이터는 변경하지 않는다(읽기 전용). 필요하면 사용자가 서비스에서 직접 토큰을 폐기한다.

## 미검증 / 금지 사항

- 실제 Entra/Google 앱 등록, 로그인, API 호출, 온디맨드 다운로드는 이 단계에서 **수행하지 않는다**.
- OneDrive 온라인 전용 파일의 실제 하이드레이션은 GOAL-5-3에서 사용자 승인 부재로 **미검증**이며, 이 변경으로 검증된 것이 아니다.
- 이 문서의 절차를 근거로 자동 등록/자동 연결을 구현하지 않는다.
