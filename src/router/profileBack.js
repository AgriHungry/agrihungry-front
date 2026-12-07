/**
 * 프로필 화면 위 줄 "← 뒤로"의 목적지 (SCRUM-103). 가드 규칙(routeGuard.js)은 바꾸지 않고, 이동할 곳만 정한다.
 * 직전 화면은 authBack.js와 같이 라우터 이력의 state.back(이 앱 안에서 바로 앞에 있던 주소)만 본다.
 * 주소 query(redirect 등)와 외부 주소는 목적지로 쓰지 않는다.
 */
function previousRoute(router) {
  const back = router.options.history.state?.back
  return typeof back === 'string' ? router.resolve(back) : null
}

/**
 * 비밀번호 변경·회원 탈퇴: 내 프로필.
 * 직전이 내 프로필이면 그 이력으로 돌아가고(보던 탭 유지), 아니면 지금 이력을 내 프로필로 바꾼다(이력이 쌓이지 않는다).
 */
export function backToMyProfile(router) {
  if (previousRoute(router)?.name === 'profile') return router.back()
  return router.replace({ name: 'profile' })
}

/**
 * 회원 프로필: 앱 안의 직전 화면, 갈 수 없으면 게시판.
 * 가드가 다시 돌려보내는 화면(로그인한 상태의 로그인·가입, 로그아웃 상태의 보호 화면)과 소셜 로그인 콜백으로는 돌아가지 않는다.
 */
export function leaveMemberProfile(router, { signedIn }) {
  const previous = previousRoute(router)
  const bounces =
    !previous ||
    previous.name === 'oauth-callback' ||
    (signedIn ? previous.meta.guestOnly : previous.meta.requiresAuth)
  return bounces ? router.replace({ name: 'board' }) : router.back()
}
