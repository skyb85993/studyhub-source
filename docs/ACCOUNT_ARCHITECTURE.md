# StudyHub 계정·동기화 아키텍처 (ACCOUNT-01)

## 신뢰 경계

- **Renderer**: 계정 화면/상태만 표시. 토큰·키·DB 비밀번호·서비스 역할 키는 절대 읽지 않는다.
- **Preload**: `account:getStatus`, `account:getDeviceId`만 노출(파일/URL/토큰 인자 없음).
- **Main**: 설정 발견, safeStorage 세션, SQLite 계정 테이블, Supabase 클라이언트, 동기화 오케스트레이션을 전담.
- **Supabase/PostgreSQL**: RLS로 `auth.uid()` 소유자만 접근. Storage는 비공개 버킷만 사용.

## 로컬 데이터 (SQLite v17)

| 테이블 | 역할 |
|---|---|
| `cloud_accounts` | StudyHub 계정(UUID) + Google subject. provider CHECK로 Google만 허용 |
| `cloud_devices` | 기기 UUID, 이름, 아키텍처, 앱 버전, 마지막 동기화, 해지 시각 |
| `cloud_profiles` | 이전 가능한 표시 설정(테마/로케일/모션), revision |
| `cloud_sync_state` | 계정·기기별 cursor, 상태, 오류 메시지 |
| `cloud_outbox` | 엔티티별 upsert/delete 작업, revision, attempts, last_error |
| `cloud_tombstones` | 삭제 전파용 (account, kind, entity_id) |

기존 학습/검색/인덱스 테이블은 변경하지 않는다. 마이그레이션은 비파괴 추가이며
실패 시 pre-migration 백업으로 복구된다.

## 기기 식별자

- 설치마다 `cloudDeviceId`(UUID v4)를 설정에 한 번 생성한다.
- 계정 전환/로그아웃으로 기기 ID가 바뀌지 않는다.
- 절대 로컬 경로를 클라우드에 보내지 않고, 문서/노트는 클라우드 파일 ID 또는 명시적 매핑을 사용한다.

## 설정 발견

1. 환경변수 `STUDYHUB_SUPABASE_URL`, `STUDYHUB_SUPABASE_PUBLISHABLE_KEY`, `STUDYHUB_GOOGLE_CLIENT_ID`
2. 격리 userData의 `cloud-config.json`(공개 값만)
3. 없으면 `ready:false` — 로그인 버튼 비활성, Continue Locally는 항상 가능

금지 키(`service_role`, DB 비밀번호, OAuth client secret)가 config 파일에 있으면 즉시 예외를 던진다.

## 현재 범위 제외

Microsoft Entra 인증과 Microsoft To Do/OneDrive API 연결 UI는 숨겼다. 관련 코드와 기존 계정/토큰 데이터는
삭제하지 않고 보존하며, 로컬 OneDrive 폴더 색인/하이드레이션 기능은 그대로 동작한다.
향후 다시 활성화할 때는 사용자 승인을 먼저 받는다.
