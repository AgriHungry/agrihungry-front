/**
 * 인증 화면 위 줄 "← 뒤로"의 목적지 (SCRUM-101). 가드 규칙(routeGuard.js)은 바꾸지 않고, 이동할 곳만 정한다.
 * 직전 화면은 라우터 이력의 state.back(이 앱 안에서 바로 앞에 있던 주소)으로 읽는다. 새 탭·새로고침으로 바로 들어오면 없다.
 */

/** 인증 화면끼리 "뒤로"가 서로를 가리켜 맴돌지 않게, 로그인 화면은 이 화면들로 돌아가지 않는다. */
const AUTH_ROUTE_NAMES = new Set(['login', 'signup', 'password-reset', 'social-signup', 'oauth-callback'])

function previousRoute(router) {
  const back = router.options.history.state?.back
  return typeof back === 'string' ? router.resolve(back) : null
}

/**
 * 로그인 화면의 "← 뒤로": 직전 화면으로, 갈 수 없으면 홈.
 * 로그인이 필요한 화면은 가드가 다시 로그인으로 보내므로 돌아가지 않는다. redirect 주소는 목적지로 쓰지 않는다.
 */
export function leaveLogin(router) {
  const previous = previousRoute(router)
  if (previous && !previous.meta.requiresAuth && !AUTH_ROUTE_NAMES.has(previous.name)) return router.back()
  return router.replace('/')
}

/**
 * 가입·비밀번호 찾기·소셜 가입의 "← 뒤로": 로그인 화면.
 * 직전이 로그인이면 그 항목으로 돌아가고(redirect 유지), 아니면 지금 항목을 로그인으로 바꾼다(이력이 쌓이지 않는다).
 */
export function backToLogin(router, location = '/login') {
  if (previousRoute(router)?.name === 'login') return router.back()
  return router.replace(location)
}
