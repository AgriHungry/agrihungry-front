# 소셜 로그인 시작 버튼과 OAuth 콜백 화면 (SCRUM-28, FE)

BE의 A-7 `GET /api/v1/auth/oauth2/{google|naver}`·A-8 `.../callback`에 맞춘 FE 화면이다. **기본은 버튼이 없다.**
계약 근거는 BE 저장소 `docs/deployment/SCRUM-25-oauth-rollout.md`다. 실제 Google·네이버·BE에 연결해 확인하지 않았다.

## 설정

| 빌드 변수 | 기본 | 값 |
| --- | --- | --- |
| `VITE_OAUTH_PROVIDERS` | 비어 있음(버튼 없음) | 쉼표로 구분한 `google`, `naver`. 그 밖의 값은 무시 |

버튼(`Google로 계속하기`·`네이버로 계속하기`)은 로그인하지 않은 `/login`에만 보인다. 누르면 `VITE_API_BASE_URL` + `/auth/oauth2/{provider}`로
**전체 페이지 이동**한다(fetch 아님). 이 설정은 콜백 화면을 켜고 끄지 않는다. 콜백 화면은 항상 있다.

| 실행 방식 | A-7 주소 |
| --- | --- |
| 배포, `VITE_API_BASE_URL` 절대 URL | API origin의 A-7 |
| 로컬 개발 프록시 (`AGRIHUNGRY_DEV_API_PROXY_TARGET`) | FE origin의 `/api/v1/...` → 프록시가 로컬 BE로 전달 |
| 개발 mock (`VITE_USE_MOCK=true`) | mock에는 A-7·A-8이 없다. 이동하면 라우터의 404 화면 |
| `VITE_API_BASE_URL` 미설정 배포 | FE 도메인의 `/api/v1/...` → 404 (README "Vercel 배포 설정") |

A-7의 429(IP당 30회/분)·503 `OAUTH_UNAVAILABLE`은 브라우저가 이동 중이라 ProblemDetail JSON이 그대로 보인다. FE는 가로챌 수 없다.

## 콜백 `/auth/oauth/callback`

로그인 없이 열린다. `status` query만 읽고, 들어오자마자 `replace`로 query·fragment를 지운 뒤에 요청을 보낸다. 다른 query는 읽거나 보내거나 기록하지 않는다.
제공자 이름은 주소에 없으므로 표시하지 않는다.

| `status` | 동작 |
| --- | --- |
| `SUCCESS` | A-5로 로그인 상태를 만들고 `/`로 `replace`(이메일 로그인 성공과 같은 곳). 실패하면 실패 안내 + 로그인 링크 |
| `NEED_PROFILE` | "추가 정보 입력 가입은 아직 준비 중" 안내 + 로그인·이메일 회원가입 링크 |
| `NEED_EMAIL_VERIFICATION` | "이메일 확인은 아직 준비 중" 안내 + 로그인 링크 |
| `EMAIL_CONFLICT` | 같은 이메일의 기존 계정 안내 + 이메일 로그인 링크 |
| `FAILED`, 없음, 모르는 값, 중복 | 실패 안내 + 로그인 화면 링크 |

## `SUCCESS`의 세션 처리

A-8은 `login()`을 거치지 않고 refresh 쿠키를 바꾼다. 그래서 "이 탭이 버튼으로 시작했다"는 일회용 `sessionStorage` 표시
(`agrihungry-oauth-started`, 값 `1`, 비밀 아님)로 두 경우를 나눈다. 표시는 콜백에 들어오면 `status`와 관계없이 읽는 즉시 지우고,
콜백이 아닌 주소로 앱을 새로 열면(제공자 화면에서 돌아선 경우 등) 지운다.

- **표시 있음 + `SUCCESS`** (`session.completeExternalLogin()`): 첫 로딩 재발급 대신, 재발급·로그인과 같은 Web Locks 안에서 이전
  불명확 표식과 관계없이 A-5를 한 번 보낸다. 성공하면 이메일 로그인과 같이 표식을 해제하고 로그인 순번을 올리고
  `session-started`를 알린다. 이전 계정으로 로그인해 둔 탭은 그 로그인을 끝낸다.
- **표시 없음** (직접 접근, 위조 링크, `sessionStorage` 불가): 기존 첫 로딩 A-5만 쓴다. 불명확 표식이 있으면 보내지 않고 실패한다.

| 표시가 있을 때의 A-5 결과 | 불명확 표식 | 로그인 순번·다른 탭 |
| --- | --- | --- |
| 성공 | 해제 | 순번 증가, `session-started` |
| 401, 503 `AUTH_STATE_UNAVAILABLE` | **이전 값으로 되돌림** (없었으면 없음) | 그대로, 알림 없음 (`login()` 실패와 같음) |
| 타임아웃·연결 끊김·코드 없는 응답 등 불명확 | **남김** (A-5 공통 규칙) | 순번 그대로, 기존 `refresh-uncertain` 알림 |
| Web Locks·localStorage 불가 | 건드리지 않음 | A-5를 보내지 않음 |

## 알려진 한계

- 표시가 있어도 A-5가 503 `AUTH_STATE_UNAVAILABLE`이고 이전 표식이 없었으면, 쿠키는 새 계정의 것인데 순번은 그대로다.
  이전 계정으로 로그인해 둔 다른 탭은 다음 재발급에서 새 계정 토큰을 받을 수 있다. 표시 없이 도착한 `SUCCESS`도 같다.
- Web Locks나 localStorage를 쓸 수 없는 환경(예: 보안 컨텍스트가 아닌 LAN 주소)은 자동 재발급이 없어 소셜 로그인을 완료할 수 없다.
- 위 실패 뒤 이전 표식이 남은 브라우저는 새로고침으로 복원되지 않는다. 소셜 로그인을 다시 시작하거나 이메일로 로그인해야 한다.
- 브라우저는 주소를 지우기 전에 받은 정적 파일 요청의 Referer까지는 바꾸지 못한다. A-8이 FE URL에 붙이는 값은 `status`뿐이다.

## 운영에서 켜는 순서 (이 변경에서는 실행하지 않음)

1. 이 FE를 배포하고 `https://app.agrimate.site/auth/oauth/callback`(운영 예정 값)이 열리는지 확인한다. 버튼 변수는 아직 비운다.
2. 제공자 콘솔에 BE redirect URI를 등록한다(BE 문서 §5).
3. BE `prod.env`의 `OAUTH_FE_CALLBACK_URL`을 위 FE 주소와 **글자 그대로 같게** 넣고(query·fragment 없음) 제공자를 켠다.
4. FE 빌드 환경에 `VITE_OAUTH_PROVIDERS`(켠 제공자만)와 절대 `VITE_API_BASE_URL`을 넣고 다시 빌드·배포한다.
5. 제공자별로 시작 → 콜백 → 결과를 확인하고, 로그와 FE 주소에 `code`·`state`·토큰이 없는지 본다.

되돌리기: FE는 `VITE_OAUTH_PROVIDERS`를 비워 재배포하고, BE는 `OAUTH_*_ENABLED=false`.

## 아직 없는 것

- A-9 소셜 가입(HTTP가 BE에 없음). `NEED_PROFILE`의 가입 증명 쿠키는 쓰지 않는다.
- A-13·A-14 이메일 확인.
- 계정 연결 표시, 비밀번호 재설정·탈퇴 화면.
- 배포 환경의 실제 제공자 확인(SCRUM-52).
