import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, beforeEach, describe, it } from 'node:test'
import { AxiosError } from 'axios'
import { ApiError, isAbortError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createStreamRequest } from '../src/features/notifications/notificationStream.js'

/**
 * SCRUM-95 Axios 요청 계층 검증. 전송을 바꾸지 않고(env 없이) 운영과 같은 Axios 인스턴스·fetch 어댑터로
 * 이 테스트 안의 HTTP 서버를 부른다. 서버가 실제로 받은 헤더·본문·연결 종료를 확인한다.
 * session은 interceptor가 쓰는 세 함수만 가진 대역이다 (session.js 자체는 authSession 등에서 검증). 실제 BE 검증이 아니다.
 */
let server
let origin
let handler
let received = []

before(async () => {
  server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const entry = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() }
      received.push(entry)
      handler(entry, res)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
})
after(
  () =>
    new Promise((resolve) => {
      server.closeAllConnections()
      server.close(resolve)
    }),
)
beforeEach(() => {
  received = []
  handler = (_req, res) => json(res, 200, { ok: true })
})

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json', ...headers })
  res.end(JSON.stringify(body))
}

function fakeSession({ token = 'old', refresh } = {}) {
  const session = {
    token,
    refreshCalls: [],
    rejected: [],
    getAccessToken: () => session.token,
    handleUnauthorized: (used) => session.rejected.push(used),
    refresh(options) {
      session.refreshCalls.push(options)
      if (refresh) return refresh(session)
      session.token = 'new'
      return Promise.resolve({ ok: true, outcome: 'ok' })
    },
  }
  return session
}

const plainClient = (options) => createHttpClient({ baseUrl: `${origin}/api/v1`, ...options })
const authClient = (session) => plainClient({ interceptors: createAuthInterceptors({ session }) })
const failure = (promise) => promise.then(() => assert.fail('실패해야 한다'), (error) => error)
/** 첫 요청에는 401 code, 그 뒤에는 200 */
function expireOnce(code = 'AUTH_TOKEN_EXPIRED') {
  handler = (req, res) => (received.length === 1 ? json(res, 401, { code }) : json(res, 200, { ok: true }))
}

describe('서버가 받는 요청 (운영 설정)', () => {
  it('Axios의 기본 헤더(User-Agent·Content-Type·XSRF)를 덧붙이지 않는다', async () => {
    await plainClient().post('/posts/1/likes')
    const [{ headers, body, method }] = received
    assert.equal(method, 'POST')
    assert.equal(body, '')
    assert.equal(headers['content-type'], undefined)
    assert.ok(!String(headers['user-agent']).startsWith('axios'))
    assert.equal(headers['x-xsrf-token'], undefined)
    assert.equal(headers.accept, 'application/json, application/problem+json')
  })

  it('객체는 JSON, FormData는 boundary가 있는 multipart, URLSearchParams는 form 형식으로 나간다', async () => {
    const client = plainClient()
    const form = new FormData()
    form.append('file', new Blob(['img'], { type: 'image/png' }), 'a.png')
    await client.patch('/a', { nickname: '농부' })
    await client.put('/b', form)
    await client.post('/c', new URLSearchParams({ q: '1' }))
    assert.equal(received[0].headers['content-type'], 'application/json')
    assert.equal(received[0].body, '{"nickname":"농부"}')
    assert.match(received[1].headers['content-type'], /^multipart\/form-data; boundary=/)
    assert.match(received[1].body, /name="file"; filename="a\.png"/)
    assert.match(received[2].headers['content-type'], /^application\/x-www-form-urlencoded/)
    assert.equal(received[2].body, 'q=1')
  })

  it('credentials는 Request에 include·omit·same-origin 그대로 전달된다', async () => {
    const modes = []
    class SpyRequest extends Request {
      constructor(input, init) {
        super(input, init)
        if (String(input).includes('/api/v1/')) modes.push(this.credentials)
      }
    }
    const env = { Request: SpyRequest }
    await plainClient({ env }).get('/a', { credentials: 'include' })
    await plainClient({ env }).get('/a', { credentials: 'omit' })
    await plainClient({ env }).get('/a')
    await plainClient({ env, credentials: 'include' }).get('/a')
    assert.deepEqual(modes, ['include', 'omit', 'same-origin', 'include'])
  })

  it('204는 null, withStatus는 { status, data }, blob은 Blob을 돌려준다', async () => {
    handler = (req, res) => {
      if (req.url.endsWith('/blob')) {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        return res.end('png-bytes')
      }
      res.writeHead(204)
      res.end()
    }
    const client = plainClient()
    assert.equal(await client.delete('/a'), null)
    assert.deepEqual(await client.delete('/a', { withStatus: true }), { status: 204, data: null })
    const blob = await client.get('/blob', { responseType: 'blob' })
    assert.ok(blob instanceof Blob)
    assert.equal(blob.type, 'image/png')
    assert.equal(await blob.text(), 'png-bytes')
  })
})

describe('인증 interceptor', () => {
  it('토큰이 있으면 Bearer를 붙이고, 없으면 붙이지 않고, 호출자의 Authorization은 바꾸지 않는다', async () => {
    const session = fakeSession()
    const client = authClient(session)
    await client.get('/a')
    await client.get('/a', { headers: { authorization: 'Bearer caller' } })
    session.token = null
    await client.get('/a')
    assert.deepEqual(
      received.map((r) => r.headers.authorization),
      ['Bearer old', 'Bearer caller', undefined],
    )
  })

  it('401 AUTH_TOKEN_EXPIRED: 재발급 뒤 같은 메서드·본문을 새 토큰으로 한 번 다시 보낸다', async () => {
    expireOnce()
    const session = fakeSession()
    assert.deepEqual(await authClient(session).patch('/posts/1', { title: '제목' }), { ok: true })
    assert.deepEqual(session.refreshCalls, [{ staleToken: 'old' }])
    assert.deepEqual(
      received.map((r) => [r.method, r.url, r.headers.authorization, r.headers['content-type'], r.body]),
      ['Bearer old', 'Bearer new'].map((auth) => ['PATCH', '/api/v1/posts/1', auth, 'application/json', '{"title":"제목"}']),
    )
  })

  it('FormData·blob 요청도 재발급 뒤 다시 보낸다', async () => {
    expireOnce()
    const form = new FormData()
    form.append('file', new Blob(['img']), 'a.png')
    await authClient(fakeSession()).post('/post-images', form)
    assert.equal(received.length, 2)
    assert.match(received[1].headers['content-type'], /^multipart\/form-data; boundary=/)
    assert.match(received[1].body, /filename="a\.png"/)

    received = []
    expireOnce()
    const blob = await authClient(fakeSession()).get('/post-images/1/preview', { responseType: 'blob' })
    assert.equal(await blob.text(), '{"ok":true}')
    assert.equal(received.length, 2)
  })

  it('다시 보낸 요청도 만료면 더 반복하지 않고 그 401을 던진다', async () => {
    handler = (_req, res) => json(res, 401, { code: 'AUTH_TOKEN_EXPIRED' })
    const session = fakeSession()
    const error = await failure(authClient(session).get('/a'))
    assert.ok(error instanceof ApiError)
    assert.deepEqual([error.status, error.code, error.problem], [401, 'AUTH_TOKEN_EXPIRED', true])
    assert.equal(received.length, 2)
    assert.equal(session.refreshCalls.length, 1)
  })

  const noRetry = [
    ['AUTH_UNAUTHORIZED', 401, 'application/problem+json', '{"code":"AUTH_UNAUTHORIZED"}', ['old']],
    ['다른 401 code', 401, 'application/problem+json', '{"code":"AUTH_INVALID_CREDENTIALS"}', []],
    ['code 없는 401', 401, 'application/problem+json', '{"title":"Unauthorized"}', []],
    ['JSON이 아닌 401', 401, 'text/html', '<html>AUTH_TOKEN_EXPIRED</html>', []],
    ['깨진 JSON 401', 401, 'application/problem+json', '{"code":"AUTH_TOKEN', []],
    ['401이 아닌 상태의 AUTH_TOKEN_EXPIRED', 403, 'application/problem+json', '{"code":"AUTH_TOKEN_EXPIRED"}', []],
  ]
  for (const [name, status, type, body, rejected] of noRetry) {
    it(`재시도하지 않는다: ${name}`, async () => {
      handler = (_req, res) => {
        res.writeHead(status, { 'Content-Type': type })
        res.end(body)
      }
      for (const responseType of ['json', 'blob']) {
        received = []
        const session = fakeSession()
        const error = await failure(authClient(session).get('/a', { responseType }))
        assert.equal(error.status, status)
        assert.equal(error.code, type === 'text/html' || name === '깨진 JSON 401' ? null : (JSON.parse(body).code ?? null))
        assert.equal(received.length, 1)
        assert.equal(session.refreshCalls.length, 0)
        assert.deepEqual(session.rejected, rejected)
      }
    })
  }

  it('재시도하지 않는다: 토큰 없이 보낸 요청과 호출자가 Authorization을 준 요청의 만료 응답', async () => {
    handler = (_req, res) => json(res, 401, { code: 'AUTH_TOKEN_EXPIRED' })
    const anonymous = fakeSession({ token: null })
    await failure(authClient(anonymous).get('/a'))
    const caller = fakeSession()
    await failure(authClient(caller).get('/a', { headers: { Authorization: 'Bearer mine' } }))
    assert.equal(received.length, 2)
    assert.equal(anonymous.refreshCalls.length + caller.refreshCalls.length, 0)
  })

  for (const [outcome, status, code] of [
    ['unavailable', 503, 'AUTH_STATE_UNAVAILABLE'],
    ['terminated', 401, 'AUTH_UNAUTHORIZED'],
    ['superseded', 401, 'AUTH_UNAUTHORIZED'],
  ]) {
    it(`재발급 실패(${outcome})면 다시 보내지 않고 ${status} ${code} ApiError`, async () => {
      expireOnce()
      const session = fakeSession({ refresh: () => Promise.resolve({ ok: false, outcome }) })
      const error = await failure(authClient(session).get('/a', { query: { page: 2 } }))
      assert.ok(error instanceof ApiError)
      assert.deepEqual([error.kind, error.status, error.code, error.problem], ['http', status, code, true])
      assert.equal(error.url, `${origin}/api/v1/a?page=2`)
      assert.equal(received.length, 1)
    })
  }

  it('재발급을 기다리는 중 취소하면 AbortError이고 다시 보내지 않는다', async () => {
    expireOnce()
    const controller = new AbortController()
    const session = fakeSession({
      refresh: () => {
        queueMicrotask(() => controller.abort())
        return new Promise(() => {})
      },
    })
    const error = await failure(authClient(session).get('/a', { signal: controller.signal }))
    assert.ok(isAbortError(error))
    assert.equal(error, controller.signal.reason)
    assert.equal(received.length, 1)
  })

  it('요청 interceptor는 부른 시점의 토큰을 붙인다', async () => {
    const session = fakeSession()
    const pending = authClient(session).get('/a')
    session.token = 'later'
    await pending
    assert.equal(received[0].headers.authorization, 'Bearer old')
  })
})

describe('오류 변환 (AxiosError는 밖으로 나가지 않는다)', () => {
  it('problem+json은 status·code·errors·Retry-After를 보존한다', async () => {
    handler = (_req, res) =>
      json(res, 429, { code: 'RATE_LIMITED', detail: 'd', errors: [{ field: 'email', message: 'm' }] }, { 'Retry-After': '30' })
    const error = await failure(plainClient().post('/a', { password: 'secret-value' }))
    assert.ok(error instanceof ApiError)
    assert.deepEqual([error.kind, error.status, error.code, error.problem, error.retryAfterSeconds], ['http', 429, 'RATE_LIMITED', true, 30])
    assert.deepEqual(error.errors, [{ field: 'email', message: 'm' }])
    assert.ok(!(error instanceof AxiosError) && error.cause === undefined)
    assert.ok(!JSON.stringify(error).includes('secret-value'))
  })

  it('JSON이 아닌 오류 본문은 상태만 보존한다', async () => {
    handler = (_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' })
      res.end('<html>Bad Gateway</html>')
    }
    const error = await failure(plainClient().get('/a'))
    assert.deepEqual([error.kind, error.status, error.code, error.problem, error.retryAfterSeconds], ['http', 502, null, false, null])
  })

  it('응답 전에 연결이 끊기면 kind network, status 0이고 cause에 요청 설정이 없다', async () => {
    handler = (_req, res) => res.destroy()
    const session = fakeSession()
    const error = await failure(authClient(session).post('/a', { password: 'secret-value' }))
    assert.ok(error instanceof ApiError)
    assert.deepEqual([error.kind, error.status], ['network', 0])
    assert.ok(!(error.cause instanceof AxiosError))
    assert.equal(error.cause?.config, undefined)
  })

  it('본문을 받다가 끊기면 kind network', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' })
      res.write('{"a":', () => res.destroy())
    }
    const error = await failure(plainClient().get('/a'))
    assert.ok(error instanceof ApiError)
    assert.equal(error.kind, 'network')
  })

  it('보내기 전·응답 대기 중·본문 수신 중의 취소는 모두 호출자 signal의 AbortError다 (CanceledError가 아니다)', async () => {
    const cases = {
      '보내기 전': (controller) => controller.abort(),
      '응답 대기 중': (controller) => (handler = () => controller.abort()),
      '본문 수신 중': (controller) =>
        (handler = (_req, res) => {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.write('{"a":', () => setTimeout(() => controller.abort(), 20))
        }),
    }
    for (const [name, arrange] of Object.entries(cases)) {
      for (const responseType of ['json', 'blob']) {
        const controller = new AbortController()
        arrange(controller)
        const error = await failure(authClient(fakeSession()).get('/a', { signal: controller.signal, responseType }))
        assert.equal(error, controller.signal.reason, `${name} ${responseType}`)
        assert.ok(isAbortError(error) && !(error instanceof ApiError))
      }
    }
  })
})

describe('스트림 응답 (알림 SSE)', () => {
  /** 서버가 본문을 열어 둔 채 write()로 조각을 보낸다 */
  function openStream() {
    const state = { closed: null, res: null }
    state.closed = new Promise((resolve) => {
      handler = (_req, res) => {
        state.res = res
        res.on('close', resolve)
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: 1\n\n')
      }
    })
    return state
  }

  it('본문이 끝나기 전에 조각을 차례로 읽고, 취소하면 연결이 닫힌다', async () => {
    const stream = openStream()
    const controller = new AbortController()
    const response = await createStreamRequest({ client: authClient(fakeSession()) })(controller.signal)
    assert.deepEqual([response.ok, response.status, response.headers.get('Content-Type')], [true, 200, 'text/event-stream'])
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    assert.equal(decoder.decode((await reader.read()).value), 'data: 1\n\n')
    stream.res.write('data: 2\n\n')
    assert.equal(decoder.decode((await reader.read()).value), 'data: 2\n\n')
    assert.equal(received[0].url, '/api/v1/notifications/stream')
    assert.equal(received[0].headers.authorization, 'Bearer old')

    const next = reader.read()
    controller.abort()
    await assert.rejects(next)
    await stream.closed
  })

  it('읽지 않고 버린 본문(SSE가 아닌 200)도 본문 cancel 뒤 바로 취소하면 연결이 닫힌다', async () => {
    const stream = openStream()
    const controller = new AbortController()
    const response = await plainClient().stream('/s', { signal: controller.signal })
    // notificationStream의 discard → reconnect(release)와 같은 순서
    response.body.cancel().catch(() => {})
    controller.abort()
    await stream.closed
  })

  it('401 AUTH_TOKEN_EXPIRED는 재발급 뒤 한 번 다시 연결한다', async () => {
    handler = (_req, res) => {
      if (received.length === 1) return json(res, 401, { code: 'AUTH_TOKEN_EXPIRED' })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.end('data: 1\n\n')
    }
    const response = await authClient(fakeSession()).stream('/notifications/stream')
    assert.equal(await new Response(response.body).text(), 'data: 1\n\n')
    assert.deepEqual(
      received.map((r) => r.headers.authorization),
      ['Bearer old', 'Bearer new'],
    )
  })

  it('HTTP 오류는 던지지 않고 상태·Retry-After를 돌려주며, 연결 실패와 재발급 실패는 던진다', async () => {
    handler = (_req, res) => json(res, 429, { code: 'RATE_LIMITED' }, { 'Retry-After': '7' })
    const limited = await plainClient().stream('/s')
    assert.deepEqual([limited.ok, limited.status, limited.headers.get('retry-after'), limited.body], [false, 429, '7', null])

    handler = (_req, res) => res.destroy()
    assert.equal((await failure(plainClient().stream('/s'))).kind, 'network')

    handler = (_req, res) => json(res, 401, { code: 'AUTH_TOKEN_EXPIRED' })
    const session = fakeSession({ refresh: () => Promise.resolve({ ok: false, outcome: 'unavailable' }) })
    assert.equal((await failure(authClient(session).stream('/s'))).status, 503)
  })
})
