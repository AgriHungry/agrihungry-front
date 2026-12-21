import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { LOGIN_REDIRECT_KEY, LOGIN_REDIRECT_TTL_MS, saveLoginRedirect, takeLoginRedirect } from '../src/auth/loginRedirect.js'
import {
  decideRouteAccess,
  loginLocation,
  redirectFromQuery,
  safeRedirectTarget,
  shouldLeaveOnSessionEnd,
  waitForSessionSettled,
} from '../src/auth/routeGuard.js'
import { createMemoryStorage } from './helpers/authHarness.mjs'

/**
 * SCRUM-90 라우터 인증 가드의 순수 부분: 판단 표, redirect 검증(악성 값), 세션 종료 시 이동 판단, 소셜 로그인용 저장.
 * 실제 vue-router·세션과 함께 도는 흐름은 routeGuardRouter.test.mjs.
 */
const protectedTo = { fullPath: '/profile?tab=posts#top', query: {}, meta: { requiresAuth: true } }
const publicTo = { fullPath: '/board', query: {}, meta: {} }
const guestTo = (query = {}) => ({ fullPath: '/login', query, meta: { guestOnly: true } })
const authed = { status: 'authenticated', notice: null }
const anon = { status: 'anonymous', notice: null }

describe('decideRouteAccess: 상태별 판단 표', () => {
  it('보호된 라우트', () => {
    assert.deepEqual(decideRouteAccess(protectedTo, { status: 'initializing', notice: null }), { action: 'wait' })
    assert.deepEqual(decideRouteAccess(protectedTo, authed), { action: 'allow' })
    assert.deepEqual(decideRouteAccess(protectedTo, anon), {
      action: 'redirect',
      to: { path: '/login', query: { redirect: '/profile?tab=posts#top' } },
      replace: true,
    })
  })

  it('복원을 확정하지 못한 경우(503, 토큰 없는 탭)는 로그인으로 단정하지 않고 통과시켜 화면의 안내가 보이게 한다', () => {
    const unconfirmed = { status: 'anonymous', notice: { kind: 'refresh-unavailable', cause: 'unavailable', retry: 'refresh', session: 'unconfirmed' } }
    assert.deepEqual(decideRouteAccess(protectedTo, unconfirmed), { action: 'allow' })
  })

  it('토큰을 가진 탭의 일시 장애(held)는 authenticated이므로 통과, 안내가 있는 anonymous는 로그인으로', () => {
    assert.deepEqual(decideRouteAccess(protectedTo, { status: 'authenticated', notice: { kind: 'refresh-unavailable', session: 'held' } }), { action: 'allow' })
    for (const kind of ['startup-unknown', 'reauth-required', 'ended-elsewhere', 'replaced-elsewhere', 'logged-out', 'withdrawn']) {
      assert.equal(decideRouteAccess(protectedTo, { status: 'anonymous', notice: { kind } }).action, 'redirect', kind)
    }
  })

  it('보호되지 않은 라우트는 어떤 상태에서도 통과(대기도 없음)', () => {
    for (const state of [{ status: 'initializing' }, authed, anon, undefined]) assert.deepEqual(decideRouteAccess(publicTo, state), { action: 'allow' })
  })

  it('로그인·가입(guestOnly): 로그인 상태면 redirect(유효할 때) 또는 홈, 그 밖에는 통과', () => {
    assert.deepEqual(decideRouteAccess(guestTo(), authed), { action: 'redirect', to: '/', replace: true })
    assert.deepEqual(decideRouteAccess(guestTo({ redirect: '/profile?x=1#h' }), authed), { action: 'redirect', to: '/profile?x=1#h', replace: true })
    assert.deepEqual(decideRouteAccess(guestTo({ redirect: '//evil.example' }), authed), { action: 'redirect', to: '/', replace: true })
    assert.deepEqual(decideRouteAccess(guestTo({ redirect: ['/a', '/b'] }), authed), { action: 'redirect', to: '/', replace: true })
    assert.deepEqual(decideRouteAccess(guestTo(), anon), { action: 'allow' })
    assert.deepEqual(decideRouteAccess(guestTo(), { status: 'initializing', notice: null }), { action: 'allow' })
  })

  it('세션 안내가 있는 로그인 상태에서는 로그인 화면을 막지 않는다 (안내 흐름 보존)', () => {
    for (const kind of ['logout-failed', 'password-outcome-unknown', 'refresh-unavailable']) {
      assert.deepEqual(decideRouteAccess(guestTo(), { status: 'authenticated', notice: { kind } }), { action: 'allow' }, kind)
    }
  })

  it('원래 주소가 안전하지 않으면 redirect 없이 로그인으로 보낸다', () => {
    assert.deepEqual(loginLocation('//evil.example/x'), { path: '/login' })
    // SCRUM-166: 품목을 미리 고른 글쓰기 주소는 로그인 뒤 query까지 그대로 돌아온다
    assert.deepEqual(loginLocation('/board/new?itemId=3'), { path: '/login', query: { redirect: '/board/new?itemId=3' } })
    assert.deepEqual(decideRouteAccess({ fullPath: '/auth/oauth/callback', meta: { requiresAuth: true } }, anon).to, { path: '/login' })
  })
})

describe('decideRouteAccess: replace 옵션(앱 안 링크로 막힌 경우는 이력을 덮어쓰지 않는다)', () => {
  it('replace:false면 이동 판단에 replace:false가 실린다(기본은 true)', () => {
    assert.equal(decideRouteAccess(protectedTo, anon, { replace: false }).replace, false)
    assert.equal(decideRouteAccess(guestTo(), authed, { replace: false }).replace, false)
    assert.equal(decideRouteAccess(protectedTo, anon).replace, true)
  })
})

describe('safeRedirectTarget: 열린 리다이렉트 금지', () => {
  it('같은 출처의 앱 내부 경로는 경로·쿼리·해시까지 그대로 허용', () => {
    for (const ok of ['/', '/profile', '/profile?tab=posts&page=2#top', '/board/posts/12?sort=latest', '/board/new', '/members/7', '/a%20b', '/한글?q=값', '/loginx', '/login-help', '/signups', '/x/login', '/?next=/login']) {
      assert.equal(safeRedirectTarget(ok), ok, ok)
    }
  })

  it('악성·부적합 값은 모두 거부', () => {
    const bad = [
      undefined, null, '', 0, {}, ['/profile'], ['/a', '/b'],
      'profile', 'https://evil.example', 'http://evil.example/x', 'javascript:alert(1)', 'data:text/html,x', 'mailto:a@b.c',
      '//evil.example', '///evil.example', '/\\evil.example', '/\\/evil.example', '\\\\evil.example', '/a\\b',
      ' /profile', '/profile ', '/pro file', '\t/profile', '/\tprofile', '/\n/evil.example', '/\r\nSet-Cookie: x', '/a\u0000b', '/a\u001fb', '/a\u007fb', '/a\u0085b', '/a b',
      '/login', '/login/', '/LOGIN', '/Login/', '/login?x=1', '/login#h', '/signup', '/signup/', '/SIGNUP?redirect=/profile',
      '/auth/oauth/callback', '/auth/oauth/callback/', '/auth/oauth/callback?status=SUCCESS', '/AUTH/oauth/CALLBACK',
      '/a/../login', '/a/./../login', '/./login', '/../login', '/x/../../signup', '/a/../auth/oauth/callback',
      '/%6Cogin', '/%6cogin/', '/%2e%2e/login', '/%2E%2E/signup', '/%2Flogin', '/%5Clogin', '/%2F%2Fevil.example', '/%5C%5Cevil.example', '/%252e%252e/login', '/%25252e%25252e/signup', '/%E0%A4%A', '/%',
      '/' + 'a'.repeat(2100),
    ]
    for (const value of bad) assert.equal(safeRedirectTarget(value), null, JSON.stringify(value))
  })

  it('redirectFromQuery: 문자열 하나일 때만(vue-router는 중복 키를 배열로 준다)', () => {
    assert.equal(redirectFromQuery({ redirect: '/profile' }), '/profile')
    assert.equal(redirectFromQuery({ redirect: ['/profile', '/board'] }), null)
    assert.equal(redirectFromQuery({}), null)
    assert.equal(redirectFromQuery(undefined), null)
  })
})

describe('shouldLeaveOnSessionEnd: 보호된 화면에 있던 중 세션이 끝난 경우', () => {
  const route = { meta: { requiresAuth: true }, fullPath: '/profile' }
  const ended = (notice) => ({ status: 'anonymous', notice })
  it('다른 탭의 종료·만료·재발급 실패는 로그인으로', () => {
    for (const notice of [{ kind: 'ended-elsewhere', cause: 'logged-out' }, { kind: 'replaced-elsewhere' }, { kind: 'reauth-required', cause: 'unauthorized' }, { kind: 'reauth-required', cause: 'reused' }, null]) {
      assert.equal(shouldLeaveOnSessionEnd(authed, ended(notice), route), true, JSON.stringify(notice))
    }
  })
  it('SCRUM-91: 보호된 화면에서 직접 로그아웃하면 로그인으로(다른 탭과 같게)', () => {
    assert.equal(shouldLeaveOnSessionEnd(authed, ended({ kind: 'logged-out' }), route), true)
    // 로그인이 필요 없는 화면에서는 머문다
    assert.equal(shouldLeaveOnSessionEnd(authed, ended({ kind: 'logged-out' }), { meta: {}, fullPath: '/prices' }), false)
  })
  it('탈퇴·이 탭 정보 지우기는 머문다', () => {
    for (const kind of ['withdrawn', 'local-cleared']) assert.equal(shouldLeaveOnSessionEnd(authed, ended({ kind }), route), false, kind)
  })
  it('이 탭의 비밀번호 변경 뒤 재로그인은 비밀번호 화면이 보낸다(가드는 옮기지 않는다)', () => {
    assert.equal(shouldLeaveOnSessionEnd(authed, ended({ kind: 'reauth-required', cause: 'password-changed' }), route), false)
  })
  it('보호되지 않은 화면, 로그인 상태가 아니던 탭, 로그인 상태 유지는 해당 없음', () => {
    assert.equal(shouldLeaveOnSessionEnd(authed, ended({ kind: 'ended-elsewhere' }), { meta: {} }), false)
    assert.equal(shouldLeaveOnSessionEnd(anon, ended({ kind: 'ended-elsewhere' }), route), false)
    assert.equal(shouldLeaveOnSessionEnd(authed, authed, route), false)
    assert.equal(shouldLeaveOnSessionEnd({ status: 'initializing' }, anon, route), false)
  })
})

describe('waitForSessionSettled', () => {
  function fakeSession(status) {
    let state = { status, notice: null }
    const listeners = new Set()
    return {
      getState: () => state,
      subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      set(next) {
        state = next
        for (const fn of [...listeners]) fn(state)
      },
      listeners,
    }
  }
  it('이미 정해졌으면 바로, initializing이면 정해질 때까지 기다리고 구독을 정리한다', async () => {
    assert.deepEqual(await waitForSessionSettled(fakeSession('anonymous')), { status: 'anonymous', notice: null })
    const session = fakeSession('initializing')
    const waiting = waitForSessionSettled(session, { timeoutMs: 5000 })
    let resolved = false
    waiting.then(() => (resolved = true))
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(resolved, false)
    session.set({ status: 'authenticated', notice: null })
    assert.equal((await waiting).status, 'authenticated')
    assert.equal(session.listeners.size, 0)
  })
  it('무한 대기 없음: 시간 제한이 지나면 그때의 상태(initializing)로 끝나고 구독을 정리한다', async () => {
    const session = fakeSession('initializing')
    assert.equal((await waitForSessionSettled(session, { timeoutMs: 30 })).status, 'initializing')
    assert.equal(session.listeners.size, 0)
  })
})

describe('loginRedirect: 소셜 로그인을 다녀오는 동안의 저장', () => {
  it('저장 → 한 번 읽고 지움', () => {
    const storage = createMemoryStorage()
    saveLoginRedirect(storage, '/profile?tab=posts#top', 1000)
    assert.equal(takeLoginRedirect(storage, 2000), '/profile?tab=posts#top')
    assert.equal(takeLoginRedirect(storage, 2000), null)
  })
  it('수명(10분)이 지났거나 미래 시각이면 버린다', () => {
    const storage = createMemoryStorage()
    saveLoginRedirect(storage, '/profile', 1000)
    assert.equal(takeLoginRedirect(storage, 1000 + LOGIN_REDIRECT_TTL_MS + 1), null)
    saveLoginRedirect(storage, '/profile', 5000)
    assert.equal(takeLoginRedirect(storage, 4000), null)
    saveLoginRedirect(storage, '/profile', 1000)
    assert.equal(takeLoginRedirect(storage, 1000 + LOGIN_REDIRECT_TTL_MS), '/profile')
  })
  it('안전하지 않은 값은 저장하지 않고 이전 값을 지운다; 저장소의 값이 위조돼도 읽을 때 다시 검증', () => {
    const storage = createMemoryStorage()
    saveLoginRedirect(storage, '/profile', 1000)
    saveLoginRedirect(storage, '//evil.example', 1000)
    assert.equal(storage.data.has(LOGIN_REDIRECT_KEY), false)
    for (const forged of ['//evil.example', 'https://evil.example', '/login', '{', 'null', '"x"', '{"target":"/profile"}']) {
      storage.setItem(LOGIN_REDIRECT_KEY, forged.startsWith('{') && forged.includes('target') ? forged : JSON.stringify({ target: forged, at: 1000 }))
      assert.equal(takeLoginRedirect(storage, 1500), null, forged)
    }
    storage.setItem(LOGIN_REDIRECT_KEY, '{')
    assert.equal(takeLoginRedirect(storage, 1500), null)
  })
  it('저장소를 쓸 수 없거나 없어도 던지지 않는다', () => {
    const storage = createMemoryStorage()
    storage.failRead = true
    storage.failWrite = true
    assert.doesNotThrow(() => saveLoginRedirect(storage, '/profile'))
    assert.equal(takeLoginRedirect(storage), null)
    assert.doesNotThrow(() => saveLoginRedirect(null, '/profile'))
    assert.equal(takeLoginRedirect(null), null)
  })
})
