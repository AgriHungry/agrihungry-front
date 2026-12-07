import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

/** mock 서버에서 실제 problem+json 응답을 받아 ApiError를 만든다 */
async function errorFor(rule, path = '/members/me') {
  const server = createMockApiServer()
  server.failNext({ path, ...rule })
  const client = createHttpClient({ env: mockEnv(server.fetch) })
  return client.get(path).catch((e) => e)
}

describe('describeApiError: 401 / 403 / 404 / 503 구분', () => {
  it('401 AUTH_UNAUTHORIZED → 로그인 필요, 재시도 없음, 로그인 이동', async () => {
    const d = describeApiError(await errorFor({ code: 'AUTH_UNAUTHORIZED' }))
    assert.equal(d.kind, 'unauthorized')
    assert.equal(d.status, 401)
    assert.equal(d.code, 'AUTH_UNAUTHORIZED')
    assert.equal(d.retryable, false)
    assert.equal(d.session, 'reauth-required')
    assert.equal(d.action.to, '/login')
  })

  it('401 AUTH_TOKEN_EXPIRED도 같은 분류 (재발급은 W09)', async () => {
    assert.equal(describeApiError(await errorFor({ code: 'AUTH_TOKEN_EXPIRED' })).kind, 'unauthorized')
  })

  it('403 AUTH_FORBIDDEN → 권한 없음, 재시도 없음', async () => {
    const d = describeApiError(await errorFor({ code: 'AUTH_FORBIDDEN' }))
    assert.equal(d.kind, 'forbidden')
    assert.equal(d.retryable, false)
    assert.equal(d.session, 'unchanged')
  })

  it('404 POST_NOT_FOUND (실제 mock 경로) → 리소스 없음', async () => {
    const server = createMockApiServer()
    const error = await createHttpClient({ env: mockEnv(server.fetch) }).get('/posts/9999').catch((e) => e)
    const d = describeApiError(error)
    assert.equal(d.kind, 'notFound')
    assert.equal(d.code, 'POST_NOT_FOUND')
    assert.equal(d.retryable, false)
  })

  it('503 AUTH_STATE_UNAVAILABLE → 일시 장애, 재시도 가능, 세션 유지', async () => {
    const error = await errorFor({ code: 'AUTH_STATE_UNAVAILABLE' })
    const d = describeApiError(error)
    assert.equal(d.kind, 'unavailable')
    assert.equal(d.retryable, true)
    assert.equal(d.session, 'keep')
    // 서버 detail(내부 정보)은 화면 문구에 들어가지 않는다
    assert.match(error.detail, /redis/)
    assert.ok(!d.title.includes('redis') && !d.message.includes('redis'))
  })

  it('code 없는 503, 비JSON 502, 잘못된 JSON 500, 네트워크 오류도 일관되게 분류한다', async () => {
    assert.equal(describeApiError(await errorFor({ kind: 'no-code' })).kind, 'unavailable')
    assert.equal(describeApiError(await errorFor({ kind: 'html' })).kind, 'server')
    assert.equal(describeApiError(await errorFor({ kind: 'invalid-json' })).kind, 'server')
    const network = describeApiError(await errorFor({ kind: 'network' }))
    assert.equal(network.kind, 'network')
    assert.equal(network.retryable, true)
  })

  it('알 수 없는 오류와 parse 오류', () => {
    assert.equal(describeApiError(new Error('x')).kind, 'unknown')
    assert.equal(describeApiError(new ApiError({ kind: 'parse', status: 200 })).kind, 'invalidResponse')
  })

  it('검증 오류의 errors는 fieldErrors로 보존한다', async () => {
    const server = createMockApiServer()
    const error = await createHttpClient({ env: mockEnv(server.fetch) })
      .get('/posts', { query: { page: 0 } })
      .catch((e) => e)
    const d = describeApiError(error)
    assert.equal(d.kind, 'badRequest')
    assert.equal(d.code, 'INVALID_INPUT')
    assert.equal(d.fieldErrors[0].field, 'page')
  })
})
