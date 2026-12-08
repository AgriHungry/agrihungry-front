# SCRUM-28 소셜 가입·소셜 탈퇴 화면의 로컬 실제 BE 확인 (2026-12-08)

개발 mock이 아니라 **로컬에서 띄운 실제 BE**에 개발 프록시로 붙여 눌러 본 결과의 FE 요약이다. 제공자·메일은 로컬 가짜이며 실제 Google·네이버, 운영 서버, HTTPS는 확인하지 않았다. FE 제품 코드는 바꾸지 않았다(`origin/dev` `f9d6947`).

단계별 요청·응답, 화면 문구, 쿠키 속성, 재현 절차의 원문은 BE 저장소 `docs/verification/SCRUM-28-oauth-local-rehearsal.md`(브랜치 `test/SCRUM-28-oauth-local-demo`, 아직 push 전)에 있다.

## 실행

BE worktree:

```powershell
.\mvnw.cmd -B spring-boot:test-run "-Dspring-boot.run.main-class=com.agrihungry.auth.acceptance.OAuthDemoServer"
```

FE worktree(`http://localhost:5173`으로 연다. `127.0.0.1:5173`은 BE의 Origin 검사에서 403):

```powershell
$env:VITE_USE_MOCK='false'; $env:VITE_OAUTH_PROVIDERS='google'; $env:VITE_SOCIAL_WITHDRAWAL='true'
$env:AGRIHUNGRY_DEV_API_PROXY_TARGET='http://127.0.0.1:18080'
npm.cmd run dev -- --port 5173 --strictPort
```

네이버까지 보려면 `VITE_OAUTH_PROVIDERS='google,naver'`. 확인은 Chrome 158 headless, 390×844 모바일 에뮬레이션.

## 결과 요약

| 화면 | 확인함 |
| --- | --- |
| 콜백·소셜 가입 | `NEED_PROFILE` → A-9 → 재로그인 / `NEED_EMAIL_VERIFICATION` → A-13·A-14 → A-9(틀린 코드·만료·재전송 간격 포함) / `EMAIL_CONFLICT`·A-9 409 안내 / 제공자 취소 `FAILED` / 네이버 가입 |
| 소셜 탈퇴 | `SUCCESS`·`NEED_EMAIL_CODE` 모두 M-6 204와 완료 안내 / `FAILED`(다른 계정·취소) / M-18 `REAUTH_UNAVAILABLE` / 틀린 코드·잠금·만료·재전송 429 / 새로고침 / 다른 탭 재로그인의 `REAUTH_TOKEN_INVALID`·`REAUTH_REQUIRED`·로그아웃 안내 / 네이버 |
| 비밀번호 탈퇴 | 그대로 동작 |
| 탈퇴 뒤 다른 탭 | 같은 브라우저 탭: 즉시 로그아웃, 60초 동안 새 요청 0. 다른 세션: 스트림이 약 4.6초 뒤 닫히고 재연결 1번(401) 뒤 로그인 화면, A-5 없음 |
| 계약 | 복귀 경로 일치 / `socialProviders`는 대문자(FE 처리와 맞음) / `REAUTH_UNAVAILABLE`은 503(code 분기라 영향 없음) / 프록시에서 쿠키·Origin 검사 통과 |

## FE에서 볼 점

기능을 막는 결함은 확인 범위에서 없었다.

- 마지막 확인·코드 입력 단계에서 새로고침하면 "본인 확인을 완료하지 못했습니다" 문구가 나온다. 원인 목록에 새로고침이 없다(처음부터 다시 하는 동작은 README대로).
- `REAUTH_UNAVAILABLE` 안내에는 고객 지원 문의 경로가 없다(BE SCRUM-27 §4는 문의 안내를 적었고 지원 절차는 미정).
- 다른 탭이 로그아웃 후 다시 로그인해도 마지막 확인 탭은 "로그인 상태가 아닙니다"에 머문다.
- 짧은 시간에 전체 페이지 이동이 반복되면 N-5가 429(`Retry-After: 5`)가 된다. BE의 끊긴 연결 정리 시점 때문으로 보이며 화면은 계속 동작했다.

## 확인하지 않은 것

실제 제공자·SMTP, HTTPS와 `Secure` 쿠키, FE·API가 다른 origin인 배포 구성, 가입 문서(`VITE_SIGNUP_*`)를 연결한 소셜 가입, 503·네트워크 장애 안내, 뒤로 가기(bfcache), 실제 모바일 기기. 이번에는 문서만 바꿔 `npm test`를 실행하지 않았다.

README와 `docs/scrum28-*.md`의 "실제 BE와 확인하지 않았다"는 문장은 이 작업에서 고치지 않았다.
