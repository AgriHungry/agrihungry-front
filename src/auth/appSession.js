import { createHttpClient } from '@/api/httpClient'
import { env } from '@/config/env'
import { createAuthInterceptors } from './authInterceptors'
import { clearLoginRedirectWhenSessionEnds } from './loginRedirect'
import { createAuthSession } from './session'
import { browserSessionStorage } from './socialLogin'

/**
 * 앱 전역 인증 세션 (브라우저 탭마다 하나).
 *
 * 화면이 보는 로그인 상태는 이 모듈이 아니라 Pinia 저장소(src/stores/auth.js의 useAuthStore)가 이 세션을 비춰 준다 (SCRUM-90. 예전의 화면용 상태 함수는 없어졌다).
 *
 * authClient에는 인증 interceptor를 달지 않는다. A-1~A-6과 공개 가입 API만 이 클라이언트로 호출하므로
 * 로그인·재발급·로그아웃 실패가 다시 재발급으로 들어가지 않는다.
 */
export const authClient = createHttpClient({ baseUrl: env.apiBaseUrl })

export const authSession = createAuthSession({ authClient })

/** createHttpClient({ interceptors })에 넣는 인증 interceptor. apiClient가 사용한다. */
export const authInterceptors = createAuthInterceptors({ session: authSession })

// 로그인 상태가 끝나면(로그아웃·만료·다른 탭의 종료) 소셜 로그인용으로 저장해 둔 복귀 주소는 맞지 않게 된다 (SCRUM-90).
clearLoginRedirectWhenSessionEnds(authSession, browserSessionStorage())

/** A-1 */
export function checkEmailAvailability(email, signal) {
  return authClient.get('/members/email-availability', { query: { email }, signal })
}
/** A-2 */
export function checkNicknameAvailability(nickname, signal) {
  return authClient.get('/members/nickname-availability', { query: { nickname }, signal })
}
/** A-3 */
export function signup({ email, password, nickname, agreements }) {
  return authClient.post('/members', { email, password, nickname, agreements })
}

/** 가입 완료 → 로그인 화면 안내. URL·저장소에 개인정보를 남기지 않도록 메모리에만 둔다. */
let pendingFlash = null
export function setAuthFlash(message) {
  pendingFlash = message
}
export function takeAuthFlash() {
  const message = pendingFlash
  pendingFlash = null
  return message
}
