# 소셜 최초 가입 화면 (SCRUM-28, FE)

콜백(`/auth/oauth/callback`)이 `NEED_PROFILE`·`NEED_EMAIL_VERIFICATION`을 주면 오는 화면 `/auth/oauth/signup`이다.
BE의 A-9 `POST /auth/oauth2/signup`, A-13 `POST /auth/oauth2/signup-email/codes`, A-14 `.../signup-email/verifications`에 맞췄다.
계약 근거는 BE `docs/deployment/SCRUM-25-oauth-rollout.md` §2·§2.1(origin/dev `11ab81f`)이다.
**실제 제공자·실제 BE와 맞물려 확인하지 않았다.** 운영 BE는 OAuth와 가입 이메일 확인이 꺼져 있고 FE 운영 빌드의 `VITE_OAUTH_PROVIDERS`도 비어 있다.
새 빌드 변수는 없다: 이 화면은 콜백이 NEED_*를 줄 때만 닿고, 시작 버튼은 기존 `VITE_OAUTH_PROVIDERS`가 가린다.

## 흐름

```
콜백 NEED_EMAIL_VERIFICATION → 이메일 입력 → A-13 → 코드 입력 → A-14 ┐
콜백 NEED_PROFILE ───────────────────────────────────────────────────┴→ 닉네임·약관 → A-9 → /login (안내)
```

- A-9 `201`이면 `setAuthFlash("가입이 끝났습니다. 가입에 쓴 소셜 로그인으로 다시 로그인해 주세요.")` 뒤 `/login`으로 이동한다. A-9는 토큰·세션을
  주지 않으므로 **자동 로그인·A-5 호출은 하지 않는다.** 사용자는 같은 제공자로 다시 로그인한다(A-7→A-8 `SUCCESS`).
- 닉네임·약관은 이메일 가입 화면과 같은 함수를 쓴다(`validateNickname`·`validateAgreements`·`signupAgreements`·`createAvailabilityCheck`, `signupErrorsFrom`의 문구).
  제출 전에 닉네임 중복 확인(A-2)을 하고, 사용할 수 없거나 확인하지 못하면 A-9를 보내지 않는다. `marketing`은 항상 `false`.
  `documentVersion`은 `env.signupDocuments`가 `ready`일 때만 같은 설정의 버전을 보내고, `invalid`면 가입을 막는다. 규칙을 복제하지 않았다.
- 코드 입력·남은 시간·재전송 대기는 재설정 화면과 같은 형태다(`CODE_LENGTH`·`validateResetCode`·`waitText`·`RESEND_INTERVAL_SECONDS` 재사용).
  남은 시간은 A-13의 `expiresIn`, 재전송 가능 시각은 `max(60초, 429의 Retry-After)`.

## 요청 형태

세 요청 모두 `credentials: 'include'`, `Content-Type: application/json`. 가입 증명은 HttpOnly 쿠키라 FE는 읽지도 보내지도 않는다.

| API | 본문 | 성공 |
| --- | --- | --- |
| A-13 | `{ email }` | 202 `{ expiresIn }` |
| A-14 | `{ code }` (숫자 6자리 문자열, 공백·하이픈은 지움) | 204 |
| A-9 | `{ nickname, agreements: { terms, privacy, marketing:false, documentVersion? } }` — 이메일·제공자·증명 없음 | 201 |

요청 하나는 15초(`REQUEST_TIMEOUT_MS`) 안에 끝나야 하며 넘으면 연결 실패와 같게 다룬다. 한 번에 한 요청만 나간다(중복 제출 무시).

## 단계 정보를 메모리에만 두는 방식

- 단계·이메일·코드는 컴포넌트와 흐름 객체의 메모리에만 있다. URL(query·fragment), `localStorage`, `sessionStorage`, 로그에 쓰지 않는다(소스 검사 테스트 있음).
- 콜백 → 가입 화면의 첫 단계는 모듈 변수의 일회용 표시(`setSocialSignupEntry`/`takeSocialSignupEntry`, 10분 수명)로 넘긴다. 콜백 화면의
  "주소의 `status`를 먼저 지운 뒤 요청" 규칙은 그대로다.
- 화면을 떠나면 진행 중 요청을 취소하고 코드 입력값을 지운다. 입력 중에는 첫 로딩 복원이 로그인으로 끝나도 라우터가 이 화면에서 옮기지 않는다(이메일 가입과 같다).

## 단계 정보 없이 열렸을 때 (새로고침·직접 접근)

표시가 없으면 **닉네임·약관 단계**로 시작한다. 요청은 화면이 열리는 것만으로는 나가지 않는다.
- A-9가 `EMAIL_VERIFICATION_REQUIRED`이면 이메일 단계로 옮긴다(증명은 소비되지 않았다).
- `SIGNUP_TOKEN_INVALID`이면 소셜 로그인부터 다시 하라는 안내와 로그인 링크.
- 코드 단계에서 새로고침하면 이메일 단계가 되지 않고 닉네임·약관 단계로 시작해 위 응답을 따라 이메일 단계로 온다. 그때 A-13이 같은 가입
  시도의 60초 간격 안이면 429이므로 "이미 받은 코드가 있으면 입력하기"(남은 시간을 모르는 코드 단계)로 갈 수 있다.
- 로그인한 탭에서는 가입 화면과 같이 `guestOnly`라 이 화면이 보이지 않는다.

## 오류 처리

문구는 모두 `src/auth/socialSignup.js`의 고정 표에서만 나온다(서버 `detail`·`title` 원문은 쓰지 않는다).

| 단계 | 응답 | 화면 |
| --- | --- | --- |
| A-9 | 400 `INVALID_INPUT`(닉네임) | 닉네임 필드 오류. 고쳐 다시 보낼 수 있음. 닉네임 밖 필드는 "입력 값을 확인해 주세요." |
| A-9 | 400 `TERMS_REQUIRED` | 약관 항목 오류. 다시 보낼 수 있음 |
| A-9 | 400 `TERMS_VERSION_MISMATCH` | 이메일 가입과 같은 안내(새로고침해 문서를 다시 확인). 동의를 지우고 새로고침 전에는 보내지 않음 |
| A-9 | 409 `NICKNAME_DUPLICATED` | 닉네임 필드 오류, 다른 닉네임으로 다시 보낼 수 있음 |
| A-9 | 409 `SOCIAL_EMAIL_CONFLICT` | 끝 단계: 같은 이메일의 기존 계정으로 로그인하라는 안내 + 이메일 로그인 링크(콜백의 `EMAIL_CONFLICT`와 같은 뜻) |
| A-9 | 400 `EMAIL_VERIFICATION_REQUIRED` | 이메일 단계로 |
| A-9 | 400 `SIGNUP_TOKEN_INVALID` | 끝 단계: "가입 시간이 지났거나 이미 처리됐습니다. 소셜 로그인을 다시 시작해 주세요." + 로그인 링크 |
| A-9 | 503·500·그 밖의 5xx·연결 실패·시간 초과·2xx 해석 실패 | 끝 단계: "계정이 만들어졌을 수 있으니 소셜 로그인을 다시 시작해 확인" + 로그인 링크. **자동 재전송 없음**, 이 화면에는 다시 보내는 단추도 없다 |
| A-9 | 403 `AUTH_FORBIDDEN`·그 밖의 4xx | 끝 단계: "가입하지 못했습니다. 소셜 로그인을 처음부터 다시 시작해 주세요." (계약에 처리 규칙이 없어 FE가 정한 보수적 안내) |
| A-13 | 400 `INVALID_INPUT` | 이메일 칸 오류 |
| A-13 | 429 | "N초·분 뒤에 다시 보낼 수 있습니다." Retry-After가 없으면 60초. 이메일 단계면 "이미 받은 코드가 있으면 입력하기" |
| A-13 | 400 `SIGNUP_TOKEN_INVALID` | 끝 단계(위와 같은 재시작 안내) |
| A-13 | 503 `SIGNUP_EMAIL_UNAVAILABLE`·`OAUTH_UNAVAILABLE`·`AUTH_STATE_UNAVAILABLE` | "지금은 이메일 확인을 할 수 없습니다. 잠시 뒤 다시 시도해 주세요." |
| A-14 | 형식(FE에서 먼저, 서버 400 `INVALID_INPUT`도) | "인증 코드는 숫자 6자리입니다." |
| A-14 | 400 `EMAIL_CODE_INVALID` | 다시 입력. **남은 시도 횟수는 BE가 주지 않으므로 말하지 않는다** |
| A-14 | 400 `EMAIL_CODE_EXPIRED` | 코드 잠금, 새 코드를 받도록 안내 |
| A-14 | 429 | 그 발급은 잠기고(맞는 코드도 429) Retry-After 뒤에 새 코드를 받도록 안내. 재전송은 그 시각까지 잠김 |
| A-14 | 400 `SIGNUP_TOKEN_INVALID` | 끝 단계 |

A-13 단계의 문구는 BE처럼 계정 존재 여부와 무관하며 그것을 추측하게 하지 않는다. 우리 시계로 `expiresIn`이 지난 코드는 요청 없이 만료로 안내한다
(서버보다 늦게 만료로 보므로 유효한 코드를 막지 않는다). `expiresIn`이 없으면 남은 시간을 지어내지 않고 "모름"으로 둔다.

## 알려진 한계

- A-13·A-14의 수치(코드 5분, 재전송 60초, 틀린 시도 5번째부터 잠금)는 BE 문서의 잠정 값이다. FE 상수는 재전송 60초와 15초 요청 제한뿐이다.
- 가입 증명(10분, 연장 없음)이 끝나면 어느 단계에서든 A-9·A-13·A-14가 `SIGNUP_TOKEN_INVALID`로 끝난다. FE는 증명 상태를 알 수 없으므로 미리 알리지 않는다.
- 새로고침하면 이메일 확인을 마쳤더라도 화면은 닉네임·약관 단계로 시작한다. 확인이 남아 있으면 A-9가 다시 이메일 단계로 보내고, 이미 끝났으면 A-9가 성공한다.
- A-9가 결과 불명으로 끝나면(끝 단계) 이 탭에서는 다시 보낼 수 없다. 소셜 로그인을 다시 시작해야 한다(계정이 만들어졌으면 그 로그인이 `SUCCESS`).
- 코드 단계의 "이메일 다시 입력"은 이메일 단계로 돌아가며 코드 입력은 막힌다. 같은 가입 시도의 60초 간격 안에는 새 A-13을 보내지 않고 기다릴 시간을 알리며, 이미 받은 코드를 입력하러 돌아갈 수 있다.
- 닉네임 확인(A-2)은 이메일 가입과 같이 제출 전에 한다. A-2가 429·장애이면 가입 요청을 보내지 않는다.

## 확인하지 않은 것

- 실제 Google·네이버, 실제 BE(dev `11ab81f`)와 맞물린 가입. 아래 자동 검사는 테스트 안의 fetch 대역으로 BE 계약을 흉내 낸 것이다.
- 실제 브라우저(쿠키가 교차 출처 `credentials: 'include'`로 가는지, `Origin` 검사, 포커스·스크린 리더 동작). 컴포넌트 시험은 DOM 없는 렌더러에 setup만 올려 실행한다.
- 운영의 메일 발송·SMTP, A-13·A-14 기본 꺼짐 상태에서의 503 `SIGNUP_EMAIL_UNAVAILABLE` 실제 응답 형식.

## 코드와 시험

| 파일 | 내용 |
| --- | --- |
| `src/auth/socialSignup.js` | API 요청, 흐름(단계·재전송 시각·오류 분류), 문구 표, 콜백→가입 화면 진입 표시 |
| `src/views/auth/SocialSignupView.vue` | 화면 |
| `tests/socialSignup.test.mjs` | 요청 형태, 흐름, 오류 분류, 소스 검사 |
| `tests/socialSignupView.test.mjs` | 콜백→가입→로그인, 오류별 화면, 재전송 없음, 중복 제출, 저장소·주소 |
