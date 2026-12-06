import { readonly, shallowRef } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { env } from '@/config/env'
import { createAuthFetch } from './authFetch'
import { clearLoginRedirectWhenSessionEnds } from './loginRedirect'
import { createAuthSession } from './session'
import { browserSessionStorage } from './socialLogin'

/**
 * 앱 전역 인증 세션 (브라우저 탭마다 하나).
 *
 * authClient는 인증 래퍼를 거치지 않는다. A-1~A-6과 공개 가입 API만 이 클라이언트로 호출하므로
 * 로그인·재발급·로그아웃 실패가 다시 재발급으로 들어가지 않는다.
 */
export const authClient = createHttpClient({ baseUrl: env.apiBaseUrl })

export const authSession = createAuthSession({ authClient })

/** createHttpClient({ fetch })에 넣는 인증 fetch. apiClient가 사용한다. */
export const authFetch = createAuthFetch({ session: authSession })

const stateRef = shallowRef(authSession.getState())
authSession.subscribe((next) => {
  stateRef.value = next
})
// 로그인 상태가 끝나면(로그아웃·만료·다른 탭의 종료) 소셜 로그인용으로 저장해 둔 복귀 주소는 맞지 않게 된다 (SCRUM-90).
clearLoginRedirectWhenSessionEnds(authSession, browserSessionStorage())

/** 화면용 세션 상태 (토큰 원문 없음) */
export function useAuthState() {
  return readonly(stateRef)
}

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
