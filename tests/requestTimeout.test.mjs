/**
 * 공통 HTTP 클라이언트의 요청 제한 시간 (SCRUM-175). 시간은 node:test의 가짜 타이머로 흘린다.
 * 본문 수신 중의 제한은 실제 fetch와 로컬 HTTP 서버로 확인한다.
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { describe, it } from 'node:test'
import { isSaveOutcomeUnknown } from '../src/api/ApiError.js'
import { REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, createHttpClient } from '../src/api/httpClient.js'
import { createChallengeApi } from '../src/features/challenges/challengeApi.js'
import { IMAGE_DOWNLOAD_TIMEOUT_MS, createPostImageApi } from '../src/features/images/imageContract.js'
import { createAiApi } from '../src/features/ai/aiApi.js'
import { createSubscriptionApi } from '../src/features/subscription/subscriptionApi.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'

/** 응답하지 않는 서버. 취소되면 fetch처럼 거부한다. */
const hang = (url, init) =>
  new Promise((resolve, reject) => {
    if (init.signal.aborted) return reject(init.signal.reason)
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true })
  })
const hangingClient = () => createHttpClient({ env: mockEnv(hang) })

const flush = () => new Promise((resolve) => setImmediate(resolve))

/** 요청의 진행 상태. 거부를 바로 받아 두어 미처리 거부가 생기지 않게 한다. */
function watch(promise) {
  const state = { settled: false, error: null, value: undefined }
  promise.then(
    (value) => Object.assign(state, { settled: true, value }),
    (error) => Object.assign(state, { settled: true, error }),
  )
  return state
}

/** ms 직전까지는 진행 중이고, ms에 시간 초과로 끝난다. */
async function assertTimesOutAt(t, state, ms) {
  await flush()
  t.mock.timers.tick(ms - 1)
  await flush()
  assert.equal(state.settled, false, `${ms}ms 전에 끝났다`)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(state.settled, true, `${ms}ms에 끝나지 않았다`)
  assertTimeoutError(state.error)
}

function assertTimeoutError(error) {
  assert.equal(error?.name, 'ApiError')
  assert.equal(error.kind, 'network')
  assert.equal(error.status, 0)
  assert.equal(error.cause?.name, 'TimeoutError')
}

const fakeTimers = (t) => t.mock.timers.enable({ apis: ['setTimeout'] })

describe('공통 요청 제한 시간', () => {
  it('기본값은 일반 20초, 파일 300초다', () => {
    assert.equal(REQUEST_TIMEOUT_MS, 20_000)
    assert.equal(UPLOAD_TIMEOUT_MS, 300_000)
  })

  it('응답하지 않는 일반 요청은 20초에 network·TimeoutError로 끝난다', async (t) => {
    fakeTimers(t)
    const client = hangingClient()
    await assertTimesOutAt(t, watch(client.get('/posts')), 20_000)
    await assertTimesOutAt(t, watch(client.post('/posts', { title: 'a' })), 20_000)
  })

  for (const [name, body] of [
    ['FormData', () => new FormData()],
    ['Blob', () => new Blob(['x'])],
    ['File', () => new File(['x'], 'a.jpg')],
  ]) {
    it(`${name} 본문의 기본 제한은 300초다`, async (t) => {
      fakeTimers(t)
      await assertTimesOutAt(t, watch(hangingClient().post('/post-images', body())), 300_000)
    })
  }

  it('timeoutMs로 요청마다 바꾼다(파일 요청 포함)', async (t) => {
    fakeTimers(t)
    await assertTimesOutAt(t, watch(hangingClient().get('/posts', { timeoutMs: 5_000 })), 5_000)
    await assertTimesOutAt(t, watch(hangingClient().post('/post-images', new FormData(), { timeoutMs: 1_000 })), 1_000)
  })

  for (const timeoutMs of [0, null]) {
    it(`timeoutMs ${timeoutMs}이면 제한이 없고, 호출자 취소는 여전히 된다`, async (t) => {
      fakeTimers(t)
      const controller = new AbortController()
      const state = watch(hangingClient().get('/posts', { timeoutMs, signal: controller.signal }))
      await flush()
      t.mock.timers.tick(3_600_000)
      await flush()
      assert.equal(state.settled, false)
      controller.abort()
      await flush()
      assert.equal(state.error?.name, 'AbortError')
    })
  }

  it('호출자의 취소는 AbortError이고 시간 초과로 바뀌지 않는다(제한이 지난 뒤에도)', async (t) => {
    fakeTimers(t)
    const controller = new AbortController()
    const state = watch(hangingClient().get('/posts', { signal: controller.signal }))
    await flush()
    controller.abort()
    t.mock.timers.tick(20_000)
    await flush()
    assert.equal(state.error?.name, 'AbortError')
    assert.equal(isSaveOutcomeUnknown(state.error), false)
  })

  it('이미 취소된 signal은 타이머 없이 AbortError다', async (t) => {
    const set = t.mock.method(globalThis, 'setTimeout')
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(hangingClient().get('/posts', { signal: controller.signal }), { name: 'AbortError' })
    assert.equal(set.mock.calls.filter((c) => c.arguments[1] === REQUEST_TIMEOUT_MS).length, 0)
  })

  it('호출자가 건 더 짧은 제한이 먼저 끊는다', async (t) => {
    fakeTimers(t)
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 8_000)
    const state = watch(hangingClient().post('/auth/refresh', {}, { signal: controller.signal }))
    await flush()
    t.mock.timers.tick(8_000)
    await flush()
    assert.equal(state.error?.name, 'AbortError')
  })

  it('성공·HTTP 오류·연결 실패 뒤에 타이머와 signal listener를 정리한다', async (t) => {
    const responses = [
      () => Response.json({ ok: true }),
      () => new Response('', { status: 500 }),
      () => {
        throw new TypeError('fetch failed')
      },
    ]
    for (const respond of responses) {
      const set = t.mock.method(globalThis, 'setTimeout')
      const clear = t.mock.method(globalThis, 'clearTimeout')
      const controller = new AbortController()
      const add = t.mock.method(controller.signal, 'addEventListener')
      const remove = t.mock.method(controller.signal, 'removeEventListener')
      await createHttpClient({ env: mockEnv(async () => respond()) })
        .get('/posts', { signal: controller.signal })
        .catch(() => {})
      const ours = set.mock.calls.filter((c) => c.arguments[1] === REQUEST_TIMEOUT_MS)
      assert.equal(ours.length, 1)
      assert.ok(clear.mock.calls.some((c) => c.arguments[0] === ours[0].result))
      assert.equal(remove.mock.calls.length, add.mock.calls.length)
      set.mock.restore()
      clear.mock.restore()
    }
  })

  it('stream()(SSE)에는 제한이 없다', async (t) => {
    fakeTimers(t)
    const controller = new AbortController()
    const state = watch(hangingClient().stream('/notifications/stream', { signal: controller.signal }))
    await flush()
    t.mock.timers.tick(3_600_000)
    await flush()
    assert.equal(state.settled, false)
    controller.abort()
    await flush()
    assert.equal(state.error?.name, 'AbortError')
  })

  it('쓰기 요청의 시간 초과는 저장 결과 불명이다', async (t) => {
    fakeTimers(t)
    const client = hangingClient()
    for (const send of [() => client.post('/posts', {}), () => client.put('/a', {}), () => client.patch('/a', {}), () => client.delete('/a')]) {
      const state = watch(send())
      await assertTimesOutAt(t, state, 20_000)
      assert.equal(isSaveOutcomeUnknown(state.error), true)
    }
  })

  for (const status of [200, 500]) {
    it(`본문을 받다가 멈춰도 제한에 걸린다 (HTTP ${status}, 실제 fetch)`, async (t) => {
      const server = createServer((req, res) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.write('{"a":')
      })
      t.after(() => {
        server.closeAllConnections()
        server.close()
      })
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      const client = createHttpClient({ baseUrl: `http://127.0.0.1:${server.address().port}` })
      const error = await client.get('/slow', { timeoutMs: 200 }).then(assert.fail, (e) => e)
      assertTimeoutError(error)
    })
  }
})

describe('저장 요청이 서버에서 처리되지 않은 것이 확실한 실패 (SCRUM-175)', () => {
  const problem = (status, code) =>
    new Response(JSON.stringify({ status, code }), { status, headers: { 'Content-Type': 'application/problem+json' } })
  const expired = () => problem(401, 'AUTH_TOKEN_EXPIRED')

  /** 인증 interceptor를 단 클라이언트. replies를 요청 순서대로 쓰고, 재발급 결과는 refresh가 정한다. */
  function authed(replies, refresh = async () => ({ ok: true, outcome: 'ok' })) {
    let token = 'old'
    const sent = []
    const session = {
      getAccessToken: () => token,
      handleUnauthorized() {},
      refresh: async () => {
        const result = await refresh()
        if (result.ok) token = 'new'
        return result
      },
    }
    const env = mockEnv((url, init) => {
      sent.push(url)
      return replies[sent.length - 1](url, init)
    })
    return { client: createHttpClient({ env, interceptors: createAuthInterceptors({ session }) }), sent }
  }

  const failed = (promise) => promise.then(assert.fail, (error) => error)

  for (const [outcome, status, code] of [
    ['unavailable', 503, 'AUTH_STATE_UNAVAILABLE'],
    ['uncertain', 401, 'AUTH_UNAUTHORIZED'],
  ]) {
    it(`재발급 ${outcome}: 원래 요청을 다시 보내지 않았으므로 결과 불명이 아니다`, async () => {
      const { client, sent } = authed([expired], async () => ({ ok: false, outcome }))
      const error = await failed(client.post('/posts', {}))
      assert.deepEqual([error.status, error.code, sent.length], [status, code, 1])
      assert.equal(isSaveOutcomeUnknown(error), false)
    })
  }

  it('재발급을 기다리다 시간 초과: 결과 불명이 아니다', async (t) => {
    fakeTimers(t)
    const { client, sent } = authed([expired], () => new Promise(() => {}))
    const state = watch(client.post('/posts', {}))
    await assertTimesOutAt(t, state, 20_000)
    assert.equal(sent.length, 1)
    assert.equal(isSaveOutcomeUnknown(state.error), false)
  })

  it('재발급을 기다리다 호출자가 취소하면 AbortError 그대로다', async () => {
    const controller = new AbortController()
    const { client } = authed([expired], () => new Promise(() => {}))
    const state = watch(client.post('/posts', {}, { signal: controller.signal }))
    for (let i = 0; i < 5; i++) await flush()
    controller.abort()
    for (let i = 0; i < 5; i++) await flush()
    assert.equal(state.error?.name, 'AbortError')
  })

  it('다시 보낸 요청의 시간 초과는 결과 불명이다', async (t) => {
    fakeTimers(t)
    const { client, sent } = authed([expired, hang])
    const state = watch(client.post('/posts', {}))
    for (let i = 0; i < 5; i++) await flush()
    assert.equal(sent.length, 2)
    await assertTimesOutAt(t, state, 20_000)
    assert.equal(isSaveOutcomeUnknown(state.error), true)
  })

  const drop = () => {
    throw new TypeError('fetch failed')
  }
  for (const [name, reply] of [
    ['5xx', () => new Response('', { status: 500 })],
    ['서버가 직접 보낸 503 AUTH_STATE_UNAVAILABLE', () => problem(503, 'AUTH_STATE_UNAVAILABLE')],
    ['연결 끊김', drop],
  ]) {
    it(`본 요청의 ${name}은(는) 처음 보낸 것도 다시 보낸 것도 결과 불명이다`, async () => {
      for (const replies of [[reply], [expired, reply]]) {
        const { client, sent } = authed(replies)
        const error = await failed(client.post('/posts', {}))
        assert.equal(sent.length, replies.length)
        assert.equal(isSaveOutcomeUnknown(error), true)
      }
    })
  }
})

describe('AI·구독의 제한은 기본 20초에 끊기지 않는다', () => {
  const messages = [{ role: 'user', content: 'q' }]
  for (const [name, call] of [
    ['AI 대화', (api) => api.chat(messages)],
    ['AI 사진', (api) => api.coachPhoto(new Blob(['x']))],
    ['AI 확인', (api) => api.confirmCrop({ confirmToken: 't', crop: '양파' })],
    ['AI 사용량', (api) => api.usage()],
  ]) {
    it(`${name}: 60초`, async (t) => {
      fakeTimers(t)
      await assertTimesOutAt(t, watch(call(createAiApi(hangingClient()))), 60_000)
    })
  }

  for (const [name, call] of [
    ['카드 등록', (api) => api.billingAuth()],
    ['시작', (api) => api.start({ authKey: 'k', termsVersion: 'v' })],
    ['카드 변경', (api) => api.changeCard({ authKey: 'k' })],
    ['해지', (api) => api.cancel()],
    ['재개', (api) => api.resume()],
    ['환불', (api) => api.refund()],
  ]) {
    it(`구독 ${name}: 100초, 저장 결과 불명`, async (t) => {
      fakeTimers(t)
      const state = watch(call(createSubscriptionApi(hangingClient())))
      await assertTimesOutAt(t, state, 100_000)
      assert.equal(isSaveOutcomeUnknown(state.error), true)
    })
  }

  for (const name of ['plan', 'mine', 'payments']) {
    it(`구독 읽기 ${name}: 기본 20초`, async (t) => {
      fakeTimers(t)
      await assertTimesOutAt(t, watch(createSubscriptionApi(hangingClient())[name]()), 20_000)
    })
  }
})

describe('이미지 내려받기는 기본 20초에 끊기지 않는다', () => {
  for (const [name, call] of [
    ['글 사진 미리보기', (client) => createPostImageApi(client).preview(1)],
    ['챌린지 인증 사진', (client) => createChallengeApi(client).checkinImage(1, 2)],
  ]) {
    it(`${name}: 300초`, async (t) => {
      assert.equal(IMAGE_DOWNLOAD_TIMEOUT_MS, 300_000)
      fakeTimers(t)
      await assertTimesOutAt(t, watch(call(hangingClient())), 300_000)
    })
  }
})
