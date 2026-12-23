// 개발 전용 구독 mock (SCRUM-130). Node 미들웨어로 Vite 개발 서버에만 연결한다(viteAuthMockPlugin).
// - src/ 밖에 두어 브라우저 번들에 들어가지 않는다. 회원 확인은 인증 mock의 Bearer 확인을 그대로 쓴다.
// - BE docs/subscription/subscription-contract.md의 응답 모양을 흉내 낼 뿐이며 결제사를 부르지 않는다. 날짜·카드는 화면 확인용 임의 값이다.
// - 상태는 개발 서버 메모리에 남는다(카드 등록 왕복의 새로 고침을 넘긴다). 상태를 고르면 모든 회원이 그 상태에서 다시 시작한다.
import { createHash } from 'node:crypto'

export const SUBSCRIPTION_MOCK_MARKER = 'AGRIHUNGRY_DEV_MOCK_SUBSCRIPTION'
export const SUBSCRIPTION_CONTROL_PATH = '/__mock-subscription'

export const SUBSCRIPTION_SCENARIOS = Object.freeze([
  { id: 'none', label: '구독 없음' },
  { id: 'pending', label: '결제 확인 중' },
  { id: 'active', label: '이용 중 (환불 가능)' },
  { id: 'old-price', label: '이용 중 (갱신 금액이 요금제와 다름)' },
  { id: 'period-expired', label: '이용 중 (환불 기간 지남)' },
  { id: 'paid-usage', label: '이용 중 (플러스 횟수 사용)' },
  { id: 'no-card-info', label: '이용 중 (카드 정보 없음)' },
  { id: 'canceling', label: '해지 예약' },
  { id: 'past-due', label: '결제 실패 (유예)' },
  { id: 'lapsed', label: '기간 지남 (결제 재시도 중)' },
  { id: 'lapsed-canceling', label: '기간 지남 (해지 예약)' },
  { id: 'refunding', label: '환불 처리 중' },
  { id: 'expired', label: '종료됨' },
  { id: 'off', label: '기능 꺼짐 (503)' },
])

const PROBLEMS = {
  INVALID_INPUT: 400,
  AUTH_UNAUTHORIZED: 401,
  AUTH_TOKEN_EXPIRED: 401,
  SUBSCRIPTION_UNAVAILABLE: 503,
  SUBSCRIPTION_TERMS_VERSION_MISMATCH: 400,
  SUBSCRIPTION_PAYMENT_DECLINED: 400,
  SUBSCRIPTION_PAYMENT_UNAVAILABLE: 503,
  SUBSCRIPTION_ALREADY_EXISTS: 409,
  SUBSCRIPTION_NOT_FOUND: 404,
  SUBSCRIPTION_STATE_CONFLICT: 409,
  SUBSCRIPTION_REFUND_PERIOD_EXPIRED: 409,
  SUBSCRIPTION_REFUND_PAID_USAGE: 409,
  SUBSCRIPTION_REFUND_DECLINED: 409,
}

export const MOCK_PLAN = Object.freeze({
  code: 'plus-monthly',
  name: 'Agrimate 플러스',
  amount: 990,
  currency: 'KRW',
  interval: 'P1M',
  freeDailyLimits: { 'crop-coaching': 10, 'price-chat': 30 },
  plusDailyLimits: { 'crop-coaching': 30, 'price-chat': 100 },
  refundWindow: 'P7D',
  termsVersion: 'plus-2026-12-11',
  testPayment: true,
})

const DAY = 86_400_000
const KST = 9 * 3_600_000
const iso = (ms) => (ms === null ? null : `${new Date(ms + KST).toISOString().slice(0, 19)}+09:00`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// BE와 같은 모양(agm_ + 32자리 16진수). 토스 SDK는 22자 미만을 거절한다. 회원마다 고정이다.
const customerKeyOf = (memberId) => `agm_${createHash('sha256').update(`mock-member:${memberId}`).digest('hex').slice(0, 32)}`

/**
 * @param {{ basePath?: string, authenticate: (req: any) => ({ memberId: number } | { code: string }), delayMs?: number, now?: () => number }} options
 */
export function createSubscriptionMock(options) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const root = `${basePath}/subscription`
  const { authenticate, delayMs = 500, now = Date.now } = options
  let scenario = 'none'
  const members = new Map() // memberId → 기록

  const payment = (sequence, status, at, refundedAt = null, amount = MOCK_PLAN.amount) => ({
    sequence,
    amount,
    status,
    requestedAt: at,
    approvedAt: status === 'SUCCEEDED' || status === 'REFUNDED' ? at : null,
    refundedAt,
  })

  function seed() {
    const t = now()
    const record = { status: 'NONE', cancelScheduled: false, start: null, end: null, retryAt: null, card: null, paidUsage: false, refundMode: 'ok', payments: [] }
    if (scenario === 'none' || scenario === 'off') return record
    const card = { issuerCode: '41', last4: '789*' }
    const live = (startedAt, extra = {}) => ({ ...record, status: 'ACTIVE', start: startedAt, end: startedAt + 31 * DAY, card, payments: [payment(1, 'SUCCEEDED', startedAt)], ...extra })
    switch (scenario) {
      case 'pending':
        return { ...record, status: 'PENDING', payments: [payment(1, 'PROCESSING', t - 60_000)] }
      case 'active':
        return live(t - 2 * DAY)
      case 'old-price':
        // 요금제 가격이 바뀌기 전에 시작한 구독. 마지막 승인 금액으로 갱신된다.
        return live(t - 2 * DAY, { payments: [payment(1, 'SUCCEEDED', t - 2 * DAY, null, 790)] })
      case 'period-expired':
        return live(t - 10 * DAY)
      case 'paid-usage':
        return live(t - 2 * DAY, { paidUsage: true })
      case 'no-card-info':
        return live(t - 2 * DAY, { card: { issuerCode: null, last4: null } })
      case 'canceling':
        return live(t - 10 * DAY, { cancelScheduled: true })
      case 'past-due':
        return {
          ...record,
          status: 'PAST_DUE',
          start: t - 32 * DAY,
          end: t + 2 * DAY, // 유예 끝
          retryAt: t + DAY,
          card,
          payments: [payment(2, 'FAILED', t - DAY), payment(1, 'SUCCEEDED', t - 32 * DAY)],
        }
      case 'lapsed':
      case 'lapsed-canceling':
        // 기간이 지난 ACTIVE. 결제 내역에는 같은 회차의 실패 2건과, 다시 구독하기 전(환불)의 1회차가 함께 있다.
        return {
          ...record,
          status: 'ACTIVE',
          cancelScheduled: scenario === 'lapsed-canceling',
          start: t - 32 * DAY,
          end: t - DAY,
          retryAt: t + DAY,
          card,
          payments: [
            payment(2, 'FAILED', t - DAY / 24),
            payment(2, 'FAILED', t - DAY),
            payment(1, 'SUCCEEDED', t - 32 * DAY),
            payment(1, 'REFUNDED', t - 90 * DAY, t - 89 * DAY),
          ],
        }
      case 'refunding':
        return live(t - 2 * DAY, { status: 'REFUNDING' })
      default:
        return { ...record, status: 'EXPIRED', start: t - 40 * DAY, end: t - 9 * DAY, payments: [payment(1, 'REFUNDED', t - 40 * DAY, t - 39 * DAY)] }
    }
  }
  const recordOf = (memberId) => {
    if (!members.has(memberId)) members.set(memberId, seed())
    return members.get(memberId)
  }

  const isPlus = (r) => (r.status === 'ACTIVE' || r.status === 'PAST_DUE') && now() < r.end
  const tierOf = (memberId) => (isPlus(recordOf(memberId)) ? 'PLUS' : 'FREE')
  const limitsOf = (memberId) => (tierOf(memberId) === 'PLUS' ? MOCK_PLAN.plusDailyLimits : MOCK_PLAN.freeDailyLimits)

  function refundOf(r) {
    const latest = r.payments.find((p) => p.status === 'SUCCEEDED')
    const deadline = r.status === 'ACTIVE' && latest ? latest.approvedAt + 7 * DAY : null
    const reason = !latest ? 'NO_PAYMENT' : r.status !== 'ACTIVE' ? 'NOT_ACTIVE' : now() > deadline ? 'PERIOD_EXPIRED' : r.paidUsage ? 'PAID_USAGE' : null
    return { available: reason === null, deadline: iso(deadline), reason }
  }
  function view(memberId) {
    const r = recordOf(memberId)
    const live = r.status === 'ACTIVE' || r.status === 'PAST_DUE' || r.status === 'REFUNDING'
    const nextBillingAt = r.status === 'PAST_DUE' ? iso(r.retryAt) : r.status === 'ACTIVE' && !r.cancelScheduled ? iso(r.retryAt ?? r.end) : null
    return {
      tier: tierOf(memberId),
      status: r.status,
      cancelScheduled: r.cancelScheduled,
      currentPeriodStart: live ? iso(r.start) : null,
      currentPeriodEnd: live ? iso(r.status === 'PAST_DUE' ? r.retryAt - DAY : r.end) : null,
      benefitUntil: live ? iso(r.end) : null,
      nextBillingAt,
      // BE와 같이 이 구독에서 마지막으로 승인된 금액이다(내역은 최신순).
      nextBillingAmount: nextBillingAt ? r.payments.find((p) => p.status === 'SUCCEEDED').amount : null,
      card: r.status === 'EXPIRED' || r.status === 'NONE' ? null : r.card,
      refund: refundOf(r),
    }
  }

  function setScenario(id) {
    if (!SUBSCRIPTION_SCENARIOS.some((s) => s.id === id)) return false
    scenario = id
    members.clear()
    return true
  }

  function send(res, status, body, contentType = 'application/json') {
    res.statusCode = status
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'private, no-store')
    res.end(JSON.stringify(body))
  }
  function problem(res, code, instance) {
    const status = PROBLEMS[code]
    send(res, status, { type: 'about:blank', title: code, status, detail: 'mock-internal: subscription', instance, code }, 'application/problem+json')
  }
  async function readJson(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 10_000) return null
      chunks.push(chunk)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return null
    }
  }

  function start(res, memberId, body, instance) {
    const r = recordOf(memberId)
    const key = body?.authKey
    if (typeof key !== 'string' || !key) return problem(res, 'INVALID_INPUT', instance)
    if (body.termsVersion !== MOCK_PLAN.termsVersion) return problem(res, 'SUBSCRIPTION_TERMS_VERSION_MISMATCH', instance)
    if (['PENDING', 'ACTIVE', 'PAST_DUE', 'REFUNDING'].includes(r.status)) return problem(res, 'SUBSCRIPTION_ALREADY_EXISTS', instance)
    if (key.startsWith('fake-issue-decline') || key.startsWith('fake-pay-decline')) return problem(res, 'SUBSCRIPTION_PAYMENT_DECLINED', instance)
    if (key.startsWith('fake-issue-unknown')) return problem(res, 'SUBSCRIPTION_PAYMENT_UNAVAILABLE', instance)
    const t = now()
    const pending = key.startsWith('fake-pay-unknown')
    Object.assign(r, {
      status: pending ? 'PENDING' : 'ACTIVE',
      cancelScheduled: false,
      start: t,
      end: t + 31 * DAY,
      retryAt: null,
      card: pending ? null : { issuerCode: '11', last4: '1234' },
      paidUsage: false,
      refundMode: key.startsWith('fake-refund-decline') ? 'decline' : key.startsWith('fake-refund-unknown') ? 'unknown' : 'ok',
      // 회차는 구독마다 1부터다. 내역에는 이전 구독의 결제도 함께 남는다(BE와 같다).
      payments: [payment(1, pending ? 'PROCESSING' : 'SUCCEEDED', t), ...r.payments],
    })
    return send(res, pending ? 202 : 201, view(memberId))
  }

  function changeCard(res, memberId, body, instance) {
    const r = recordOf(memberId)
    const key = body?.authKey
    if (typeof key !== 'string' || !key) return problem(res, 'INVALID_INPUT', instance)
    if (r.status !== 'ACTIVE' && r.status !== 'PAST_DUE') return problem(res, 'SUBSCRIPTION_STATE_CONFLICT', instance)
    if (key.includes('-decline')) return problem(res, 'SUBSCRIPTION_PAYMENT_DECLINED', instance)
    if (key.includes('-unknown')) return problem(res, 'SUBSCRIPTION_PAYMENT_UNAVAILABLE', instance)
    r.card = { issuerCode: '61', last4: '55**' }
    return send(res, 200, view(memberId))
  }

  function act(res, memberId, action, instance) {
    const r = recordOf(memberId)
    if (r.status === 'NONE' || r.status === 'EXPIRED') return problem(res, 'SUBSCRIPTION_NOT_FOUND', instance)
    if (action === 'cancel') {
      if (r.status === 'PAST_DUE') r.status = 'EXPIRED'
      else if (r.status === 'ACTIVE') r.cancelScheduled = true
      else return problem(res, 'SUBSCRIPTION_STATE_CONFLICT', instance)
      return send(res, 200, view(memberId))
    }
    if (r.status !== 'ACTIVE') return problem(res, 'SUBSCRIPTION_STATE_CONFLICT', instance)
    if (action === 'resume') {
      if (now() >= r.end) return problem(res, 'SUBSCRIPTION_STATE_CONFLICT', instance)
      r.cancelScheduled = false
      return send(res, 200, view(memberId))
    }
    const { reason } = refundOf(r)
    if (reason === 'PERIOD_EXPIRED') return problem(res, 'SUBSCRIPTION_REFUND_PERIOD_EXPIRED', instance)
    if (reason === 'PAID_USAGE') return problem(res, 'SUBSCRIPTION_REFUND_PAID_USAGE', instance)
    if (reason) return problem(res, 'SUBSCRIPTION_NOT_FOUND', instance)
    if (r.refundMode === 'decline') return problem(res, 'SUBSCRIPTION_REFUND_DECLINED', instance)
    if (r.refundMode === 'unknown') {
      r.status = 'REFUNDING'
      return send(res, 202, view(memberId))
    }
    Object.assign(r.payments.find((p) => p.status === 'SUCCEEDED'), { status: 'REFUNDED', refundedAt: now() })
    r.status = 'EXPIRED'
    r.cancelScheduled = false
    return send(res, 200, view(memberId))
  }

  async function handle(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://mock.invalid')
    const { pathname } = url
    const method = (req.method ?? 'GET').toUpperCase()

    if (pathname.startsWith(`${SUBSCRIPTION_CONTROL_PATH}/`)) {
      const state = () => send(res, 200, { marker: SUBSCRIPTION_MOCK_MARKER, scenario, scenarios: SUBSCRIPTION_SCENARIOS })
      if (method === 'GET' && pathname === `${SUBSCRIPTION_CONTROL_PATH}/state`) return state()
      if (method === 'POST' && pathname === `${SUBSCRIPTION_CONTROL_PATH}/control`) {
        // 다른 사이트의 단순 POST로 mock 상태를 바꾸지 못하게 JSON·같은 Origin만 허용한다.
        const origin = req.headers.origin
        let sameOrigin = !origin
        try {
          sameOrigin ||= new URL(origin).host === req.headers.host
        } catch {
          sameOrigin = false
        }
        if (!sameOrigin || !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 403, { error: 'forbidden' })
        const body = await readJson(req)
        return setScenario(body?.scenario) ? state() : send(res, 400, { error: 'unknown scenario' })
      }
      return send(res, 404, { error: 'not found' })
    }

    if (pathname !== root && !pathname.startsWith(`${root}/`)) return next?.()
    const route = `${method} ${pathname.slice(root.length)}`
    if (scenario === 'off') return problem(res, 'SUBSCRIPTION_UNAVAILABLE', pathname)
    if (route === 'GET /plan') return send(res, 200, MOCK_PLAN)

    const auth = authenticate(req)
    if (auth.code) return problem(res, auth.code, pathname)
    const { memberId } = auth
    const body = method === 'GET' ? null : await readJson(req)
    await sleep(delayMs)

    if (route === 'GET ') return send(res, 200, view(memberId))
    if (route === 'GET /payments') {
      const payments = recordOf(memberId)
        .payments.slice(0, 24)
        .map((p) => ({ ...p, requestedAt: iso(p.requestedAt), approvedAt: iso(p.approvedAt), refundedAt: iso(p.refundedAt) }))
      return send(res, 200, { payments })
    }
    if (route === 'POST /billing-auth') return send(res, 200, { customerKey: customerKeyOf(memberId) })
    if (route === 'POST ') return start(res, memberId, body, pathname)
    if (route === 'PUT /payment-method') return changeCard(res, memberId, body, pathname)
    if (route === 'POST /cancel') return act(res, memberId, 'cancel', pathname)
    if (route === 'POST /resume') return act(res, memberId, 'resume', pathname)
    if (route === 'POST /refund') return act(res, memberId, 'refund', pathname)
    return next?.()
  }

  return { handle, setScenario, tierOf, limitsOf, marker: SUBSCRIPTION_MOCK_MARKER }
}
