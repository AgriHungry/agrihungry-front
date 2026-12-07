import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { classifyRefreshFailure, createAuthSession, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import {
  createChannelHub,
  createLockManager,
  createMemoryStorage,
  flushChannelDeliveries,
  settleAuthHarness,
} from './helpers/authHarness.mjs'

/**
 * SCRUM-19 · SCRUM-59 검토 후속: code가 없는 401의 FE 동작.
 *
 * 근거: API 명세 v2 §1
 * - 일반 요청은 401 AUTH_TOKEN_EXPIRED에서만 재발급한다.
 * - A-5의 AUTH_UNAUTHORIZED 또는 AUTH_REFRESH_REUSED는 세션 종료로 처리한다.
 * - 타임아웃·연결 끊김으로 회전 성공 여부가 불명확하면 같은 쿠키로 자동 재시도하지 않고 재로그인을 안내한다.
 * 명세는 "모든 HTTP 401이면 회전이 일어나지 않았다"고 보장하지 않는다. code 없는 401은 게이트웨이·프록시가 만들었을 수 있고
 * 그 뒤에서 A-5가 회전을 끝냈는지 알 수 없다. 그래서 A-5의 code 없는 401은 회전 불명확(uncertain)으로 처리한다:
 * 차단 표식을 남기고, 재로그인 전까지 어느 탭도 같은 쿠키로 A-5를 다시 보내지 않는다.
 *
 * 보호 요청(일반 API)의 code 없는 401은 재발급·재전송하지 않는다는 기존 동작만 고정한다. 그 뒤 세션 유지/종료는
 * 명세에 규칙이 없어 바꾸지 않았다(W09 SCRUM-23 통합 검증에서 결정).
 * 실제 백엔드·게이트웨이 검증이 아니다 (stub fetch).
 */

const TOKEN_BODY = { accessToken: 'at-1', tokenType: 'Bearer', expiresIn: 1800 }

afterEach(settleAuthHarness)

function createStubBackend({ protectedResponse, refreshResponse }) {
  const calls = { login: 0, refresh: 0, logout: 0, protected: 0 }
  const backend = { calls, refreshResponse }
  backend.fetch = async (url) => {
    const path = new URL(url, 'http://x').pathname
    if (path.endsWith('/auth/login')) {
      calls.login += 1
      return Response.json({ ...TOKEN_BODY, accessToken: `at-login${calls.login}` })
    }
    if (path.endsWith('/auth/refresh')) {
      calls.refresh += 1
      return backend.refreshResponse
        ? backend.refreshResponse()
        : Response.json({ ...TOKEN_BODY, accessToken: `at-r${calls.refresh}` })
    }
    if (path.endsWith('/auth/logout')) {
      calls.logout += 1
      return new Response(null, { status: 204 })
    }
    calls.protected += 1
    return protectedResponse()
  }
  return backend
}

/** 같은 브라우저(origin): 탭들이 localStorage·Web Locks·BroadcastChannel을 공유한다. */
function createBrowserEnv(backend) {
  const storage = createMemoryStorage()
  const locks = createLockManager()
  const hub = createChannelHub()
  const sessions = []
  function openTab({ channel = true } = {}) {
    const session = createAuthSession({
      authClient: createHttpClient({ env: mockEnv(backend.fetch) }),
      locks,
      channel: channel ? hub.create() : null,
      storage,
    })
    sessions.push(session)
    const api = createHttpClient({ env: mockEnv(backend.fetch), interceptors: createAuthInterceptors({ session }) })
    return { session, api }
  }
  const barrierState = () => {
    const raw = storage.getItem(REFRESH_BARRIER_KEY)
    if (raw === null) return 'clear'
    return JSON.parse(raw).pending ? 'pending' : 'set'
  }
  const dispose = () => sessions.forEach((s) => s.dispose())
  return { storage, hub, openTab, barrierState, dispose }
}

async function loggedInSession(backend, storage = createMemoryStorage()) {
  const session = createAuthSession({
    authClient: createHttpClient({ env: mockEnv(backend.fetch) }),
    locks: createLockManager(),
    channel: null,
    storage,
  })
  await session.login({ email: 'a@b.c', password: 'x' })
  const api = createHttpClient({ env: mockEnv(backend.fetch), interceptors: createAuthInterceptors({ session }) })
  return { session, api, storage }
}

const problem401 = (code) =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'Unauthorized', status: 401, code }), {
    status: 401,
    headers: { 'Content-Type': 'application/problem+json' },
  })
const codelessProblem401 = () =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'Unauthorized', status: 401 }), {
    status: 401,
    headers: { 'Content-Type': 'application/problem+json' },
  })
const html401 = () => new Response('<html>401</html>', { status: 401, headers: { 'Content-Type': 'text/html' } })
const empty401 = () => new Response(null, { status: 401 })

describe('보호 요청의 code 없는 401 (명세 미정 → 재발급하지 않음)', () => {
  for (const [label, protectedResponse] of [
    ['problem+json에 code 없음', codelessProblem401],
    ['비JSON(HTML) 본문', html401],
    ['빈 본문', empty401],
  ]) {
    it(`${label}: 재발급·재전송 없이 401을 돌려주고, 화면은 '로그인 필요'로 분류한다`, async () => {
      const backend = createStubBackend({ protectedResponse })
      const { api } = await loggedInSession(backend)
      const error = await api.get('/members/me').catch((e) => e)

      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 401)
      assert.equal(error.code, null)
      assert.equal(backend.calls.refresh, 0, 'AUTH_TOKEN_EXPIRED가 아니면 재발급하지 않는다')
      assert.equal(backend.calls.protected, 1, '원래 요청을 다시 보내지 않는다')

      const view = describeApiError(error)
      assert.equal(view.kind, 'unauthorized')
      assert.equal(view.retryable, false)
      assert.equal(view.session, 'reauth-required')
      assert.equal(view.action?.to, '/login')
    })
  }
})

describe('A-5 재발급 401의 분류 (알아볼 수 있는 서버 401만 세션 종료)', () => {
  const url = '/api/v1/auth/refresh'
  it('problem+json AUTH_UNAUTHORIZED·AUTH_REFRESH_REUSED → terminated', () => {
    assert.deepEqual(
      classifyRefreshFailure(new ApiError({ kind: 'http', status: 401, problem: true, code: 'AUTH_UNAUTHORIZED', url })),
      { outcome: 'terminated', cause: 'unauthorized' },
    )
    assert.deepEqual(
      classifyRefreshFailure(new ApiError({ kind: 'http', status: 401, problem: true, code: 'AUTH_REFRESH_REUSED', url })),
      { outcome: 'terminated', cause: 'reused' },
    )
  })

  for (const [label, init] of [
    ['본문이 problem+json이 아님(code 없음)', { problem: false }],
    ['problem+json이지만 code 없음', { problem: true, code: null }],
    ['problem이 아닌데 code만 있음', { problem: false, code: 'AUTH_UNAUTHORIZED' }],
    ['A-5 계약 밖 code (AUTH_TOKEN_EXPIRED)', { problem: true, code: 'AUTH_TOKEN_EXPIRED' }],
    ['알 수 없는 code', { problem: true, code: 'GATEWAY_DENIED' }],
  ]) {
    it(`${label} → uncertain (회전 여부 불명확)`, () => {
      assert.deepEqual(classifyRefreshFailure(new ApiError({ kind: 'http', status: 401, url, ...init })), {
        outcome: 'uncertain',
        cause: 'unauthorized-unknown',
      })
    })
  }
})

// BE PR #45(3fb6d15): 회전 명령 전 실패만 AUTH_STATE_UNAVAILABLE, 회전 명령 이후의 Redis 실패는 AUTH_REFRESH_OUTCOME_UNKNOWN이다.
// 후자는 서버가 만든 problem+json 503이어도 회전이 적용됐을 수 있으므로 세션 유지·다시 시도 대상이 아니다.
describe('A-5 재발급 503의 분류 (회전 전 장애만 세션 유지)', () => {
  const url = '/api/v1/auth/refresh'
  it('problem+json AUTH_STATE_UNAVAILABLE → unavailable (세션 유지)', () => {
    assert.deepEqual(
      classifyRefreshFailure(new ApiError({ kind: 'http', status: 503, problem: true, code: 'AUTH_STATE_UNAVAILABLE', url })),
      { outcome: 'unavailable', cause: 'unavailable' },
    )
  })

  for (const [label, init] of [
    ['회전 이후 결과 불명 (AUTH_REFRESH_OUTCOME_UNKNOWN)', { problem: true, code: 'AUTH_REFRESH_OUTCOME_UNKNOWN' }],
    ['problem이 아닌데 code만 있음', { problem: false, code: 'AUTH_STATE_UNAVAILABLE' }],
    ['code 없는 503 (프록시)', { problem: false }],
  ]) {
    it(`${label} → uncertain (회전 여부 불명확)`, () => {
      assert.deepEqual(classifyRefreshFailure(new ApiError({ kind: 'http', status: 503, url, ...init })), {
        outcome: 'uncertain',
        cause: 'unavailable-unknown',
      })
    })
  }
})

describe('A-5의 code 없는·잘못된 401 → 차단 표식 유지, 재로그인 전까지 자동 재발급 없음', () => {
  for (const [label, refreshResponse] of [
    ['problem+json에 code 없음', codelessProblem401],
    ['HTML 본문 (게이트웨이 페이지)', html401],
    ['빈 본문', empty401],
    [
      'problem+json 헤더에 JSON이 아닌 본문',
      () => new Response('{"code":"AUTH_UNAUTHORIZED"', { status: 401, headers: { 'Content-Type': 'application/problem+json' } }),
    ],
    [
      'text/plain에 code가 든 본문',
      () => new Response('{"code":"AUTH_UNAUTHORIZED"}', { status: 401, headers: { 'Content-Type': 'text/plain' } }),
    ],
    [
      'problem+json 배열 본문',
      () => new Response('[{"code":"AUTH_UNAUTHORIZED"}]', { status: 401, headers: { 'Content-Type': 'application/problem+json' } }),
    ],
    ['code가 문자열이 아님', () => problem401(401)],
  ]) {
    it(label, async () => {
      const backend = createStubBackend({ protectedResponse: () => Response.json({ ok: true }), refreshResponse })
      const env = createBrowserEnv(backend)
      const { session } = env.openTab()
      await session.login({ email: 'a@b.c', password: 'x' })

      const result = await session.refresh()
      assert.equal(result.ok, false)
      assert.equal(result.outcome, 'uncertain')
      assert.equal(result.cause, 'unauthorized-unknown')
      assert.equal(session.getState().status, 'anonymous')
      assert.equal(session.getAccessToken(), null)
      assert.deepEqual(session.getState().notice, { kind: 'reauth-required', cause: 'unauthorized-unknown' })
      assert.equal(env.barrierState(), 'set', '회전 여부를 모르므로 표식을 남긴다')
      assert.ok(env.hub.sent.some((m) => m.type === 'refresh-uncertain'))
      assert.ok(!env.hub.sent.some((m) => m.type === 'session-ended'), '확정된 종료로 알리지 않는다')

      assert.equal((await session.refresh()).ok, false)
      assert.equal(backend.calls.refresh, 1, '같은 쿠키로 다시 보내지 않는다')
      env.dispose()
    })
  }

  it('두 탭과 새 탭: 한 탭의 code 없는 401 뒤 다른 탭·새 탭 모두 A-5를 보내지 않는다', async () => {
    const backend = createStubBackend({ protectedResponse: () => Response.json({ ok: true }) })
    const env = createBrowserEnv(backend)
    const tabA = env.openTab()
    const tabB = env.openTab()
    await tabA.session.login({ email: 'a@b.c', password: 'x' })
    await flushChannelDeliveries()
    await tabB.session.initialize() // B는 A 로그인 뒤 열린 탭: 쿠키로 세션 복원 (A-5 1회, 성공)
    assert.equal(tabB.session.getState().status, 'authenticated')
    const afterRestore = backend.calls.refresh

    backend.refreshResponse = html401
    // 두 탭이 동시에 만료: 잠금으로 직렬화되고, 늦은 탭은 잠금 안에서 표식을 보고 보내지 않는다.
    const [a, b] = await Promise.all([tabA.session.refresh(), tabB.session.refresh()])
    assert.equal(backend.calls.refresh - afterRestore, 1, 'A-5는 한 번만')
    assert.deepEqual([a.outcome, b.outcome].sort(), ['blocked', 'uncertain'])
    await flushChannelDeliveries()
    for (const tab of [tabA, tabB]) {
      assert.equal(tab.session.getState().status, 'anonymous')
      assert.equal(tab.session.getState().notice?.kind, 'reauth-required')
    }
    assert.equal(env.barrierState(), 'set')

    // 새로 연 탭(새로고침): 첫 로딩도 같은 쿠키로 A-5를 보내지 않고 확인 실패만 안내한다.
    const fresh = env.openTab()
    const init = await fresh.session.initialize()
    assert.equal(init.outcome, 'blocked')
    assert.equal(fresh.session.getState().status, 'anonymous')
    assert.deepEqual(fresh.session.getState().notice, { kind: 'startup-unknown', cause: 'uncertain-elsewhere' })
    assert.equal(backend.calls.refresh - afterRestore, 1)
    env.dispose()
  })

  it('로그아웃은 표식을 풀지 않고, 잠금 안의 명시적 로그인만 푼다 (그 전까지 재시도 없음)', async () => {
    const backend = createStubBackend({ protectedResponse: () => Response.json({ ok: true }), refreshResponse: empty401 })
    const env = createBrowserEnv(backend)
    const tabA = env.openTab({ channel: false })
    const tabB = env.openTab({ channel: false }) // 알림을 받지 못한 탭 (여전히 로그인 상태)
    // A가 나중에 로그인해 지금 쿠키의 주인이다. 이전 로그인 탭의 재발급은 표식과 별개로 요청하지 않는다 (SCRUM-28).
    await tabB.session.login({ email: 'a@b.c', password: 'x' })
    await tabA.session.login({ email: 'a@b.c', password: 'x' })

    assert.equal((await tabA.session.refresh()).outcome, 'uncertain')
    assert.equal(env.barrierState(), 'set')

    // B는 로그인 상태로 남아 있지만, B의 재발급도 잠금 안에서 표식을 보고 보내지 않는다.
    assert.equal(tabB.session.getState().status, 'authenticated')
    assert.equal((await tabB.session.refresh()).outcome, 'blocked')
    assert.equal(backend.calls.refresh, 1)

    // 로그아웃(A-6)은 쿠키를 회전시키지 않으므로 표식을 그대로 둔다.
    assert.equal((await tabB.session.logout()).ok, true)
    assert.equal(backend.calls.logout, 1)
    assert.equal(tabB.session.getState().status, 'anonymous')
    assert.equal(env.barrierState(), 'set', '로그아웃은 표식을 풀지 않는다')
    const fresh = env.openTab({ channel: false })
    assert.equal((await fresh.session.initialize()).outcome, 'blocked')
    assert.equal(backend.calls.refresh, 1, '로그아웃 뒤 새 탭도 A-5를 보내지 않는다')

    // 명시적 로그인(잠금 안)만 표식을 지운다. 그 뒤 새 쿠키로 재발급이 다시 가능하다.
    backend.refreshResponse = null
    await tabA.session.login({ email: 'a@b.c', password: 'x' })
    assert.equal(env.barrierState(), 'clear')
    assert.equal((await tabA.session.refresh()).ok, true)
    assert.equal(backend.calls.refresh, 2)
    env.dispose()
  })
})

describe('A-5의 알아볼 수 있는 401 (명세: 세션 종료 확정 → 표식 지움)', () => {
  for (const [code, cause] of [
    ['AUTH_UNAUTHORIZED', 'unauthorized'],
    ['AUTH_REFRESH_REUSED', 'reused'],
  ]) {
    it(`${code}: 세션을 끝내고 다른 탭에 알리며 표식을 남기지 않는다. 새 탭은 다시 확인할 수 있다`, async () => {
      const backend = createStubBackend({ protectedResponse: () => Response.json({ ok: true }), refreshResponse: () => problem401(code) })
      const env = createBrowserEnv(backend)
      const tabA = env.openTab()
      const tabB = env.openTab()
      backend.refreshResponse = null
      await tabA.session.login({ email: 'a@b.c', password: 'x' })
      await flushChannelDeliveries()
      await tabB.session.initialize()
      assert.equal(tabB.session.getState().status, 'authenticated')
      const before = backend.calls.refresh

      backend.refreshResponse = () => problem401(code)
      const result = await tabA.session.refresh()
      assert.deepEqual({ outcome: result.outcome, cause: result.cause }, { outcome: 'terminated', cause })
      assert.deepEqual(tabA.session.getState().notice, { kind: 'reauth-required', cause })
      assert.equal(env.barrierState(), 'clear', '서버가 확정한 결과이므로 표식을 지운다')
      assert.ok(env.hub.sent.some((m) => m.type === 'session-ended' && m.reason === cause))
      await flushChannelDeliveries()
      assert.equal(tabB.session.getState().status, 'anonymous')
      assert.equal(tabB.session.getState().notice?.kind, 'ended-elsewhere')

      // 새 탭: 표식이 없으므로 첫 로딩 확인을 보낸다. 쿠키가 없다는 401 AUTH_UNAUTHORIZED는 조용히 비로그인.
      backend.refreshResponse = () => problem401('AUTH_UNAUTHORIZED')
      const fresh = env.openTab()
      assert.equal((await fresh.session.initialize()).outcome, 'terminated')
      assert.equal(fresh.session.getState().status, 'anonymous')
      assert.equal(fresh.session.getState().notice, null)
      assert.equal(backend.calls.refresh - before, 2)
      env.dispose()
    })
  }
})

describe('첫 방문 UX', () => {
  it('쿠키 없는 진짜 첫 방문(401 AUTH_UNAUTHORIZED problem+json): 안내 없이 비로그인, 표식 없음, 다음 방문도 같음', async () => {
    const backend = createStubBackend({
      protectedResponse: () => Response.json({ ok: true }),
      refreshResponse: () => problem401('AUTH_UNAUTHORIZED'),
    })
    const env = createBrowserEnv(backend)
    for (let i = 1; i <= 2; i += 1) {
      const { session } = env.openTab()
      assert.equal((await session.initialize()).outcome, 'terminated')
      assert.equal(session.getState().status, 'anonymous')
      assert.equal(session.getState().notice, null)
      assert.equal(env.barrierState(), 'clear')
      assert.equal(backend.calls.refresh, i)
    }
    assert.ok(!env.hub.sent.some((m) => m.type === 'session-ended'), '조용한 첫 방문은 다른 탭에 알리지 않는다')
    env.dispose()
  })

  it('첫 로딩의 code 없는 401 (UX 비용): 확인 실패 안내, 표식 유지 → 다음 방문은 A-5 없이 같은 안내, 로그인하면 해제', async () => {
    const backend = createStubBackend({ protectedResponse: () => Response.json({ ok: true }), refreshResponse: codelessProblem401 })
    const env = createBrowserEnv(backend)
    const first = env.openTab()
    const r1 = await first.session.initialize()
    assert.deepEqual({ outcome: r1.outcome, cause: r1.cause }, { outcome: 'uncertain', cause: 'unauthorized-unknown' })
    assert.equal(first.session.getState().status, 'anonymous')
    assert.deepEqual(first.session.getState().notice, { kind: 'startup-unknown', cause: 'unauthorized-unknown' })
    assert.equal(env.barrierState(), 'set')

    const second = env.openTab()
    assert.equal((await second.session.initialize()).outcome, 'blocked')
    assert.equal(second.session.getState().notice?.kind, 'startup-unknown')
    assert.equal(backend.calls.refresh, 1, '두 번째 방문은 A-5를 보내지 않는다')

    // 로그인은 막지 않는다. 잠금 안의 로그인이 표식을 지운다.
    await second.session.login({ email: 'a@b.c', password: 'x' })
    assert.equal(second.session.getState().status, 'authenticated')
    assert.equal(second.session.getState().notice, null)
    assert.equal(env.barrierState(), 'clear')
    env.dispose()
  })
})
