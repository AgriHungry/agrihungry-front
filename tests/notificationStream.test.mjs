import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createAuthSession } from '../src/auth/session.js'
import { createNotificationApi } from '../src/features/notifications/notificationApi.js'
import { createNotificationStore } from '../src/features/notifications/notificationStore.js'
import {
  STREAM_IDLE_TIMEOUT_MS,
  STREAM_RETRY_MAX_MS,
  STREAM_STABLE_MS,
  createNotificationStream,
  createSseParser,
  createStreamRequest,
  retryDelay,
} from '../src/features/notifications/notificationStream.js'

/**
 * SCRUM-74 N-5 SSE 수신·재연결. 가짜 타이머(실제 시간은 흐르지 않음)와 가짜 스트림(ReadableStream)을 쓴다.
 * 실제 BE·프록시·브라우저 연동 확인이 아니다. BE 프레임 형태는 Spring SseEmitter 출력(docs/db/notification.md §8)을 따른다.
 */
const SIGNAL = 'event:notification-change\ndata:{}\n\n'
const HEARTBEAT = ':hb\n\n'
const POLL = 60_000

/** 대기 중인 마이크로태스크·스트림 읽기를 비운다 */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

function fakeTimers() {
  let now = 0
  let nextId = 0
  const tasks = new Map()
  return {
    setTimeout(fn, ms) {
      const id = ++nextId
      tasks.set(id, { fn, ms, at: now + ms })
      return id
    },
    clearTimeout(id) {
      tasks.delete(id)
    },
    now: () => now,
    get pending() {
      return tasks.size
    },
    get delays() {
      return [...tasks.values()].map((t) => t.ms)
    },
    async advance(ms) {
      const until = now + ms
      for (;;) {
        const due = [...tasks].filter(([, t]) => t.at <= until).sort((x, y) => x[1].at - y[1].at)[0]
        if (!due) break
        tasks.delete(due[0])
        now = due[1].at
        due[1].fn()
        await flush()
      }
      now = until
      await flush()
    },
  }
}

/** 서버 쪽에서 직접 밀어 넣는 SSE 응답. signal이 취소되면 실제 fetch처럼 본문이 오류가 된다. */
function sseConnection(signal) {
  let controller
  const connection = { signal, cancelled: false }
  const body = new ReadableStream({
    start(c) {
      controller = c
    },
    cancel() {
      connection.cancelled = true
    },
  })
  signal?.addEventListener('abort', () => {
    try {
      controller.error(new DOMException('aborted', 'AbortError'))
    } catch {
      // 이미 닫힘
    }
  })
  connection.response = new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream;charset=UTF-8' } })
  connection.send = async (text) => {
    controller.enqueue(typeof text === 'string' ? new TextEncoder().encode(text) : text)
    await flush()
  }
  connection.end = async () => {
    controller.close()
    await flush()
  }
  connection.fail = async () => {
    controller.error(new TypeError('network error'))
    await flush()
  }
  return connection
}

/** 요청마다 대기 항목을 남기는 스트림 서버 대역 */
function fakeStreamServer() {
  const requests = []
  return {
    requests,
    request(signal) {
      return new Promise((resolve, reject) => {
        const entry = { signal, resolve, reject }
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        entry.open = async () => {
          const connection = sseConnection(signal)
          resolve(connection.response)
          await flush()
          return connection
        }
        entry.respond = async (response) => {
          resolve(response)
          await flush()
        }
        entry.fail = async (error) => {
          reject(error)
          await flush()
        }
        requests.push(entry)
      })
    },
    get last() {
      return requests.at(-1)
    },
  }
}

const problem = (status, code, headers = {}) =>
  new Response(JSON.stringify({ title: 'x', status, code }), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  })

function setupStream(options = {}) {
  const server = fakeStreamServer()
  const timers = fakeTimers()
  const log = { signals: 0, changes: [], halts: [] }
  const stream = createNotificationStream({
    request: (signal) => server.request(signal),
    onSignal: () => {
      log.signals += 1
    },
    onConnectionChange: (connected) => log.changes.push(connected),
    onHalt: (status) => log.halts.push(status),
    timers,
    now: timers.now,
    random: () => 1,
    ...options,
  })
  /** 대기 중인 재연결 타이머 하나의 지연 */
  const waiting = () => {
    assert.equal(timers.pending, 1, '재연결 타이머 하나')
    return timers.delays[0]
  }
  return { server, timers, log, stream, waiting }
}

describe('SSE 해석', () => {
  const collect = (chunks) => {
    const events = []
    const parser = createSseParser((e) => events.push(e))
    for (const chunk of chunks) parser.push(chunk)
    return events
  }

  it('BE 신호 프레임을 해석하고 heartbeat comment는 이벤트가 아니다', () => {
    assert.deepEqual(collect([HEARTBEAT, SIGNAL, HEARTBEAT, 'event: notification-change\ndata: {}\n\n']), [
      { event: 'notification-change', data: '{}' },
      { event: 'notification-change', data: '{}' },
    ])
  })

  it('어느 위치에서 청크가 나뉘어도(CRLF 중간 포함) 같은 결과다', () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = `:hb${eol}${eol}event:notification-change${eol}data:{}${eol}${eol}event:a${eol}data:1${eol}data:2${eol}${eol}`
      const expected = [
        { event: 'notification-change', data: '{}' },
        { event: 'a', data: '1\n2' },
      ]
      for (let i = 0; i <= text.length; i += 1) {
        assert.deepEqual(collect([text.slice(0, i), text.slice(i)]), expected, `${JSON.stringify(eol)} split ${i}`)
      }
      assert.deepEqual(collect([...text]), expected, `${JSON.stringify(eol)} 한 글자씩`)
    }
  })

  it('data 없는 블록·끝나지 않은 블록은 이벤트가 아니고, 줄바꿈 없는 긴 본문은 거부한다', () => {
    assert.deepEqual(collect(['event:notification-change\n\n', 'event:notification-change\ndata:{}\n']), [])
    assert.throws(() => collect(['x'.repeat(70_000)]), RangeError)
  })

  it('백오프는 지수로 늘고 상한을 넘지 않으며 지터는 [d/2, d] 범위다', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 40].map((a) => retryDelay(a, { random: () => 1 })), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
    assert.deepEqual([0, 3, 40].map((a) => retryDelay(a, { random: () => 0 })), [500, 4000, 15000])
  })

  it('요청은 GET + Accept: text/event-stream이고 URL에 query(토큰)가 없다', async () => {
    const calls = []
    const controller = new AbortController()
    const client = createHttpClient({
      baseUrl: 'https://api.example.test/api/v1/',
      env: mockEnv((...args) => {
        calls.push(args)
        return new Promise((_, reject) => args[1].signal.addEventListener('abort', () => reject(args[1].signal.reason)))
      }),
    })
    const pending = createStreamRequest({ client })(controller.signal)
    const [url, init] = calls[0]
    assert.equal(url, 'https://api.example.test/api/v1/notifications/stream')
    assert.equal(init.method, 'GET')
    assert.deepEqual([...init.headers], [['accept', 'text/event-stream']])
    assert.equal(init.cache, 'no-store')
    assert.equal(init.body, undefined)
    assert.equal(init.signal.aborted, false)
    controller.abort()
    assert.equal(init.signal.aborted, true, '호출자의 취소가 전송까지 전달된다')
    await assert.rejects(pending, (e) => e.name === 'AbortError')
  })
})

describe('스트림 연결·재연결', () => {
  it('200 헤더만으로는 연결로 보지 않고 첫 신호에서 연결됨, 신호마다 처리하며 heartbeat·모르는 이벤트는 무시한다', async () => {
    const { server, log, stream } = setupStream()
    stream.start()
    stream.start()
    assert.equal(server.requests.length, 1)
    const c = await server.last.open()
    await c.send(HEARTBEAT)
    assert.deepEqual([log.signals, log.changes], [0, []])
    await c.send(SIGNAL)
    assert.deepEqual([log.signals, log.changes], [1, [true]])
    await c.send(HEARTBEAT)
    await c.send('event:other\ndata:{"count":9}\n\n')
    assert.equal(log.signals, 1)
    await c.send(SIGNAL)
    assert.deepEqual([log.signals, log.changes], [2, [true]])
    stream.stop()
  })

  it('청크 경계(UTF-8 바이트 중간 포함)에 걸친 이벤트를 한 번 처리한다', async () => {
    const { server, log, stream } = setupStream()
    stream.start()
    const c = await server.last.open()
    const bytes = new TextEncoder().encode(`:한글\n\n${SIGNAL}`)
    await c.send(bytes.slice(0, 2))
    await c.send(bytes.slice(2, 17))
    await c.send(bytes.slice(17, -1))
    assert.equal(log.signals, 0)
    await c.send(bytes.slice(-1))
    assert.equal(log.signals, 1)
    stream.stop()
  })

  it('스트림 종료·본문 오류 → 끊김 통지, 지수 백오프(상한 30초)로 재연결, 성공하면 신호 한 번', async () => {
    const { server, timers, log, stream, waiting } = setupStream()
    stream.start()
    let c = await server.last.open()
    await c.send(SIGNAL)
    await c.end()
    assert.deepEqual(log.changes, [true, false])
    const delays = []
    for (let i = 0; i < 7; i += 1) {
      delays.push(waiting())
      const before = server.requests.length
      await timers.advance(waiting() - 1)
      assert.equal(server.requests.length, before, '대기 전에는 보내지 않는다')
      await timers.advance(1)
      assert.equal(server.requests.length, before + 1)
      await server.last.fail(new TypeError('Failed to fetch'))
    }
    assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, STREAM_RETRY_MAX_MS, STREAM_RETRY_MAX_MS])
    await timers.advance(waiting())
    c = await server.last.open()
    await c.send(SIGNAL)
    assert.deepEqual([log.signals, log.changes], [2, [true, false, true]])
    await c.fail()
    assert.deepEqual(log.changes, [true, false, true, false])
    assert.deepEqual(log.halts, [])
    stream.stop()
  })

  it('열자마자 닫히면 대기가 계속 늘고, 안정적으로 유지된 연결 뒤에는 처음부터 센다', async () => {
    const { server, timers, stream, waiting } = setupStream()
    stream.start()
    const delays = []
    for (let i = 0; i < 3; i += 1) {
      const c = await server.last.open()
      await c.send(SIGNAL)
      await c.end()
      delays.push(waiting())
      await timers.advance(waiting())
    }
    assert.deepEqual(delays, [1000, 2000, 4000])
    const c = await server.last.open()
    await c.send(SIGNAL)
    await timers.advance(STREAM_STABLE_MS)
    await c.end()
    assert.equal(waiting(), 1000)
    stream.stop()
  })

  it('heartbeat가 오면 유지하고, 45초 동안 아무것도 없으면 끊고 다시 연결한다', async () => {
    const { server, timers, log, stream, waiting } = setupStream()
    stream.start()
    const c = await server.last.open()
    await c.send(SIGNAL)
    for (let i = 0; i < 4; i += 1) {
      await timers.advance(15_000)
      await c.send(HEARTBEAT)
    }
    assert.equal(server.requests.length, 1)
    await timers.advance(STREAM_IDLE_TIMEOUT_MS - 1)
    assert.equal(c.signal.aborted, false)
    await timers.advance(1)
    assert.equal(c.signal.aborted, true)
    assert.deepEqual(log.changes, [true, false])
    await timers.advance(waiting())
    assert.equal(server.requests.length, 2)
    stream.stop()
  })

  it('응답 헤더가 오지 않아도 45초 뒤 취소하고 다시 시도한다', async () => {
    const { server, timers, stream, waiting } = setupStream()
    stream.start()
    await timers.advance(STREAM_IDLE_TIMEOUT_MS)
    assert.equal(server.requests[0].signal.aborted, true)
    assert.equal(waiting(), 1000)
    stream.stop()
  })

  for (const [label, respond] of [
    ['503 AUTH_STATE_UNAVAILABLE', (r) => r.respond(problem(503, 'AUTH_STATE_UNAVAILABLE'))],
    ['재발급 503(인증 interceptor의 ApiError)', (r) => r.fail(new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE' }))],
    ['502 게이트웨이', (r) => r.respond(new Response('bad gateway', { status: 502 }))],
    ['404', (r) => r.respond(problem(404, 'RESOURCE_NOT_FOUND'))],
    ['200 HTML(SPA fallback)', (r) => r.respond(new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))],
  ]) {
    it(`${label}: 연결로 보지 않고 백오프로 다시 시도한다`, async () => {
      const { server, timers, log, stream, waiting } = setupStream()
      stream.start()
      await respond(server.last)
      assert.equal(waiting(), 1000)
      await timers.advance(1000)
      await respond(server.last)
      assert.equal(waiting(), 2000)
      assert.deepEqual([log.changes, log.halts, log.signals], [[], [], 0])
      stream.stop()
      assert.equal(timers.pending, 0)
    })
  }

  it('429는 Retry-After보다 일찍 다시 보내지 않는다', async () => {
    const { server, stream, waiting } = setupStream()
    stream.start()
    await server.last.respond(problem(429, 'TOO_MANY_REQUESTS', { 'Retry-After': '5' }))
    assert.equal(waiting(), 5000)
    stream.stop()
  })

  for (const [label, respond] of [
    ['401 응답', (r) => r.respond(problem(401, 'AUTH_UNAUTHORIZED'))],
    ['401 ApiError(재발급 실패)', (r) => r.fail(new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED' }))],
    ['403', (r) => r.respond(problem(403, 'AUTH_FORBIDDEN'))],
  ]) {
    it(`${label}: 재연결을 멈추고 타이머를 남기지 않는다`, async () => {
      const { server, timers, log, stream } = setupStream()
      stream.start()
      await respond(server.last)
      assert.equal(log.halts.length, 1)
      assert.equal(timers.pending, 0)
      await timers.advance(POLL * 10)
      assert.equal(server.requests.length, 1)
    })
  }

  it('stop: 열린 연결을 취소하고 타이머를 모두 지우며 다시 연결하지 않는다', async () => {
    const { server, timers, log, stream } = setupStream()
    stream.start()
    const c = await server.last.open()
    await c.send(SIGNAL)
    stream.stop()
    await flush()
    assert.equal(c.signal.aborted, true)
    assert.equal(timers.pending, 0)
    assert.deepEqual(log.changes, [true, false])
    await timers.advance(POLL * 10)
    assert.equal(server.requests.length, 1)
  })

  it('stop: 재연결 대기 중이면 타이머를 지우고, 응답 대기 중이면 늦은 응답의 본문을 버린다', async () => {
    const waitingCase = setupStream()
    waitingCase.stream.start()
    await waitingCase.server.last.fail(new TypeError('x'))
    waitingCase.stream.stop()
    assert.equal(waitingCase.timers.pending, 0)

    let resolve
    const late = sseConnection()
    const log = []
    const timers = fakeTimers()
    const stream = createNotificationStream({
      request: () => new Promise((r) => (resolve = r)), // 취소를 무시하는 fetch
      onSignal: () => log.push('signal'),
      timers,
    })
    stream.start()
    stream.stop()
    resolve(late.response)
    await flush()
    assert.equal(late.cancelled, true)
    assert.equal(timers.pending, 0)
    assert.deepEqual(log, [])
  })
})

const flushStore = flush

function fakeSession(initial) {
  let state = initial
  const listeners = new Set()
  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(patch) {
      state = { ...state, ...patch }
      for (const fn of listeners) fn(state)
    },
  }
}

function fakeApi() {
  const calls = { list: [], unreadCount: [] }
  const make = (name) => (args) =>
    new Promise((resolve, reject) => {
      args?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      calls[name].push({
        args,
        async resolve(value) {
          resolve(value)
          await flushStore()
        },
        async reject(error) {
          reject(error)
          await flushStore()
        },
      })
    })
  return { calls, list: make('list'), unreadCount: make('unreadCount') }
}

const item = (id) => ({
  notificationId: id,
  type: 'COMMENT',
  actor: null,
  target: null,
  message: `알림 ${id}`,
  read: false,
  createdAt: '2026-12-01T12:00:00+09:00',
})

function setupStore(state = { status: 'authenticated', busy: null, expiresAt: 1 }) {
  const server = fakeStreamServer()
  const timers = fakeTimers()
  const api = fakeApi()
  const session = fakeSession(state)
  const store = createNotificationStore({
    api,
    session,
    unreadPollMs: POLL,
    timers,
    createStream: (handlers) =>
      createNotificationStream({ request: (signal) => server.request(signal), timers, now: timers.now, random: () => 1, ...handlers }),
  })
  const counts = () => api.calls.unreadCount.length
  /** 연결하고 연결 직후 신호까지 받은 뒤 N-2에 응답한다 */
  async function connect(count = 0) {
    const c = await server.last.open()
    await c.send(SIGNAL)
    await api.calls.unreadCount.at(-1).resolve(count)
    return c
  }
  return { server, timers, api, session, store, counts, connect }
}

/** heartbeat를 보내며 시간을 보낸다(연결 유지) */
async function keepAlive(timers, connection, ms) {
  for (let t = 0; t < ms; t += 15_000) {
    await timers.advance(Math.min(15_000, ms - t))
    await connection.send(HEARTBEAT)
  }
}

describe('알림 상태와 스트림', () => {
  it('로그인 상태에서만 연결한다', async () => {
    for (const state of [
      { status: 'anonymous', busy: null },
      { status: 'initializing', busy: null },
      { status: 'authenticated', busy: 'logging-in' },
    ]) {
      const { server, timers } = setupStore(state)
      assert.equal(server.requests.length, 0, state.status)
      assert.equal(timers.pending, 0, state.status)
    }
    const { server, session, store } = setupStore({ status: 'anonymous', busy: null })
    session.set({ status: 'authenticated', expiresAt: 1 })
    assert.equal(server.requests.length, 1)
    store.dispose()
  })

  it('신호를 받으면 N-2를 다시 조회하고, 값은 응답에서만 가져온다', async () => {
    const { api, store, counts, connect } = setupStore()
    const c = await connect(2)
    const before = counts()
    await c.send('event:notification-change\ndata:{"count":99}\n\n')
    assert.equal(counts(), before + 1)
    assert.equal(store.unread.value.count, 2, '신호만으로는 바뀌지 않는다')
    await api.calls.unreadCount.at(-1).resolve(3)
    assert.equal(store.unread.value.count, 3)
    await c.send(HEARTBEAT)
    assert.equal(counts(), before + 1, 'heartbeat는 조회하지 않는다')
    store.dispose()
  })

  it('목록을 보고 있으면 N-1 첫 페이지도 다시 받는다. 더 받은 목록은 접지 않는다', async () => {
    const { api, store, connect } = setupStore()
    const c = await connect()
    await c.send(SIGNAL)
    assert.equal(api.calls.list.length, 0, '목록을 보지 않으면 N-1 없음')
    store.openList()
    await api.calls.list.at(-1).resolve({ content: [item(1)], nextCursor: 'c1' })
    await c.send(SIGNAL)
    assert.equal(api.calls.list.length, 2)
    assert.equal(api.calls.list.at(-1).args.cursor, undefined)
    await api.calls.list.at(-1).resolve({ content: [item(2), item(1)], nextCursor: 'c1' })
    assert.deepEqual(store.items.value.map((i) => i.notificationId), [2, 1])
    store.loadMore()
    await c.send(SIGNAL)
    assert.equal(api.calls.list.length, 3, '다음 페이지를 받는 중에는 취소하지 않는다')
    await api.calls.list.at(-1).resolve({ content: [item(5)], nextCursor: null })
    await c.send(SIGNAL)
    assert.equal(api.calls.list.length, 3, '2쪽 이상은 유지')
    assert.equal(store.items.value.length, 3)
    store.dispose()
  })

  it('연결 중에는 폴링을 끄고, 끊기면 다시 켜며, 재연결하면 N-2를 한 번 다시 조회한다', async () => {
    const { server, timers, api, store, counts, connect } = setupStore()
    const c = await connect()
    let before = counts()
    await keepAlive(timers, c, POLL * 3)
    assert.equal(counts(), before, '연결 중 폴링 없음')
    await c.end()
    assert.equal(counts(), before)
    // 재연결이 계속 실패해도 폴링 예약이 밀리지 않는다
    for (let elapsed = 0; elapsed < POLL; elapsed += 1000) {
      await timers.advance(1000)
      if (!server.last.signal.aborted && server.requests.length > 1) {
        await server.last.fail(new TypeError('offline'))
      }
    }
    assert.ok(server.requests.length > 4, '여러 번 재시도')
    assert.equal(counts(), before + 1, '끊긴 동안 한 주기 뒤 폴링')
    await api.calls.unreadCount.at(-1).resolve(1)
    await timers.advance(STREAM_RETRY_MAX_MS)
    before = counts()
    const again = await server.last.open()
    assert.equal(counts(), before)
    await again.send(SIGNAL)
    assert.equal(counts(), before + 1, '재연결 후 재조회 한 번')
    await api.calls.unreadCount.at(-1).resolve(4)
    assert.equal(store.unread.value.count, 4)
    await keepAlive(timers, again, POLL * 2)
    assert.equal(counts(), before + 1, '다시 폴링 끔')
    store.dispose()
    assert.equal(timers.pending, 0)
  })

  it('연결되지 않으면(200 헤더만) 폴링이 계속된다', async () => {
    const { server, timers, api, store, counts } = setupStore()
    await api.calls.unreadCount[0].resolve(1)
    const c = await server.last.open()
    await keepAlive(timers, c, POLL)
    assert.equal(counts(), 2)
    store.dispose()
  })

  it('연결 중 N-2가 실패하면 성공할 때까지만 폴링 주기로 다시 조회한다', async () => {
    const { timers, api, store, counts, connect } = setupStore()
    const c = await connect(1)
    await c.send(SIGNAL)
    await api.calls.unreadCount.at(-1).reject(new ApiError({ kind: 'network' }))
    let before = counts()
    await keepAlive(timers, c, POLL)
    assert.equal(counts(), before + 1)
    await api.calls.unreadCount.at(-1).resolve(2)
    before = counts()
    await keepAlive(timers, c, POLL * 3)
    assert.equal(counts(), before)
    store.dispose()
  })

  for (const [label, end] of [
    ['로그아웃·세션 만료', (s) => s.session.set({ status: 'anonymous', expiresAt: null })],
    ['로그인 시작(계정 교체)', (s) => s.session.set({ busy: 'logging-in' })],
    ['dispose', (s) => s.store.dispose()],
  ]) {
    it(`${label}: 열린 연결과 모든 타이머를 정리한다`, async () => {
      const ctx = setupStore()
      const c = await ctx.connect()
      end(ctx)
      await flush()
      assert.equal(c.signal.aborted, true)
      assert.equal(ctx.timers.pending, 0)
      await ctx.timers.advance(POLL * 5)
      assert.equal(ctx.server.requests.length, 1)
    })

    it(`${label}: 재연결 대기 중이어도 타이머를 정리한다`, async () => {
      const ctx = setupStore()
      const c = await ctx.connect()
      await c.end()
      end(ctx)
      assert.equal(ctx.timers.pending, 0)
      await ctx.timers.advance(POLL * 5)
      assert.equal(ctx.server.requests.length, 1)
    })
  }

  it('계정 교체 뒤 새 세션은 새로 연결하고, 다시 연결해도 폴링 설정이 정상이다', async () => {
    const ctx = setupStore()
    await ctx.connect()
    ctx.session.set({ status: 'anonymous', expiresAt: null })
    ctx.session.set({ status: 'authenticated', expiresAt: 2 })
    assert.equal(ctx.server.requests.length, 2)
    await ctx.api.calls.unreadCount.at(-1).resolve(0)
    const before = ctx.counts()
    await ctx.server.last.fail(new TypeError('offline'))
    await ctx.timers.advance(POLL)
    assert.equal(ctx.counts(), before + 1, '이전 계정의 연결 중 상태(폴링 끔)가 남지 않는다')
    ctx.store.dispose()
  })

  it('인증 실패로 멈춘 스트림은 access token이 바뀔 때만 다시 시작하고 그동안 폴링한다', async () => {
    const { server, timers, session, api, store, counts } = setupStore()
    await api.calls.unreadCount[0].resolve(1)
    await server.last.respond(problem(401, 'AUTH_UNAUTHORIZED'))
    session.set({ busy: 'refreshing' })
    session.set({ busy: null })
    await timers.advance(POLL)
    assert.equal(server.requests.length, 1)
    assert.equal(counts(), 2, '폴링 계속')
    session.set({ expiresAt: 2 })
    assert.equal(server.requests.length, 2)
    session.set({ busy: null })
    assert.equal(server.requests.length, 2)
    store.dispose()
  })
})

/**
 * 실제 session.js·authInterceptors·httpClient(Axios)·notificationApi·store·stream을 연결하고 서버만 대역으로 둔다.
 * Web Locks·localStorage는 메모리 대역이다.
 */
async function setupApp() {
  const state = { issued: 0, valid: null, refresh: 'ok', refreshCalls: 0, streams: [], streamAuth: [], reply: null }
  async function serverFetch(input, init = {}) {
    const url = new URL(String(input), 'http://app.test')
    const auth = new Headers(init.headers).get('authorization')
    const token = () => {
      state.valid = `token-${++state.issued}`
      return new Response(JSON.stringify({ accessToken: state.valid, tokenType: 'Bearer', expiresIn: 1800 }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.pathname === '/api/v1/auth/login') return token()
    if (url.pathname === '/api/v1/auth/refresh') {
      state.refreshCalls += 1
      if (state.refresh === 'terminated') return problem(401, 'AUTH_UNAUTHORIZED')
      if (state.refresh === 'unavailable') return problem(503, 'AUTH_STATE_UNAVAILABLE')
      return token()
    }
    if (url.pathname === '/api/v1/auth/logout') return new Response(null, { status: 204 })
    if (url.pathname === '/api/v1/notifications/stream') {
      assert.equal(url.search, '', '토큰을 URL에 넣지 않는다')
      state.streamAuth.push(auth)
      if (state.reply) return state.reply()
      if (auth !== `Bearer ${state.valid}`) return problem(401, 'AUTH_TOKEN_EXPIRED')
      const connection = sseConnection(init.signal)
      state.streams.push(connection)
      return connection.response
    }
    return new Response(JSON.stringify({ count: 0 }), { headers: { 'Content-Type': 'application/json' } })
  }
  const memory = new Map()
  const authClient = createHttpClient({ baseUrl: '/api/v1', env: mockEnv(serverFetch) })
  const session = createAuthSession({
    authClient,
    channel: null,
    locks: { request: (_name, _options, task) => Promise.resolve().then(task) },
    storage: {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => memory.set(k, String(v)),
      removeItem: (k) => memory.delete(k),
    },
  })
  const client = createHttpClient({ baseUrl: '/api/v1', env: mockEnv(serverFetch), interceptors: createAuthInterceptors({ session }) })
  const timers = fakeTimers()
  const store = createNotificationStore({
    api: createNotificationApi(client),
    session,
    timers,
    createStream: (handlers) =>
      createNotificationStream({
        request: createStreamRequest({ client }),
        timers,
        now: timers.now,
        random: () => 1,
        ...handlers,
      }),
  })
  await session.login({ email: 'a@example.test', password: 'x' })
  await flush()
  await state.streams[0].send(SIGNAL)
  /** access token 만료: 서버가 스트림을 닫고 이전 토큰을 거절한다 */
  async function expire() {
    state.valid = null
    await state.streams.at(-1).end()
    await timers.advance(1000)
  }
  return { state, session, store, timers, expire }
}

describe('인증 세션과 스트림 (실제 session.js·authInterceptors)', () => {
  it('로그인하면 Bearer 헤더로 연결하고, 만료(401 AUTH_TOKEN_EXPIRED)는 재발급 한 번 뒤 새 토큰으로 다시 연다', async () => {
    const { state, store, expire } = await setupApp()
    assert.deepEqual(state.streamAuth, ['Bearer token-1'])
    await expire()
    assert.equal(state.refreshCalls, 1)
    assert.deepEqual(state.streamAuth, ['Bearer token-1', 'Bearer token-1', 'Bearer token-2'])
    assert.equal(state.streams.length, 2)
    store.dispose()
  })

  it('재발급이 401이면 세션이 끝나고 재연결을 멈춘다', async () => {
    const { state, session, store, timers, expire } = await setupApp()
    state.refresh = 'terminated'
    await expire()
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(timers.pending, 0)
    await timers.advance(POLL * 10)
    assert.deepEqual([state.refreshCalls, state.streamAuth.length], [1, 2])
    store.dispose()
  })

  it('재발급이 503이면 세션을 유지하고 백오프로 다시 시도해 회복한다', async () => {
    const { state, session, store, timers, expire } = await setupApp()
    state.refresh = 'unavailable'
    await expire()
    assert.equal(session.getState().status, 'authenticated')
    assert.deepEqual(timers.delays.filter((ms) => ms === 2000).length, 1)
    state.refresh = 'ok'
    await timers.advance(2000)
    assert.equal(state.streams.length, 2)
    store.dispose()
  })

  it('401 AUTH_UNAUTHORIZED(폐기된 세션)는 재발급 없이 세션 종료, 재연결 없음', async () => {
    const { state, session, store, timers } = await setupApp()
    state.reply = () => problem(401, 'AUTH_UNAUTHORIZED')
    await state.streams[0].end()
    await timers.advance(1000)
    assert.equal(session.getState().status, 'anonymous')
    assert.equal(state.refreshCalls, 0)
    assert.equal(timers.pending, 0)
    store.dispose()
  })

  it('재발급 뒤에도 401이면 반복하지 않고 멈춘다 (폴링만 남음)', async () => {
    const { state, session, store, timers } = await setupApp()
    state.reply = () => problem(401, 'AUTH_TOKEN_EXPIRED')
    await state.streams[0].end()
    await timers.advance(1000)
    assert.equal(session.getState().status, 'authenticated')
    const attempts = state.streamAuth.length
    assert.deepEqual([state.refreshCalls, attempts], [1, 3])
    assert.deepEqual(timers.delays, [POLL], '남은 타이머는 폴링뿐')
    store.dispose()
  })

  it('로그아웃하면 열린 연결을 취소하고 타이머를 남기지 않는다', async () => {
    const { state, session, store, timers } = await setupApp()
    await session.logout()
    await flush()
    assert.equal(state.streams[0].signal.aborted, true)
    assert.equal(timers.pending, 0)
    await timers.advance(POLL * 10)
    assert.equal(state.streamAuth.length, 1)
    store.dispose()
  })
})
