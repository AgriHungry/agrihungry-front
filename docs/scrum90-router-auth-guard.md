# SCRUM-90 (1/2) 라우터 인증 가드

로그인이 필요한 라우트(`meta.requiresAuth: true`)는 비로그인으로 들어가면 `/login?redirect=원래주소`로 가고, 로그인하면 원래 주소(쿼리·해시 포함)로 돌아옵니다.
Pinia·Axios는 이 작업에 없습니다(2/2에서 Pinia). 세션 모듈(`src/auth/session.js`)은 읽기만 합니다.

- 판단: `src/auth/routeGuard.js`(`decideRouteAccess` 순수 함수, `safeRedirectTarget`, `installAuthGuard`). 라우터 연결은 `src/router/index.js` 한 줄.
- 보호한 라우트: 글쓰기, 글 수정, 프로필, 비밀번호 변경, 회원 탈퇴, 알림. 로그인·가입은 `meta.guestOnly`(로그인 상태면 redirect 또는 홈).
- 첫 진입이 보호된 주소면 세션 복원(`main.js`가 시작)이 끝날 때까지 기다린다(최대 20초, 넘으면 막지 않고 화면의 확인 중 표시에 맡김). 복원을 확정하지 못한 경우(503)는 로그인으로 보내지 않고 화면의 `LoginUnconfirmedState`가 보인다.
- 세션 종료: 직접 로그아웃·탈퇴·이 탭 정보 지우기는 그 화면에 머문다. 다른 탭 종료·만료·재발급 실패는 로그인으로(원래 주소 포함). 글쓰기·글 수정에 입력이 있으면 이동하지 않고 화면 안 안내를 유지한다(`src/router/unsavedInput.js`).
- 소셜 로그인: 시작 전 원래 주소를 sessionStorage(`agrihungry-login-redirect`, 10분·일회용)에 두고 콜백 성공 이동에서 꺼낸다.
- `redirect`는 `/`로 시작하는 앱 내부 경로만. `//`·역슬래시·스킴·제어문자·공백·`/login`·`/signup`·콜백 주소(점 구간·대소문자·퍼센트 인코딩 포함)는 무시한다.
