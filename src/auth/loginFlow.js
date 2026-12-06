import { clearLoginRedirect, takeLoginRedirect } from './loginRedirect.js'
import { redirectFromQuery } from './routeGuard.js'

/**
 * 로그인 성공 뒤 이동과 묵은 복귀 주소 정리 (SCRUM-90). 화면(LoginView·OAuthCallbackView)이 그대로 부르고, 테스트가 같은 함수를 실행한다.
 */

/**
 * 이메일 로그인 성공 뒤. 소셜 로그인용으로 저장해 둔 복귀 주소는 이 로그인으로 대체됐으므로 지운다.
 * redirect가 있으면 로그인 화면 자리를 그곳으로 바꾸고(뒤로 가기가 로그인 폼으로 돌아오지 않음), 없으면 기존대로 홈으로 간다.
 */
export function goAfterEmailLogin(router, query, storage) {
  clearLoginRedirect(storage)
  const target = redirectFromQuery(query)
  return target ? router.replace(target) : router.push('/')
}

/**
 * 소셜 로그인 성공 뒤(콜백 화면). 시작할 때 저장한 복귀 주소를 한 번 꺼내 쓴다(검증·10분 수명). 없으면 홈. 콜백 주소는 이력에서 바뀐다.
 */
export function goAfterSocialLogin(router, storage) {
  return router.replace(takeLoginRedirect(storage) ?? '/')
}
