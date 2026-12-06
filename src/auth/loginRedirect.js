import { safeRedirectTarget } from './routeGuard.js'

/**
 * 소셜 로그인은 전체 페이지가 제공자를 다녀오므로 '원래 가려던 곳'을 sessionStorage에 잠깐 둔다 (SCRUM-90).
 * 값은 검증된 앱 내부 경로와 저장 시각뿐이다(계정·제공자 정보 없음). 읽으면 바로 지우고, 수명이 지나면 버린다.
 */
export const LOGIN_REDIRECT_KEY = 'agrihungry-login-redirect'
export const LOGIN_REDIRECT_TTL_MS = 10 * 60 * 1000

/** 저장한다. target이 없거나 안전하지 않으면 이전 값을 지우기만 한다. */
export function saveLoginRedirect(storage, target, now = Date.now()) {
  try {
    const safe = safeRedirectTarget(target)
    if (!safe) storage?.removeItem(LOGIN_REDIRECT_KEY)
    else storage?.setItem(LOGIN_REDIRECT_KEY, JSON.stringify({ target: safe, at: now }))
  } catch {
    // 저장할 수 없으면 기본 목적지로 간다
  }
}

/** 읽고 지운다. 없거나 깨졌거나 수명을 넘었거나 안전하지 않으면 null. */
export function takeLoginRedirect(storage, now = Date.now()) {
  try {
    const raw = storage?.getItem(LOGIN_REDIRECT_KEY)
    storage?.removeItem(LOGIN_REDIRECT_KEY)
    if (!raw) return null
    const value = JSON.parse(raw)
    const age = now - value?.at
    if (!(age >= 0 && age <= LOGIN_REDIRECT_TTL_MS)) return null
    return safeRedirectTarget(value.target)
  } catch {
    return null
  }
}
