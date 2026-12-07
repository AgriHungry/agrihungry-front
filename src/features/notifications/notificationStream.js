/**
 * N-5 알림 변경 신호 스트림 클라이언트 (SCRUM-74). 계약: BE docs/db/notification.md §8, docs/scrum74-notification-sse.md.
 *
 * - BE는 `Authorization: Bearer`만 받으므로 EventSource 대신 Axios(responseType 'stream', fetch 어댑터) + ReadableStream으로 읽는다.
 *   토큰은 URL에 넣지 않는다.
 * - 이벤트는 `notification-change` 하나이고 "다시 조회하라"는 뜻뿐이다. data는 읽지 않는다.
 * - BE는 연결 직후 신호를 한 번 보낸다. 그 첫 신호를 받아야 "연결됨"으로 본다(200 헤더만 오고 본문이 막히는 중간 장비에서는
 *   폴링이 계속된다). 그래서 재연결에 성공할 때마다 신호 처리(재조회)가 한 번 일어난다.
 * - 스트림이 끝나거나, 오류가 나거나, idleTimeoutMs 동안 아무 바이트(heartbeat comment 포함)도 없으면 끊고 지수 백오프 + 지터로
 *   다시 연결한다. 429는 Retry-After보다 일찍 다시 보내지 않는다.
 * - 401·403은 다시 보내지 않고 멈춘다(onHalt). 401 AUTH_TOKEN_EXPIRED의 재발급 1회·재전송은 request(인증 interceptor를 단 클라이언트)가 한다.
 *   재발급이 503이면 request가 503으로 실패하므로 백오프로 다시 시도한다.
 */

export const STREAM_PATH = '/notifications/stream'
export const SIGNAL_EVENT = 'notification-change'

export const STREAM_RETRY_BASE_MS = 1_000
export const STREAM_RETRY_MAX_MS = 30_000
/** BE 권장: heartbeat(약 15초)가 45초 넘게 없으면 끊고 다시 연결한다. 응답 헤더를 기다리는 시간에도 적용한다. */
export const STREAM_IDLE_TIMEOUT_MS = 45_000
/** 이 시간 이상 유지된 연결이 끊기면 백오프를 처음부터 다시 센다. 열자마자 닫히기를 반복하면 대기가 계속 늘어난다. */
export const STREAM_STABLE_MS = 10_000
/** Retry-After를 따르는 상한 */
const RETRY_AFTER_MAX_MS = 5 * 60_000
/** 줄바꿈 없이 이보다 길게 쌓이면 SSE가 아닌 응답으로 보고 끊는다. */
const MAX_LINE_LENGTH = 64 * 1024

/**
 * SSE(text/event-stream) 해석기. 청크가 줄·CRLF 중간에서 나뉘어도 이어 붙인다.
 * comment(`:`로 시작, heartbeat)는 무시하고, data가 있는 블록이 빈 줄로 끝날 때만 이벤트를 낸다.
 * @param {(event: { event: string, data: string }) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = ''
  let skipLineFeed = false
  let eventName = ''
  let data = []

  function line(text) {
    if (text === '') {
      if (data.length) onEvent({ event: eventName || 'message', data: data.join('\n') })
      eventName = ''
      data = []
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon === -1 ? text : text.slice(0, colon)
    let value = colon === -1 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') data.push(value)
    // id·retry는 쓰지 않는다 (BE는 id를 보내지 않고 Last-Event-ID를 무시한다).
  }

  return {
    /** @param {string} chunk 디코딩된 문자열 */
    push(chunk) {
      if (!chunk) return
      if (skipLineFeed && chunk.startsWith('\n')) chunk = chunk.slice(1)
      skipLineFeed = false
      buffer += chunk
      const breaks = /\r\n|\r|\n/g
      let start = 0
      let match
      while ((match = breaks.exec(buffer))) {
        // 청크가 CR로 끝나면 다음 청크의 LF는 같은 줄바꿈이다.
        if (match[0] === '\r' && breaks.lastIndex === buffer.length) skipLineFeed = true
        const text = buffer.slice(start, match.index)
        start = breaks.lastIndex
        line(text)
      }
      buffer = buffer.slice(start)
      if (buffer.length > MAX_LINE_LENGTH) throw new RangeError('SSE 줄이 너무 깁니다.')
    },
  }
}

/** 지수 백오프(상한) + 지터: [d/2, d), d = min(max, base * 2^attempt) */
export function retryDelay(attempt, { baseMs = STREAM_RETRY_BASE_MS, maxMs = STREAM_RETRY_MAX_MS, random = Math.random } = {}) {
  const ceiling = Math.min(maxMs, baseMs * 2 ** attempt)
  return Math.round(ceiling / 2 + random() * (ceiling / 2))
}

function retryAfterMs(response) {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, RETRY_AFTER_MAX_MS) : 0
}

function discard(response) {
  response?.body?.cancel().catch(() => {})
}

/** 스트림 요청 하나. client에는 인증 interceptor를 단 앱 클라이언트(apiClient)를 넘긴다. */
export function createStreamRequest({ client }) {
  return (signal) => client.stream(STREAM_PATH, { headers: { Accept: 'text/event-stream' }, cache: 'no-store', signal })
}

/**
 * 연결·재연결 관리. 한 번에 연결 하나, 대기 타이머 하나만 둔다.
 *
 * @param {{
 *   request: (signal: AbortSignal) => Promise<{ ok: boolean, status: number, headers: { get(name: string): string | null }, body: ReadableStream | null }>,
 *   onSignal: () => void,
 *   onConnectionChange?: (connected: boolean) => void,
 *   onHalt?: (status: number) => void,
 *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout },
 *   now?: () => number,
 *   random?: () => number,
 *   retryBaseMs?: number, retryMaxMs?: number, idleTimeoutMs?: number, stableMs?: number,
 * }} options
 */
export function createNotificationStream({
  request,
  onSignal,
  onConnectionChange = () => {},
  onHalt = () => {},
  timers = globalThis,
  now = () => Date.now(),
  random = Math.random,
  retryBaseMs = STREAM_RETRY_BASE_MS,
  retryMaxMs = STREAM_RETRY_MAX_MS,
  idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
  stableMs = STREAM_STABLE_MS,
}) {
  let running = false
  /** 연결 시도마다 증가. 이전 시도의 늦은 응답·청크는 버린다. */
  let current = 0
  let controller = null
  let reader = null
  let retryTimer = null
  let idleTimer = null
  let connectedAt = null
  let attempt = 0

  function clearIdle() {
    if (idleTimer !== null) timers.clearTimeout(idleTimer)
    idleTimer = null
  }

  function armIdle(id) {
    clearIdle()
    idleTimer = timers.setTimeout(() => {
      idleTimer = null
      if (id === current) reconnect()
    }, idleTimeoutMs)
  }

  /** 지금 시도를 버린다: 요청 취소, 본문 읽기 중단, 대기 타이머 제거 */
  function release() {
    current += 1
    clearIdle()
    if (retryTimer !== null) timers.clearTimeout(retryTimer)
    retryTimer = null
    controller?.abort()
    controller = null
    reader?.cancel().catch(() => {})
    reader = null
  }

  function disconnected() {
    if (connectedAt === null) return
    if (now() - connectedAt >= stableMs) attempt = 0
    connectedAt = null
    onConnectionChange(false)
  }

  function reconnect(minDelayMs = 0) {
    release()
    disconnected()
    if (!running) return
    const delay = Math.max(minDelayMs, retryDelay(attempt, { baseMs: retryBaseMs, maxMs: retryMaxMs, random }))
    attempt += 1
    retryTimer = timers.setTimeout(() => {
      retryTimer = null
      connect()
    }, delay)
  }

  function halt(status) {
    running = false
    release()
    disconnected()
    onHalt(status)
  }

  function handleEvent(id, { event }) {
    if (id !== current || event !== SIGNAL_EVENT) return
    if (connectedAt === null) {
      connectedAt = now()
      onConnectionChange(true)
    }
    if (id === current) onSignal()
  }

  async function connect() {
    if (!running) return
    release()
    const id = current
    controller = new AbortController()
    armIdle(id)
    let response
    try {
      response = await request(controller.signal)
    } catch (error) {
      if (id !== current) return
      // 인증 interceptor가 재발급 실패를 401 ApiError로 던진다. 그 밖(네트워크, 재발급 503)은 일시 장애로 본다.
      if (error?.status === 401 || error?.status === 403) halt(error.status)
      else reconnect()
      return
    }
    if (id !== current) return discard(response)
    if (response.status === 401 || response.status === 403) {
      discard(response)
      return halt(response.status)
    }
    const type = response.headers.get('content-type') ?? ''
    if (!response.ok || !/^text\/event-stream\b/i.test(type) || !response.body) {
      discard(response)
      return reconnect(response.status === 429 ? retryAfterMs(response) : 0)
    }

    try {
      const active = response.body.getReader()
      reader = active
      const decoder = new TextDecoder()
      const parser = createSseParser((event) => handleEvent(id, event))
      armIdle(id)
      while (id === current) {
        const { value, done } = await active.read()
        if (id !== current) return
        if (done) break
        armIdle(id)
        parser.push(decoder.decode(value, { stream: true }))
      }
    } catch {
      // 연결 끊김·본문 오류. 아래에서 다시 연결한다.
    }
    if (id === current) reconnect()
  }

  return {
    /** 이미 연결 중이면 아무것도 하지 않는다. */
    start() {
      if (running) return
      running = true
      attempt = 0
      connect()
    },
    /** 연결과 대기 중인 타이머를 모두 정리한다. onConnectionChange(false)는 연결돼 있던 경우에만 부른다. */
    stop() {
      running = false
      release()
      disconnected()
    },
  }
}
