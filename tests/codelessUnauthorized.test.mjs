import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { createAuthFetch } from '../src/auth/authFetch.js'
import { classifyRefreshFailure, createAuthSession, REFRESH_BARRIER_KEY } from '../src/auth/session.js'
import { createLockManager, createMemoryStorage } from './helpers/authHarness.mjs'

/**
 * SCRUM-19 · SCRUM-59 검토 후속: code가 없는 401의 FE 현재 동작을 고정한다.
 *
 * 근거: API 명세 v2 §1 FE 재발급 기준안 — 일반 요청은 401 AUTH_TOKEN_EXPIRED에서만 재발급한다.
 * code가 없는 401(프록시·게이트웨이·비JSON 본문 등)의 세션 처리 정책은 명세에 없다.
 * 이 테스트는 정책을 새로 정하지 않고, 명세가 정한 불변 조건(재발급·재전송 없음)과
 * 공통 오류 화면 분류(로그인 필요)만 확인한다. 보호 요청 뒤 세션 상태 유지/종료는 W09(SCRUM-23) 통합 검증에서 정한다.
 * 실제 백엔드 검증이 아니다 (stub fetch).
 */

const TOKEN_BODY = { accessToken: 'at-1', tokenType: 'Bearer', expiresIn: 1800 }

function createStubBackend({ protectedResponse, refreshResponse }) {
  const calls = { login: 0, refresh: 0, protected: 0 }
  const fetch = async (url) => {
    const path = new URL(url, 'http://x').pathname
    if (path.endsWith('/auth/login')) {
      calls.login += 1
      return Response.json(TOKEN_BODY)
    }
    if (path.endsWith('/auth/refresh')) {
      calls.refresh += 1
      return refreshResponse ? refreshResponse() : Response.json({ ...TOKEN_BODY, accessToken: `at-r${calls.refresh}` })
    }
    calls.protected += 1
    return protectedResponse()
  }
  return { fetch, calls }
}

async function loggedInSession(backend, storage = createMemoryStorage()) {
  const session = createAuthSession({
    authClient: createHttpClient({ fetch: backend.fetch }),
    locks: createLockManager(),
    channel: null,
    storage,
  })
  await session.login({ email: 'a@b.c', password: 'x' })
  const api = createHttpClient({ fetch: createAuthFetch({ session, fetch: backend.fetch }) })
  return { session, api, storage }
}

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

describe('A-5 재발급의 code 없는 401', () => {
  it('classifyRefreshFailure: code 없는 401은 세션 종료(terminated)로 분류한다 (재시도하지 않음)', () => {
    const result = classifyRefreshFailure(new ApiError({ kind: 'http', status: 401, problem: false, url: '/api/v1/auth/refresh' }))
    assert.deepEqual(result, { outcome: 'terminated', cause: 'unauthorized' })
  })

  it('세션을 끝내고 재로그인을 안내하며, 회전 불명확 표식은 남기지 않는다 (다시 로그인하면 재발급 가능)', async () => {
    let refreshFails = true
    const backend = createStubBackend({
      protectedResponse: () => Response.json({ ok: true }),
      refreshResponse: () => (refreshFails ? empty401() : Response.json({ ...TOKEN_BODY, accessToken: 'at-after' })),
    })
    const { session, storage } = await loggedInSession(backend)

    const result = await session.refresh()
    assert.equal(result.ok, false)
    assert.equal(result.outcome, 'terminated')
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(session.getAccessToken(), null)
    assert.equal(session.getState().notice?.kind, 'reauth-required')
    assert.equal(storage.getItem(REFRESH_BARRIER_KEY), null, '401은 확정 결과이므로 차단 표식을 지운다')
    assert.equal(backend.calls.refresh, 1)

    refreshFails = false
    await session.login({ email: 'a@b.c', password: 'x' })
    assert.equal((await session.refresh()).ok, true)
  })
})
