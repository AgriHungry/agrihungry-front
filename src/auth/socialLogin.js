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
/** "이 탭이 버튼으로 소셜 로그인을 시작했다"는 일회용 sessionStorage 표시. 값은 시작 시각(ms)뿐이며 계정·제공자 정보가 없다. */
export const OAUTH_STARTED_KEY = 'agrihungry-oauth-started'
/** BE의 OAuth state 수명. 이보다 오래된 표시의 시도는 SUCCESS로 돌아올 수 없다. */
export const OAUTH_STARTED_TTL_MS = 10 * 60 * 1000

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

/** A-8이 정한 값이 정확히 하나 온 경우 (parseOAuthStatus가 만든 FAILED가 아님) */
export function isNamedStatus(raw) {
  return typeof raw === 'string' && OAUTH_STATUSES.includes(raw)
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
export function startSocialLogin(provider, { apiBaseUrl, storage, navigate, now = () => Date.now() }) {
  const url = oauthStartUrl(apiBaseUrl, provider)
  try {
    storage?.setItem(OAUTH_STARTED_KEY, String(now()))
  } catch {
    // 표시 없이 진행
  }
  navigate(url)
}

/**
 * 표시를 읽고 바로 지운다. 지우지 못하면 일회용을 보장할 수 없으므로 없는 것으로 본다.
 * @returns {number | null} 시작 시각. 표시가 없거나, 시각이 아니거나, 미래이거나, 수명을 넘었으면 null
 */
export function takeOAuthStarted(storage, now = Date.now()) {
  try {
    const raw = storage?.getItem(OAUTH_STARTED_KEY)
    storage?.removeItem(OAUTH_STARTED_KEY)
    if (!/^\d+$/.test(raw ?? '')) return null
    const age = now - Number(raw)
    return age >= 0 && age <= OAUTH_STARTED_TTL_MS ? Number(raw) : null
  } catch {
    return null
  }
}

export function clearOAuthStarted(storage) {
  takeOAuthStarted(storage)
}

/**
 * bfcache에서 화면이 복원되면(제공자 화면에서 뒤로 가기) 그 시도는 끝난 것이므로 표시를 지운다.
 * @returns {() => void} 감시 해제
 */
export function clearOAuthStartedOnRestore(target, storage) {
  const onPageShow = (event) => {
    if (event.persisted) clearOAuthStarted(storage)
  }
  target.addEventListener('pageshow', onPageShow)
  return () => target.removeEventListener('pageshow', onPageShow)
}

/**
 * 앱 첫 로딩. 콜백 주소로 들어왔으면 콜백 화면(runOAuthCallback)이 세션을 시작한다.
 * 그 밖의 주소로 새로 들어왔으면 이전 시도는 콜백 없이 끝난 것이므로 표시를 지우고 기존대로 복원한다.
 * 콜백 화면이 시작하지 못하는 경우(지연 로딩 실패, 마운트 전에 다른 화면으로 이동)에는 첫 내비게이션이 끝난 뒤 여기서 복원한다.
 * 지연 로딩 실패는 콜백 주소를 다시 열 수 있으므로 표시를 남기고, 다른 화면으로 옮겼으면 지운다.
 * @param {{ session: object, storage: object | null, router?: { isReady: Function, currentRoute: { value: { name?: unknown } } } }} options
 */
export function startAppSession(initialRouteName, { session, storage, router }) {
  if (initialRouteName === OAUTH_CALLBACK_ROUTE) {
    return (
      router?.isReady().then(
        () => {
          if (router.currentRoute.value.name === OAUTH_CALLBACK_ROUTE) return null
          clearOAuthStarted(storage)
          return session.initialize()
        },
        () => session.initialize(),
      ) ?? null
    )
  }
  clearOAuthStarted(storage)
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
 * 주소를 지우지 못하면 그 이유로 요청을 보내지 않고, 첫 로딩 상태만 끝낸다.
 * @param {{ status: unknown, storage: object | null, session: object, clearAddress: () => unknown }} options
 * @returns {Promise<string>} 'SIGNED_IN', 'UNAVAILABLE'(503, 재발급만 다시 시도 가능) 또는 화면에 보일 status
 */
export async function runOAuthCallback({ status: rawStatus, storage, session, clearAddress }) {
  const status = parseOAuthStatus(rawStatus)
  const startedAt = takeOAuthStarted(storage)
  try {
    await clearAddress()
  } catch {
    session.skipInitialRestore()
    return status === 'SUCCESS' ? 'FAILED' : status
  }
  try {
    if (status === 'SUCCESS') {
      if (startedAt === null) return (await restoreSession(session)) ? 'SIGNED_IN' : 'FAILED'
      const result = await session.completeExternalLogin({ startedAt })
      if (result.ok) return 'SIGNED_IN'
      return session.isExternalLoginPending() ? 'UNAVAILABLE' : 'FAILED'
    }
    if (isNamedStatus(rawStatus)) {
      // A-8이 명시한 안내 화면: 헤더의 로그인 상태만 기존대로 복원한다. 결과를 기다리지 않는다.
      Promise.resolve(session.initialize()).catch(() => {})
      return status
    }
    // status가 없거나 모르는 값(새로고침·뒤로 가기로 query가 지워진 주소 등): 로그인 상태면 실패로 안내하지 않는다.
    await session.initialize()
    return session.getState().status === 'authenticated' ? 'SIGNED_IN' : status
  } catch {
    return isNamedStatus(rawStatus) && status !== 'SUCCESS' ? status : 'FAILED'
  }
}
