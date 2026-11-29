import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError, isAbortError } from '../src/api/ApiError.js'
import { buildUrl, createHttpClient } from '../src/api/httpClient.js'

/** 호출을 기록하고 정해진 Response를 돌려주는 fetch 대역 */
function stubFetch(respond) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, init })
    return typeof respond === 'function' ? respond(url, init) : respond
  }
  return { fetch, calls }
}

const problemResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })

describe('buildUrl', () => {
  it('상대 기본 경로 /api/v1 과 경로를 합친다', () => {
    assert.equal(buildUrl('/api/v1', '/posts'), '/api/v1/posts')
    assert.equal(buildUrl('/api/v1/', 'posts'), '/api/v1/posts')
  })

  it('절대 기본 경로를 지원한다', () => {
    assert.equal(buildUrl('https://api.example.com/api/v1', '/posts/1'), 'https://api.example.com/api/v1/posts/1')
  })

  it('query를 인코딩하고 null/undefined는 생략, 배열은 반복한다', () => {
    const url = buildUrl('/api/v1', '/posts', {
      keyword: '배추 수확&시기',
      page: 2,
      itemId: null,
      sort: undefined,
      tag: ['a', 'b'],
    })
    assert.equal(url, '/api/v1/posts?keyword=%EB%B0%B0%EC%B6%94+%EC%88%98%ED%99%95%26%EC%8B%9C%EA%B8%B0&page=2&tag=a&tag=b')
    assert.equal(new URL(url, 'http://x').searchParams.get('keyword'), '배추 수확&시기')
  })

  it('불투명 커서의 + / = 문자를 그대로 복원할 수 있게 인코딩한다', () => {
    const cursor = 'djF8bm90aWZpY2F0aW9ucw+/=='
    const url = buildUrl('/api/v1', '/notifications', { cursor })
    assert.equal(new URL(url, 'http://x').searchParams.get('cursor'), cursor)
  })
})

describe('createHttpClient', () => {
  it('기본 경로 /api/v1 을 사용하고 JSON 응답을 그대로 반환한다', async () => {
    const { fetch, calls } = stubFetch(() => Response.json({ memberId: 7 }))
    const client = createHttpClient({ fetch })
    assert.deepEqual(await client.get('/members/me'), { memberId: 7 })
    assert.equal(calls[0].url, '/api/v1/members/me')
    assert.equal(calls[0].init.method, 'GET')
    assert.match(calls[0].init.headers.Accept, /application\/problem\+json/)
  })

  it('204 무본문은 JSON을 파싱하지 않고 null을 반환한다', async () => {
    const { fetch } = stubFetch(() => new Response(null, { status: 204 }))
    const client = createHttpClient({ fetch })
    assert.equal(await client.post('/notifications/read-all'), null)
  })

  it('JSON 요청 본문에 Content-Type을 붙이고 signal·credentials를 전달한다', async () => {
    const { fetch, calls } = stubFetch(() => new Response(null, { status: 204 }))
    const client = createHttpClient({ fetch, baseUrl: 'https://api.example.com/api/v1', credentials: 'include' })
    const controller = new AbortController()
    await client.patch('/members/me', { nickname: '영농새내기' }, { signal: controller.signal })
    assert.equal(calls[0].url, 'https://api.example.com/api/v1/members/me')
    assert.equal(calls[0].init.body, '{"nickname":"영농새내기"}')
    assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
    assert.equal(calls[0].init.signal, controller.signal)
    assert.equal(calls[0].init.credentials, 'include')
  })

  it('problem+json의 HTTP 상태·code·errors를 보존한다', async () => {
    const { fetch } = stubFetch(() =>
      problemResponse(400, {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: '요청 값이 올바르지 않습니다.',
        instance: '/api/v1/posts',
        code: 'INVALID_INPUT',
        errors: [{ field: 'title', message: '제목은 1~100자입니다.' }],
      }),
    )
    const error = await createHttpClient({ fetch }).post('/posts', {}).catch((e) => e)
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'http')
    assert.equal(error.status, 400)
    assert.equal(error.code, 'INVALID_INPUT')
    assert.equal(error.problem, true)
    assert.equal(error.instance, '/api/v1/posts')
    assert.deepEqual(error.errors, [{ field: 'title', message: '제목은 1~100자입니다.' }])
    assert.ok(!error.message.includes('요청 값이'), 'message에 서버 detail을 넣지 않는다')
  })

  it('errors가 없으면 빈 배열, 본문 status보다 HTTP 상태를 우선한다', async () => {
    const { fetch } = stubFetch(() => problemResponse(404, { status: 500, code: 'POST_NOT_FOUND' }))
    const error = await createHttpClient({ fetch }).get('/posts/1').catch((e) => e)
    assert.equal(error.status, 404)
    assert.equal(error.code, 'POST_NOT_FOUND')
    assert.deepEqual(error.errors, [])
  })

  it('비JSON 오류 본문은 상태만 보존하고 code는 null', async () => {
    const { fetch } = stubFetch(
      () => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    )
    const error = await createHttpClient({ fetch }).get('/posts').catch((e) => e)
    assert.equal(error.kind, 'http')
    assert.equal(error.status, 502)
    assert.equal(error.code, null)
    assert.equal(error.problem, false)
    assert.equal(error.detail, null)
  })

  it('잘못된 problem+json 본문도 상태만 보존한다', async () => {
    const { fetch } = stubFetch(
      () => new Response('{"code": "INTER', { status: 503, headers: { 'Content-Type': 'application/problem+json' } }),
    )
    const error = await createHttpClient({ fetch }).get('/posts').catch((e) => e)
    assert.equal(error.status, 503)
    assert.equal(error.code, null)
    assert.equal(error.problem, false)
  })

  it('배열 등 객체가 아닌 problem 본문은 무시한다', async () => {
    const { fetch } = stubFetch(() => problemResponse(403, ['AUTH_FORBIDDEN']))
    const error = await createHttpClient({ fetch }).get('/x').catch((e) => e)
    assert.equal(error.status, 403)
    assert.equal(error.code, null)
  })

  it('네트워크 오류는 kind network, status 0 의 ApiError', async () => {
    const fetch = async () => {
      throw new TypeError('Failed to fetch')
    }
    const error = await createHttpClient({ fetch }).get('/posts').catch((e) => e)
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'network')
    assert.equal(error.status, 0)
    assert.ok(error.cause instanceof TypeError)
  })

  it('AbortSignal로 취소하면 AbortError를 그대로 던진다 (실제 fetch 동작)', async () => {
    const controller = new AbortController()
    controller.abort()
    // Node 내장 fetch는 이미 취소된 signal이면 요청 전에 AbortError로 거부한다.
    const client = createHttpClient({ baseUrl: 'http://127.0.0.1:9/api/v1' })
    const error = await client.get('/posts', { signal: controller.signal }).catch((e) => e)
    assert.ok(isAbortError(error))
    assert.ok(!(error instanceof ApiError))
  })

  it('2xx 응답의 잘못된 JSON은 kind parse', async () => {
    const { fetch } = stubFetch(
      () => new Response('{broken', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    const error = await createHttpClient({ fetch }).get('/posts').catch((e) => e)
    assert.equal(error.kind, 'parse')
    assert.equal(error.status, 200)
  })

  it('빈 200 본문은 null, JSON이 아닌 200 본문(SPA fallback HTML 등)은 kind parse', async () => {
    let body = ''
    const { fetch } = stubFetch(() => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } }))
    const client = createHttpClient({ fetch })
    assert.equal(await client.get('/a'), null)
    body = '<!doctype html><div id="app"></div>'
    const error = await client.get('/a').catch((e) => e)
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'parse')
    assert.equal(error.status, 200)
  })
})
