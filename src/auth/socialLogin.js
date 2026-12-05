import { buildUrl } from '../api/httpClient.js'

/**
 * 소셜 로그인 시작(A-7)과 콜백 도착(A-8 → FE) 처리 (SCRUM-28, docs/scrum28-oauth-callback.md).
 * Vite·DOM에 의존하지 않는다. 화면은 이 함수에 세션·저장소·이동 함수를 넘긴다.
 */

const PROVIDERS = Object.freeze([
  Object.freeze({ id: 'google', label: 'Google로 계속하기' }),
  Object.freeze({ id: 'naver', label: '네이버로 계속하기' }),
])

/** A-8이 붙이는 status 값 */
export const OAUTH_STATUSES = Object.freeze(['SUCCESS', 'NEED_PROFILE', 'NEED_EMAIL_VERIFICATION', 'EMAIL_CONFLICT', 'FAILED'])
export const OAUTH_CALLBACK_ROUTE = 'oauth-callback'
/** "이 탭이 버튼으로 소셜 로그인을 시작했다"는 일회용 sessionStorage 표시. 값은 비밀이 아니며 계정·제공자 정보가 없다. */
export const OAUTH_STARTED_KEY = 'agrihungry-oauth-started'

/** VITE_OAUTH_PROVIDERS("google,naver") → 보일 버튼 목록. google·naver 밖의 값은 무시하고, 비우면 아무것도 없다. */
export function parseOAuthProviders(value) {
  const wanted = new Set(
    String(value ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase()),
  )
  return Object.freeze(PROVIDERS.filter((provider) => wanted.has(provider.id)))
}

/** A-7 주소. 다른 API 요청과 같은 기본 경로(VITE_API_BASE_URL)를 쓴다. */
export function oauthStartUrl(apiBaseUrl, provider) {
  if (!PROVIDERS.some((p) => p.id === provider)) throw new Error('unsupported oauth provider')
  return buildUrl(apiBaseUrl, `/auth/oauth2/${provider}`)
}

/** status query 값. 정확히 하나의 알려진 값이 아니면(없음·모름·중복) FAILED */
export function parseOAuthStatus(raw) {
  return typeof raw === 'string' && OAUTH_STATUSES.includes(raw) ? raw : 'FAILED'
}

export function browserSessionStorage() {
  try {
    // 접근 자체가 SecurityError를 던질 수 있다.
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null
  } catch {
    return null
  }
}

/** 표시를 남기고 A-7로 이동한다. 표시를 남길 수 없어도 이동한다 (콜백은 기존 재발급만 쓴다). */
export function startSocialLogin(provider, { apiBaseUrl, storage, navigate }) {
  const url = oauthStartUrl(apiBaseUrl, provider)
  try {
    storage?.setItem(OAUTH_STARTED_KEY, '1')
  } catch {
    // 표시 없이 진행
  }
  navigate(url)
}

/** 표시를 읽고 바로 지운다. 지우지 못하면 일회용을 보장할 수 없으므로 없는 것으로 본다. */
export function takeOAuthStarted(storage) {
  try {
    const started = storage?.getItem(OAUTH_STARTED_KEY) === '1'
    storage?.removeItem(OAUTH_STARTED_KEY)
    return started
  } catch {
    return false
  }
}

/**
 * 앱 첫 로딩. 콜백 주소로 들어왔으면 콜백 화면(runOAuthCallback)이 세션을 시작한다.
 * 그 밖의 주소로 새로 들어왔으면 이전 시도는 콜백 없이 끝난 것이므로 표시를 지우고 기존대로 복원한다.
 */
export function startAppSession(initialRouteName, { session, storage }) {
  if (initialRouteName === OAUTH_CALLBACK_ROUTE) return null
  takeOAuthStarted(storage)
  return session.initialize()
}

/** 표시 없는 도착(직접 접근·위조 링크 포함): 기존 A-5 복원만 쓴다. 표식·로그인 순번을 바꾸는 호출은 하지 않는다. */
async function restoreSession(session) {
  const { status } = session.getState()
  if (status === 'initializing') await session.initialize()
  else if (status !== 'authenticated') await session.refresh()
  return session.getState().status === 'authenticated'
}

/**
 * 콜백 화면에 들어온 뒤의 처리. status 밖의 query는 받지 않는다.
 * 표시는 먼저 지우고, 주소의 query를 지운 다음에 요청을 보낸다 (요청의 Referer에 query가 실리지 않게).
 * @param {{ status: unknown, storage: object | null, session: object, clearAddress: () => unknown }} options
 * @returns {Promise<string>} 'SIGNED_IN' 또는 화면에 보일 status
 */
export async function runOAuthCallback({ status: rawStatus, storage, session, clearAddress }) {
  const status = parseOAuthStatus(rawStatus)
  const startedHere = takeOAuthStarted(storage)
  await clearAddress()
  if (status !== 'SUCCESS') {
    // 안내 화면: 헤더의 로그인 상태만 기존대로 복원한다. 결과를 기다리지 않는다.
    Promise.resolve(session.initialize()).catch(() => {})
    return status
  }
  try {
    const signedIn = startedHere ? (await session.completeExternalLogin()).ok : await restoreSession(session)
    return signedIn ? 'SIGNED_IN' : 'FAILED'
  } catch {
    return 'FAILED'
  }
}
