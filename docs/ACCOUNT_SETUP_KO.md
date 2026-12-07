# StudyHub 계정·동기화 설정 (ACCOUNT-01, 한국어)

> 현재 개발 범위는 **Google 단일 소셜 로그인**과 Supabase 기반 계정/멀티디바이스입니다.
> Microsoft Entra 인증·To Do/OneDrive API 연결은 범위에서 제외되었지만 기존 코드와 사용자 데이터는 보존합니다.
> 로컬 OneDrive 폴더 색인/하이드레이션 기능은 그대로 유지됩니다.
> 로컬 모드(Continue Locally)는 항상 제한 없이 사용할 수 있습니다.

## 1. 로컬에 필요한 값 (요청 사항)

아직 이 개발 환경에는 다음 값이 없습니다. 소유자가 **로컬 환경변수**로 제공해야 하며
저장소·코드·번들·로그에 넣지 않습니다.

| 환경변수 | 설명 |
|---|---|
| `STUDYHUB_SUPABASE_URL` | Supabase Project URL (`https://<ref>.supabase.co`) |
| `STUDYHUB_SUPABASE_PUBLISHABLE_KEY` | publishable(anon) key — 서비스 역할 키 금지 |
| `STUDYHUB_GOOGLE_CLIENT_ID` | Google Cloud **데스크톱 앱** OAuth 클라이언트 ID |
| `STUDYHUB_SUPABASE_STORAGE_BUCKET` | 선택 — 비공개 Storage 버킷 이름 |

또는 격리 userData에 `cloud-config.json`을 둘 수 있습니다(공개 값만).

```json
{
  "supabaseUrl": "https://<ref>.supabase.co",
  "publishableKey": "sb_publishable_...",
  "googleClientId": "000000000000-xxxx.apps.googleusercontent.com",
  "storageBucket": "studyhub-files"
}
```

`service_role`, `databasePassword`, `clientSecret` 같은 키가 파일에 있으면 앱이 즉시 거부합니다.
값이 없으면 계정 화면에 "설정 대기"를 표시하고 Google 로그인 버튼을 비활성화합니다. **가짜 성공은 없습니다.**

## 2. PostgreSQL / RLS 설정

- 마이그레이션: `supabase/migrations/0001_account_foundation.sql`
- 포함 객체: `studyhub_accounts`, `studyhub_devices`, `studyhub_profiles`,
  `studyhub_sync_state`, `studyhub_outbox`, `studyhub_tombstones`
- 모든 사용자 소유 테이블에 RLS를 활성화하고 `auth.uid()` 기반 정책을 적용합니다.
- Storage 버킷은 비공개로만 만듭니다(공개 버킷 금지).
- 실제 스테이징 적용·쓰기는 **사용자 승인 후**에만 수행합니다.

## 3. Google 로그인 흐름 (ACCOUNT-02)

- `계정 → Google로 계속하기`는 Main에서 PKCE S256/state/루프백 콜백을 생성하고
  **시스템 브라우저**에서 Google 승인 화면을 엽니다.
- 콜백의 state·provider·만료·재사용을 검증한 뒤 Supabase로 코드를 교환하고,
  세션은 `safeStorage`로 암호화하여 Main에만 저장합니다. Renderer에는 이메일/표시이름/만료/스코프만 전달합니다.
- 취소 버튼은 대기 중인 루프백 서버와 타이머를 정리합니다. 오프라인 상태에서도 앱은 정상 시작되며
  "오프라인 세션" 상태로 표시됩니다.
- 신원 연결은 `provider + providerSubject` 기준입니다. **이메일만 일치하는 계정은 자동 병합하지 않습니다.**
- StudyHub 로그인과 Drive/Gmail/Calendar 서비스 권한은 별도 OAuth 세션으로 분리됩니다.

## 4. 동기화 데이터 범위와 동의 (ACCOUNT-03)

- 대상: 학기/과목/강의/할 일/시험/캘린더/노트/오답/태그/북마크/연결/이전 가능한 설정.
- 제외: API 키, provider 토큰, 로컬 색인, 기기 고유 설정, AI 채팅·첨부(기본 OFF).
- 로컬 절대경로를 보내지 않고 클라우드 파일 ID 또는 명시적 기기 매핑을 사용한다.
- `계정` 화면에서 대기 건수/종류 미리보기 → **체크박스 동의 → 백업 생성 후 가져오기** 순서로 진행한다.
- 수동 동기화/일시정지/재개를 제공하며, 실제 Supabase 전송은 자격증명과 승인 대기 중 오프라인 transport만 동작한다.

## 5. 충돌 처리 (ACCOUNT-04)

- 동시 편집/삭제 충돌은 `cloud_conflicts`에 기록되고 **자동으로 덮어쓰지 않습니다**.
- 계정 화면에 충돌 카드(로컬/원격 revision과 내용)가 표시되며 사용자가 `로컬 유지` 또는 `원격 적용`을 선택합니다.
- revision 비교로 시계 skew를 처리하며, 전송 실패 시 outbox를 유지해 대기 편집을 보존합니다.
- 중복 요청은 idempotent key(account/kind/entity/revision)로 제거됩니다.

## 6. 기기·세션 관리 (ACCOUNT-05)

- 계정 화면에 등록 기기 목록(이름/아키텍처/마지막 동기화/해지 상태)과 현재 기기를 표시합니다.
- 기기 이름 변경과 다른 기기 해지가 가능하며, 현재 기기는 로그아웃으로만 종료합니다.
- 해지는 로컬에서 즉시 적용되고 오프라인 기기에는 재연결 시 반영됩니다(오프라인 한계 명시).
- 이전 가능한 프로필(표시 이름/테마/로케일/모션, revision)을 저장·복원합니다.
- 저장된 Google 계정이 2개 이상이면 계정 화면에서 전환할 수 있습니다. 각 세션은 `account.session.<UUID>`로
  safeStorage에 각각 암호화 저장되고, 로그아웃해도 다른 계정 세션은 유지됩니다.
- RLS는 기반 6개 테이블 + 동기화 대상 12개 엔티티 테이블 + 비공개 Storage 버킷의 사용자 폴더에 적용됩니다
  (`supabase/migrations/0001~0002`). 실제 적용은 승인 후 스테이징에서 수행합니다.
- 원시 OAuth 토큰은 기기 서비스에서 다루지 않으며, 서비스 권한은 기기별 재인증이 필요할 수 있습니다.

## 7. 내보내기·백업·삭제 (ACCOUNT-06)

- `데이터 내보내기`는 계정 범위 메타데이터만 JSON으로 저장하며 토큰/키를 포함하지 않습니다.
- `백업 만들기`는 기존 SQLite 백업 경로(`userData/backups`)를 사용합니다.
- 계정 삭제는 정확한 확인 문구(`DELETE MY ACCOUNT`)를 입력해야 활성화되며,
  삭제 전 백업을 만듭니다. **로컬 학습 데이터(과제·노트·오답·색인)는 자동 삭제하지 않습니다.**
- 계정 전환 시에도 로컬 프로필은 격리되며, RLS와 Main 필터로 다른 계정 데이터에 접근할 수 없습니다.

## 8. Google 데스크톱 OAuth 요구사항

- 애플리케이션 유형: **데스크톱 앱**(web client secret 없음)
- 승인된 리다이렉트 URI: `http://127.0.0.1` 루프백(앱이 임시 포트를 열고 state/PKCE를 검증)
- Authorization Code + PKCE S256, state 1회성·만료, 최소 스코프(프로필/이메일)
- StudyHub 계정과 Google 서비스 권한은 분리하며, 연결된 서비스 권한은 별도 동의로 관리합니다.

## 9. 배포용 공개 설정 (ACCOUNT-LIVE)

- 빌드 시 `npm run prepare:cloud`가 승인된 공개 값(Supabase URL, publishable key, Google desktop Client ID)만
  `out/cloud-config.json`에 생성하고, 설치 프로그램은 이를 `resources/cloud-config.json`에 포함합니다.
- 일반 사용자는 환경변수 설정이나 Client ID 입력 없이 로그인 버튼을 사용할 수 있습니다(검증: source=`bundled`, ready=true).
- 서비스 역할 키/DB 비밀번호/OAuth secret은 생성·번들·커밋하지 않습니다(검증: BUNDLED_SECRETS_PRESENT=false).
- 실제 Google 로그인 완주, 스테이징 SQL 적용, 2계정 RLS/Storage 검증, Drive/Gmail/Calendar 승인은 사용자 조치 대기입니다.

## 10. 실연동 검증 결과 (ACCOUNT-LIVE-VERIFY)

- 스키마 사전 점검: `studyhub_*` 10개 테이블이 인증된 공개 키로 조회됨(200, 표시 행 0). 마이그레이션 재적용 없음.
- 익명 쓰기 `ANON_INSERT_HTTP 401`, 위조 JWT `FORGED_TOKEN_HTTP 401`, 익명 조회는 RLS로 행 0 → 기초 격리 확인.
- 직접 Google Desktop OAuth 설정은 유효(`GOOGLE_AUTHORIZE_HTTP 302`, invalid_client 아님).
- **Supabase Google 제공자는 비활성**(`Unsupported provider: provider is not enabled`, HTTP 400) → Supabase 경유 로그인은 사용자 대시보드에서 Google provider 활성화 및 리다이렉트 허용 필요.
- 실제 구글 로그인 완주, 2계정 RLS, Storage 정책 실적용, Drive/Gmail/Calendar 동의는 사용자 상호작용/추가 계정 대기 → UNVERIFIED.
- rc.3 설치 프로그램으로 시작 메뉴 등록 및 기존 userData 제자리 업그레이드 재확인.

## 11. OAuth 콜백 설정 위치 (ACCOUNT-LIVE-FINAL)

- **Supabase 경유 로그인**: Supabase Dashboard → Authentication → Providers → Google에서 제공자를 켜고
  사용자의 Google OAuth Client ID/Secret을 등록합니다. Google Cloud Console → OAuth 클라이언트 →
  **승인된 리다이렉트 URI**에 `https://<project-ref>.supabase.co/auth/v1/callback`을 추가해야 합니다.
  앱은 `redirect_to=http://127.0.0.1/callback`을 함께 보내며 Supabase가 Google 콜백을 중계합니다.
- **직접 Google Desktop OAuth**: 앱이 `http://127.0.0.1:<임시 포트>/callback`만 바인딩합니다.
  데스크톱 앱 등록에서는 루프백 포트가 동적으로 바뀌어도 허용됩니다. 웹 클라이언트를 쓴다면
  `http://127.0.0.1` 패턴을 승인된 리다이렉트 URI에 추가해야 합니다.
- 실제 구현은 `main/sync/oauth.ts`가 127.0.0.1에만 바인딩하고 `/callback` 경로만 처리하며,
  state 1회성·만료·재사용 검증과 `code_verifier`의 Main 전용 보관을 수행합니다.
  루프백 콜백 수신 시 `onGrant`로 로그인이 자동 완료됩니다.

## 12. 루프백 콜백 장애 원인과 수정 (OAUTH-CALLBACK-FIX)

- **원인 1**: 앱이 Google 인증 코드를 직접 받은 뒤 Supabase PKCE 토큰 엔드포인트로 교환하고 있어,
  Supabase 세션으로 전환될 수 없었습니다. 이제 `https://<ref>.supabase.co/auth/v1/authorize?provider=google`
  로 시작하고 `redirect_to=http://127.0.0.1:<임시 포트>/callback`을 사용합니다.
- **원인 2**: 콜백 리스너 수명이 5분이라 사용자가 브라우저 로그인을 늦게 끝내면 서버가 종료되어
  브라우저에 연결 실패가 표시될 수 있었습니다. 수명을 15분으로 연장했습니다.
- **원인 3**: 브라우저 응답 전에 콜백 핸들러가 세션을 닫아 응답이 끊길 수 있었습니다.
  이제 성공/오류 HTML을 먼저 보내고 다음 틱에서 세션 교환을 시작합니다.
- 확인: Supabase가 포트 포함 루프백 `redirect_to`를 허용(302→Google, `REDIRECT_TO_HAS_PORT=true`).
  패키징 앱에서 리스너가 `127.0.0.1:<port>/callback`에 살아 있고 10초 후에도 응답,
  잘못된 state는 한국어 안내 페이지로 거부되며 가짜 로그인은 없습니다.
- 브라우저 성공 문구: "StudyHub 로그인이 완료되었습니다. 이 창을 닫고 앱으로 돌아가 주세요."
- 오류 시 앱 화면에 한국어 메시지와 `다시 시도` 버튼을 제공합니다.

## 13. STATE_MISMATCH 실제 원인과 rc.6 수정

- 실측(`out/oauth-state-diagnose.cjs`): Supabase `/auth/v1/authorize`에 우리 `state`를 보내도
  `GOOGLE_STATE_MATCHES_OURS=false`, `GOOGLE_STATE_IS_UUID=true` → **GoTrue가 자체 UUID state를 생성**하고
  우리 state는 왕복하지 않습니다. `redirect_to`(루프백 포트 포함)는 그대로 보존됩니다.
- 따라서 rc.5의 콜백 핸들러가 `input.state !== session.state`로 거부해 브라우저에
  "콜백 state가 일치하지 않습니다"가 표시되었습니다(리스너/포트/연결 자체는 정상).
- rc.6에서는 Supabase 경유 로그인에 `delegatedState` 모드를 적용했습니다. GoTrue가 자체 flow-state를
  검증하므로 우리 state 왕복을 요구하지 않고, 대신 **임의 루프백 포트 + PKCE + 인증 코드 1회성**으로
  CSRF/replay를 방지합니다. 일반 provider 흐름은 기존 state 1회성 검증을 유지합니다.
- 타겟 테스트 18개 + 전체 회귀 526 passed / 5 skipped, typecheck/lint/build 0.

## 14. provider 표기 차이 (rc.7)

- rc.6 실로그인에서 콜백이 여전히 거부된 원인은 provider 비교였습니다. StudyHub 코디네이터는
  연동 provider ID `google-drive`를 쓰고, GoTrue 콜백은 `google`을 보낼 수 있어 불일치로 처리됐습니다.
- rc.7에서는 위임 모드에서 provider 비교를 생략하고(GoTrue가 이미 바인딩), 브라우저 오류 페이지가
  `STATE_MISMATCH` / `INVALID_CALLBACK` / `AUTH_FAILED` / `REPLAY` / `SESSION_EXPIRED`를 구분해 표시합니다.

## 15. 실로그인 최종 실패: `error=server_error` (사용자 설정 필요)

- rc.7 실로그인에서 콜백은 정상 도착했고 앱 오류는 `연동이 취소되거나 거부되었습니다: server_error`.
  즉 **Supabase가 Google 인증 코드를 자체 교환하지 못해** 우리 콜백에 `error=server_error`를 보낸 상태입니다.
- 진단 증거:
  - `oauth-supabase-settings-check.cjs`: 공개 설정에서 Google provider는 목록에 있으나 공개 값은 숨겨짐.
  - `oauth-clientid-compare.cjs`: **Supabase가 Google로 보내는 Client ID와 앱 번들 Desktop Client ID가 다름**
    (`CLIENT_IDS_MATCH false`, 해시만 기록 — 값은 미출력).
- 따라서 Supabase 대시보드의 Google provider 설정을 확인해야 합니다(관리자 입력 필요, 앱/코드로 수정 불가):
  1. Supabase → Authentication → Providers → Google: **Client ID와 Client Secret이 같은 Google OAuth 클라이언트(웹 애플리케이션 유형)**의 값인지 확인.
     데스크톱용 Client ID에는 Secret이 없으므로 Supabase 경유 로그인에는 적합하지 않습니다.
  2. Google Cloud → 해당 웹 클라이언트 → 승인된 리다이렉트 URI에
     `https://<project-ref>.supabase.co/auth/v1/callback`이 정확히 등록되어 있는지 확인.
  3. Supabase → Authentication → URL Configuration → Redirect URLs에
     `http://127.0.0.1:*/callback` 또는 실제 사용하는 루프백 패턴이 허용되어 있는지 확인.
  4. Supabase → Authentication → Logs에서 Google 콜백 오류 원문 확인.
- 우리 앱의 Desktop Client ID는 Google Drive/Gmail/Calendar 직접 OAuth용이며, Supabase 자격증명과는 분리합니다.
- 이 설정이 완료되기 전에는 실로그인/실동기화/서비스 연동은 UNVERIFIED이며, 가짜 성공은 표시하지 않습니다.

## 16. 현재 범위 제외

- Microsoft Entra 등록/로그인, Microsoft To Do/OneDrive API 연결: UI에서 숨김, 코드·DB 값은 보존.
- 실제 Google 로그인 완주, 실제 Supabase 쓰기: 자격증명/승인 대기 → UNVERIFIED.

## 17. 확인 방법

```bash
npx vitest run main/db/migrations-v17.test.ts main/account/config.test.ts
npm run typecheck
```
Electron GUI: `설정/계정` 화면에서 `Google로 계속하기`, `로컬로 계속하기`, 기기 UUID,
"설정 대기" 안내를 확인합니다. 960x600/1440x900 및 라이트/다크에서 오버플로 0을 확인했습니다.
