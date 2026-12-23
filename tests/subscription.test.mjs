import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'
import { createAiMock } from '../mock-server/aiMock.js'
import { MOCK_PLAN, createSubscriptionMock } from '../mock-server/subscriptionMock.js'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { createAiApi } from '../src/features/ai/aiApi.js'
import {
  CardRegistrationError,
  PENDING_CARD_KEY,
  readPendingCard,
  registrationMethod,
  savePendingCard,
  startCardRegistration,
  windowFailureText,
} from '../src/features/subscription/cardRegistration.js'
import { cardReturnView, createCardReturnController } from '../src/features/subscription/cardReturn.js'
import { createSubscriptionApi } from '../src/features/subscription/subscriptionApi.js'
import {
  aiLoginMessage,
  aiPlusOffer,
  assertCustomerKey,
  assertPayments,
  assertSubscription,
  cardLabel,
  issuerName,
  paymentRows,
  planRows,
  refundReasonText,
  subscriptionEntry,
  subscriptionView,
  TEST_PAYMENT_NOTICE,
  termsSummary,
  withdrawalNotice,
} from '../src/features/subscription/subscriptionContract.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { readVercelConfig, resolveVercelRequest, spaRewriteMatcher } from '../scripts/vercelSpaRouting.mjs'

/** SCRUM-130: 유료 구독(Agrimate 플러스). BE 계약은 docs/subscription/subscription-contract.md 기준이다. */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const sub = (patch = {}) => ({
  tier: 'PLUS',
  status: 'ACTIVE',
  cancelScheduled: false,
  currentPeriodStart: '2026-12-11T10:00:00+09:00',
  currentPeriodEnd: '2027-01-11T10:00:00+09:00',
  benefitUntil: '2027-01-11T10:00:00+09:00',
  nextBillingAt: '2027-01-11T10:00:00+09:00',
  card: { issuerCode: '41', last4: '789*' },
  refund: { available: true, deadline: '2026-12-18T10:00:00+09:00', reason: null },
  ...patch,
})
const none = () =>
  sub({
    tier: 'FREE',
    status: 'NONE',
    currentPeriodStart: null,
    currentPeriodEnd: null,
    benefitUntil: null,
    nextBillingAt: null,
    card: null,
    refund: { available: false, deadline: null, reason: 'NO_PAYMENT' },
  })

function memoryStorage() {
  const map = new Map()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

/** 구독 mock + AI mock을 실제 HTTP로 띄운다. Authorization이 있으면 회원 1. */
async function startMocks() {
  const authenticate = (req) => (req.headers.authorization ? { memberId: 1 } : { code: 'AUTH_UNAUTHORIZED' })
  const subscription = createSubscriptionMock({ delayMs: 0, authenticate })
  const ai = createAiMock({ delayMs: 0, authenticate, limitsOf: subscription.limitsOf })
  const requests = []
  const server = createHttpServer((req, res) => {
    requests.push(`${req.method} ${req.url}`)
    ai.handle(req, res, () => subscription.handle(req, res, () => ((res.statusCode = 404), res.end())))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
  const client = createHttpClient({ baseUrl, headers: { Authorization: 'Bearer t' } })
  return {
    subscription,
    requests,
    baseUrl,
    api: createSubscriptionApi(client),
    ai: createAiApi(client),
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

describe('상태별 화면 모델', () => {
  const view = (patch) => subscriptionView(sub(patch), MOCK_PLAN)
  const actions = (v) => Object.keys(v.actions).filter((k) => v.actions[k])

  it('없음: 플러스로 안내만 한다', () => {
    const v = subscriptionView(none(), MOCK_PLAN)
    assert.deepEqual([v.kind, actions(v), v.refund, v.card, v.nextPayment], ['none', ['restart'], null, null, null])
  })
  it('PENDING: 확인 중이며 다시 시작·해지·환불이 없다', () => {
    const v = view({ status: 'PENDING', tier: 'FREE' })
    assert.equal(v.title, '결제를 확인하고 있습니다')
    assert.deepEqual([v.kind, actions(v), v.refund], ['pending', ['recheck'], null])
  })
  it('ACTIVE: 다음 결제일·금액(한국 시각, 원), 해지·카드 변경, 환불 기한', () => {
    const v = view()
    assert.equal(v.kind, 'active')
    assert.deepEqual(v.nextPayment, { at: '2027년 1월 11일 10:00', amount: '990원' })
    assert.deepEqual(actions(v), ['cancel', 'changeCard'])
    assert.deepEqual(v.refund, { available: true, deadline: '2026년 12월 18일 10:00', reason: null })
    assert.match(v.cancelDialog, /2027년 1월 11일 10:00까지는 계속 이용/)
    assert.equal(v.card, '신한 ····789*')
  })
  it('해지 예약: 언제까지인지, 해지 취소', () => {
    const v = view({ cancelScheduled: true, nextBillingAt: null })
    assert.deepEqual([v.kind, v.badge, v.nextPayment], ['canceling', '해지 예약됨', null])
    assert.equal(v.title, '2027년 1월 11일 10:00까지 이용할 수 있습니다')
    assert.deepEqual(actions(v), ['resume', 'changeCard'])
  })
  it('PAST_DUE: 다시 시도할 때와 이용 가능 기한, 해지하면 바로 끝', () => {
    const v = view({
      status: 'PAST_DUE',
      benefitUntil: '2026-12-14T10:00:00+09:00',
      nextBillingAt: '2026-12-12T10:00:00+09:00',
      refund: { available: false, deadline: null, reason: 'NOT_ACTIVE' },
    })
    assert.equal(v.kind, 'past-due')
    assert.equal(v.description, '2026년 12월 12일 10:00에 다시 결제를 시도합니다. 2026년 12월 14일 10:00까지는 이용할 수 있습니다.')
    assert.deepEqual(actions(v), ['cancel', 'changeCard'])
    assert.match(v.cancelDialog, /바로 끝납니다/)
  })
  it('REFUNDING·EXPIRED·기간이 지난 ACTIVE', () => {
    const refunding = view({ status: 'REFUNDING', tier: 'FREE' })
    assert.deepEqual([refunding.kind, refunding.badge, actions(refunding)], ['refunding', '환불 처리 중', ['recheck']])
    const expired = view({ status: 'EXPIRED', tier: 'FREE', card: null })
    assert.deepEqual([expired.kind, expired.badge, actions(expired)], ['expired', '종료됨', ['restart']])
    const lapsed = view({ tier: 'FREE' })
    assert.deepEqual([lapsed.kind, actions(lapsed)], ['lapsed', ['cancel', 'changeCard', 'recheck']])
  })
  it('요금제를 모르면 금액을 지어내지 않는다', () => {
    assert.equal(subscriptionView(sub(), null).nextPayment.amount, null)
  })
  describe('다음 결제 금액 nextBillingAmount (SCRUM-175)', () => {
    const next = (patch, plan = MOCK_PLAN) => subscriptionView(assertSubscription(sub(patch)), plan).nextPayment
    const at = '2027년 1월 11일 10:00'

    it('필드가 없으면(옛 BE) 요금제 가격', () => {
      assert.equal(Object.hasOwn(sub(), 'nextBillingAmount'), false)
      assert.deepEqual(next({}), { at, amount: '990원' })
    })
    it('요금제 가격과 같으면 화면 모델 전체가 필드 없을 때와 같다', () => {
      assert.deepEqual(subscriptionView(sub({ nextBillingAmount: MOCK_PLAN.amount }), MOCK_PLAN), subscriptionView(sub(), MOCK_PLAN))
    })
    it('다르면 그 값. 0원과 요금제를 모를 때도 그 값이다', () => {
      assert.deepEqual(next({ nextBillingAmount: 1790 }), { at, amount: '1,790원' })
      assert.deepEqual(next({ nextBillingAmount: 0 }), { at, amount: '0원' })
      assert.deepEqual(next({ nextBillingAmount: 790 }, null), { at, amount: '790원' })
    })
    it('null이어도 결제 날짜가 있으면 보이고 금액은 요금제 가격(요금제를 모르면 비움)', () => {
      assert.deepEqual(next({ nextBillingAmount: null }), { at, amount: '990원' })
      assert.deepEqual(next({ nextBillingAmount: null }, null), { at, amount: null })
    })
    it('결제 날짜가 없으면 금액이 있어도 보이지 않는다', () => {
      for (const nextBillingAmount of [990, null, undefined]) {
        assert.equal(next({ nextBillingAt: null, nextBillingAmount }), null)
      }
    })
    it('음수·소수·문자열·안전하지 않은 정수는 parse 오류', () => {
      for (const nextBillingAmount of [-1, 990.5, '990', Number.MAX_SAFE_INTEGER + 1, Number.NaN, true, {}]) {
        assert.throws(() => assertSubscription(sub({ nextBillingAmount })), { kind: 'parse' }, String(nextBillingAmount))
      }
    })
    it('개발 mock: 마지막 승인 금액을 주고, 다음 결제가 없으면 null', async () => {
      const mocks = await startMocks()
      try {
        for (const [scenario, expected] of [
          ['active', 990], ['old-price', 790], ['past-due', 990], ['lapsed', 990],
          ['none', null], ['pending', null], ['canceling', null], ['lapsed-canceling', null], ['refunding', null], ['expired', null],
        ]) {
          mocks.subscription.setScenario(scenario)
          assert.equal((await mocks.api.mine()).nextBillingAmount, expected, scenario)
        }
        mocks.subscription.setScenario('old-price')
        const [mine, plan] = await Promise.all([mocks.api.mine(), mocks.api.plan()])
        assert.deepEqual([plan.amount, subscriptionView(mine, plan).nextPayment.amount], [990, '790원'])
        assert.equal((await mocks.api.cancel()).nextBillingAmount, null)
        assert.equal((await mocks.api.resume()).nextBillingAmount, 790)
      } finally {
        mocks.close()
      }
    })
  })
  it('환불 불가 사유 문구', () => {
    assert.equal(refundReasonText('PERIOD_EXPIRED', MOCK_PLAN), '환불 기간(결제 후 7일)이 지났습니다.')
    assert.match(refundReasonText('PAID_USAGE', MOCK_PLAN), /플러스 횟수를 사용.*몇 분 뒤/)
    assert.equal(refundReasonText('NO_PAYMENT', MOCK_PLAN), '환불할 결제가 없습니다.')
    assert.match(refundReasonText('NOT_ACTIVE', MOCK_PLAN), /잠시 뒤 다시/)
    const v = view({ refund: { available: false, deadline: '2026-12-18T10:00:00+09:00', reason: 'PAID_USAGE' } })
    assert.equal(v.refund.available, false)
    assert.match(v.refund.reason, /플러스 횟수/)
  })
  it('안내 화면의 비교와 이용 조건은 /plan 값이다', () => {
    const plan = { ...MOCK_PLAN, amount: 1500, refundWindow: 'P3D', plusDailyLimits: { 'price-chat': 200, 'crop-coaching': 50 } }
    assert.deepEqual(planRows(plan).map((r) => [r.free, r.plus]), [['0원', '1,500원'], ['30회', '200회'], ['10회', '50회']])
    assert.match(termsSummary(plan).join(' '), /매달 1,500원.*3일 이내/)
  })
  it('이용 조건 목록은 카드 등록 전에 저장하는 결제 정보를 알린다', () => {
    assert.equal(
      termsSummary(MOCK_PLAN).at(-1),
      '카드 등록은 토스페이먼츠 창에서 합니다. Agrimate는 카드 번호 전체를 저장하지 않고, 카드사와 카드 번호 끝 4자리, 자동 결제용 키(암호화), 결제 내역을 저장합니다.',
    )
  })
  it('응답 형식이 계약과 다르면 parse 오류', () => {
    assert.throws(() => assertSubscription({ ...sub(), status: 'FAILED' }), { kind: 'parse' })
    assert.throws(() => assertPayments({ payments: [{ sequence: 1, amount: 990, status: 'UNKNOWN', requestedAt: 'x', approvedAt: null, refundedAt: null }] }), { kind: 'parse' })
  })
})

describe('카드 발급사 이름', () => {
  it('코드를 이름으로, 모르는 코드는 "카드"', () => {
    for (const [code, name] of [['11', 'KB국민'], ['41', '신한'], ['51', '삼성'], ['61', '현대'], ['21', '하나'], ['91', 'NH농협'], ['W1', '우리'], ['3K', '기업BC']]) {
      assert.equal(issuerName(code), name, code)
    }
    for (const code of ['99', 'toString', '']) assert.equal(issuerName(code), '카드')
    assert.equal(cardLabel({ issuerCode: '99', last4: '789*' }), '카드 ····789*')
    assert.equal(cardLabel(null), null)
  })
  it('발급사·뒷자리가 비어 온 카드도 받고, 있는 값만 보인다', () => {
    for (const [card, label] of [
      [{ issuerCode: null, last4: '789*' }, '카드 ····789*'],
      [{ issuerCode: '41', last4: null }, '신한'],
      [{ issuerCode: '41', last4: '' }, '신한'],
      [{ issuerCode: null, last4: null }, '카드'],
    ]) {
      const raw = sub({ card })
      assert.equal(assertSubscription(raw), raw, JSON.stringify(card))
      assert.equal(cardLabel(card), label, JSON.stringify(card))
      assert.equal(subscriptionView(raw, MOCK_PLAN).card, label)
      assert.doesNotMatch(cardLabel(card), /null|undefined/)
    }
  })
  it('card가 객체가 아니거나 값이 문자열·null이 아니면 parse 오류', () => {
    for (const card of ['신한', 41, true, [], undefined, {}, { issuerCode: 41, last4: '789*' }, { issuerCode: '41', last4: 1234 }]) {
      assert.throws(() => assertSubscription(sub({ card })), { kind: 'parse' }, JSON.stringify(card))
    }
  })
  it('개발 mock의 "카드 정보 없음" 상태는 두 값이 null이다', async () => {
    const mocks = await startMocks()
    try {
      assert.equal(mocks.subscription.setScenario('no-card-info'), true)
      const mine = await mocks.api.mine()
      assert.deepEqual([mine.status, mine.tier, mine.card], ['ACTIVE', 'PLUS', { issuerCode: null, last4: null }])
    } finally {
      mocks.close()
    }
  })
})

describe('카드 등록 방식과 시작', () => {
  it('test_ck_ 키만 토스를 쓴다. 키가 없으면 개발 서버만 가짜 등록', () => {
    const fakePath = '/dev/x'
    assert.equal(registrationMethod({ clientKey: 'test_ck_abc', fakePath }), 'toss')
    for (const clientKey of ['test_gck_abc', 'live_ck_abc', 'test_sk_abc', 'abc']) {
      assert.equal(registrationMethod({ clientKey, fakePath }), 'invalid-key', clientKey)
    }
    assert.equal(registrationMethod({ clientKey: ' ', fakePath }), 'fake')
    assert.equal(registrationMethod({ clientKey: '', fakePath: null }), 'not-ready')
  })

  function options(patch = {}) {
    const calls = []
    const storage = memoryStorage()
    const TossPayments = (clientKey) => ({
      payment: ({ customerKey }) => ({
        requestBillingAuth: async (request) => calls.push({ clientKey, customerKey, request }),
      }),
    })
    return {
      calls,
      storage,
      flow: 'start',
      termsVersion: 'plus-2026-12-11',
      method: 'toss',
      clientKey: 'test_ck_abc',
      api: { billingAuth: async () => ({ customerKey: 'agm_1' }) },
      successUrl: 'https://app.test/subscription/card/success',
      failUrl: 'https://app.test/subscription/card/fail',
      loadToss: async () => TossPayments,
      goFake: () => calls.push('fake'),
      ...patch,
    }
  }

  it('billing-auth → 동의한 약관 버전 보관 → 토스 카드 등록창', async () => {
    const o = options()
    await startCardRegistration(o)
    assert.deepEqual(o.calls, [
      { clientKey: 'test_ck_abc', customerKey: 'agm_1', request: { method: 'CARD', successUrl: o.successUrl, failUrl: o.failUrl } },
    ])
    const pending = readPendingCard(o.storage)
    assert.deepEqual([pending.flow, pending.customerKey, pending.termsVersion], ['start', 'agm_1', 'plus-2026-12-11'])
  })
  it('가짜 등록은 SDK를 부르지 않는다', async () => {
    const o = options({ method: 'fake', loadToss: () => assert.fail('SDK') })
    await startCardRegistration(o)
    assert.deepEqual(o.calls, ['fake'])
  })
  it('등록창이 reject하면 보관한 값을 지우고 code를 남긴다', async () => {
    const o = options({
      loadToss: async () => () => ({ payment: () => ({ requestBillingAuth: () => Promise.reject({ code: 'USER_CANCEL', message: 'x' }) }) }),
    })
    await assert.rejects(startCardRegistration(o), (e) => e instanceof CardRegistrationError && e.code === 'USER_CANCEL')
    assert.equal(o.storage.map.size, 0)
    assert.equal(windowFailureText('USER_CANCEL'), '카드 등록을 취소했습니다.')
  })
  it('SDK를 못 불러오거나 저장할 수 없거나 쓸 수 없는 방식이면 열지 않는다', async () => {
    await assert.rejects(startCardRegistration(options({ loadToss: () => Promise.reject(new Error('x')) })), { code: 'sdk' })
    await assert.rejects(startCardRegistration(options({ storage: null })), { code: 'storage' })
    const blocked = options({ method: 'invalid-key', api: { billingAuth: () => assert.fail('요청') } })
    await assert.rejects(startCardRegistration(blocked), { code: 'invalid-key' })
  })
  it('SDK는 부를 때만 태그를 넣는다 (index.html에 없다)', async () => {
    assert.doesNotMatch(read('index.html'), /tosspayments/)
    const { TOSS_SDK_URL, loadTossPayments } = await import('../src/features/subscription/tossSdk.js')
    const added = []
    const window = {}
    const document = { createElement: () => ({ remove() {} }), head: { appendChild: (s) => added.push(s) } }
    const loading = loadTossPayments({ document, window })
    assert.equal(added[0].src, TOSS_SDK_URL)
    window.TossPayments = () => {}
    added[0].onload()
    assert.equal(await loading, window.TossPayments)
  })
})

describe('customerKey (토스 규칙)', () => {
  it('개발 mock의 billing-auth는 BE와 같은 모양이고 회원마다 고정이다', async () => {
    const subscription = createSubscriptionMock({ delayMs: 0, authenticate: (req) => ({ memberId: Number(req.headers['x-member']) }) })
    const server = createHttpServer((req, res) => subscription.handle(req, res))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`
    const keyOf = async (member) => {
      const api = createSubscriptionApi(createHttpClient({ baseUrl, headers: { 'X-Member': String(member) } }))
      return (await api.billingAuth()).customerKey
    }
    try {
      const first = await keyOf(1)
      assert.match(first, /^agm_[0-9a-f]{32}$/)
      assert.equal(await keyOf(1), first)
      subscription.setScenario('active')
      assert.equal(await keyOf(1), first, '상태를 바꿔도 같다')
      assert.notEqual(await keyOf(2), first)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
  it('22~255자의 허용 문자만 통과하고, 어긋나면 parse 오류', () => {
    for (const customerKey of ['a'.repeat(22), `agm_${'0f'.repeat(16)}`, 'Az09-_=.@'.padEnd(22, 'x'), 'a'.repeat(255)]) {
      assert.equal(assertCustomerKey({ customerKey }).customerKey, customerKey, customerKey)
    }
    const outside = [' ', '+', '/', '#', '가', '\n'].map((c) => 'a'.repeat(22) + c)
    for (const customerKey of ['a'.repeat(21), 'a'.repeat(256), 'agm_mock_1', ...outside, 12345, undefined]) {
      assert.throws(() => assertCustomerKey({ customerKey }), { kind: 'parse' }, JSON.stringify(customerKey))
    }
  })
  it('규칙에 어긋난 응답이면 등록창을 열기 전에 막힌다', async () => {
    const storage = memoryStorage()
    const client = createHttpClient({
      env: mockEnv(async () => new Response(JSON.stringify({ customerKey: 'agm_mock_1' }), { headers: { 'Content-Type': 'application/json' } })),
    })
    const started = startCardRegistration({ flow: 'change', method: 'toss', api: createSubscriptionApi(client), storage, loadToss: () => assert.fail('SDK') })
    await assert.rejects(started, { kind: 'parse' })
    assert.equal(storage.map.size, 0)
  })
  it('INVALID_CUSTOMER_KEY는 설정 오류 문구', () => {
    assert.equal(windowFailureText('INVALID_CUSTOMER_KEY'), '카드 등록 설정이 올바르지 않습니다.')
  })
})

describe('시작 왕복의 복귀', () => {
  let mocks
  before(async () => (mocks = await startMocks()))
  after(() => mocks.close())

  function arrive({ authKey, flow = 'start', customerKey = 'agm_mock_1', returnedKey = customerKey, api = mocks.api }) {
    const storage = memoryStorage()
    savePendingCard(storage, { flow, customerKey, termsVersion: flow === 'start' ? MOCK_PLAN.termsVersion : null })
    const changed = []
    const controller = createCardReturnController({ api, storage: () => storage, onChanged: (r) => changed.push(r) })
    controller.receive('success', { authKey, customerKey: returnedKey })
    return { controller, storage, changed }
  }
  const starts = () => mocks.requests.filter((r) => r === 'POST /api/v1/subscription').length

  for (const [prefix, status, title] of [
    ['fake-ok', 'done', 'Agrimate 플러스를 시작했습니다'],
    ['fake-pay-unknown', 'pending', '결제를 확인하고 있습니다'],
    ['fake-pay-decline', 'declined', '결제가 거절됐습니다'],
    ['fake-issue-decline', 'declined', '결제가 거절됐습니다'],
    ['fake-issue-unknown', 'unavailable', '카드 등록을 확인하지 못했습니다'],
  ]) {
    it(`${prefix} → ${status}`, async () => {
      mocks.subscription.setScenario('none')
      const { controller } = arrive({ authKey: `${prefix}-1` })
      await controller.submit()
      assert.equal(controller.state.status, status)
      assert.equal(cardReturnView(controller.state).title, title)
    })
  }
  it('409 이미 구독 중', async () => {
    mocks.subscription.setScenario('active')
    const { controller } = arrive({ authKey: 'fake-ok-2' })
    await controller.submit()
    assert.equal(controller.state.status, 'exists')
    assert.equal(cardReturnView(controller.state).action.to, '/subscription/manage')
  })

  it('같은 authKey를 두 번 보내지 않는다: 이중 호출·다시 받기·새로고침', async () => {
    mocks.subscription.setScenario('none')
    const before = starts()
    const { controller, storage } = arrive({ authKey: 'fake-ok-once' })
    assert.equal(storage.map.has(PENDING_CARD_KEY), false, '받자마자 보관한 값을 지운다')
    await Promise.all([controller.submit(), controller.submit()])
    controller.receive('success', { authKey: 'fake-ok-once', customerKey: 'agm_mock_1' }) // 뒤로 가기
    await controller.submit()
    assert.equal(starts() - before, 1)
    assert.equal(controller.state.status, 'done')
    // 새로고침: 메모리는 비었고 같은 주소로 다시 들어와도 보관한 값이 없다.
    const reloaded = createCardReturnController({ api: mocks.api, storage: () => storage })
    reloaded.receive('success', { authKey: 'fake-ok-once', customerKey: 'agm_mock_1' })
    await reloaded.submit()
    assert.equal(reloaded.state.status, 'stale')
    assert.equal(starts() - before, 1)
  })
  it('customerKey가 다르면 보내지 않는다', async () => {
    const before = starts()
    const { controller } = arrive({ authKey: 'fake-ok-m', returnedKey: 'agm_other' })
    await controller.submit()
    assert.equal(controller.state.status, 'mismatch')
    assert.equal(starts(), before)
  })
  it('실패 주소: 사유는 code로만 정하고 message 원문은 쓰지 않는다', () => {
    const storage = memoryStorage()
    savePendingCard(storage, { flow: 'start', customerKey: 'a', termsVersion: 'v' })
    const controller = createCardReturnController({ api: {}, storage: () => storage })
    controller.receive('fail', { code: 'PAY_PROCESS_CANCELED', message: '<b>악성 문구</b>' })
    const view = cardReturnView(controller.state)
    assert.equal(view.message, '카드 등록을 취소했습니다.')
    assert.deepEqual(view.action, { to: '/subscription', label: '다시 시도' })
    assert.equal(storage.map.size, 0)
  })
  it('연결이 끊긴 결과는 청구 여부를 단정하지 않는다', async () => {
    const api = { start: () => Promise.reject(new ApiError({ kind: 'network' })) }
    const { controller } = arrive({ authKey: 'fake-ok-n', api })
    await controller.submit()
    assert.equal(controller.state.status, 'unknown')
    assert.doesNotMatch(cardReturnView(controller.state).message, /청구되지/)
  })
  it('reset(로그인 종료) 뒤에는 보내지 않는다', async () => {
    const before = starts()
    const { controller } = arrive({ authKey: 'fake-ok-r' })
    controller.reset()
    await controller.submit()
    assert.equal(starts(), before)
  })

  it('카드 변경: PUT /payment-method, 거절·결과 불명은 기존 카드 유지', async () => {
    mocks.subscription.setScenario('active')
    const first = (await mocks.api.mine()).card
    for (const [authKey, status] of [['fake-issue-decline-c', 'declined'], ['fake-issue-unknown-c', 'unavailable']]) {
      const { controller } = arrive({ authKey, flow: 'change' })
      await controller.submit()
      assert.equal(controller.state.status, status)
      assert.match(cardReturnView(controller.state).message, /기존 카드/)
    }
    assert.deepEqual((await mocks.api.mine()).card, first)
    const { controller, changed } = arrive({ authKey: 'fake-ok-c', flow: 'change' })
    await controller.submit()
    assert.equal(controller.state.status, 'changed')
    assert.notDeepEqual(changed[0].card, first)
    assert.ok(mocks.requests.includes('PUT /api/v1/subscription/payment-method'))
  })
  it('시작 상태가 아니면 카드 변경은 409', async () => {
    mocks.subscription.setScenario('canceling')
    mocks.subscription.setScenario('expired')
    const { controller } = arrive({ authKey: 'fake-ok-x', flow: 'change' })
    await controller.submit()
    assert.equal(controller.state.status, 'conflict')
  })

  it('요청 본문은 계약의 필드만 보낸다', async () => {
    const sent = []
    const api = createSubscriptionApi(
      createHttpClient({
        env: mockEnv(async (url, init) => {
          sent.push([init.method.toUpperCase(), url, init.body])
          return new Response(JSON.stringify(sub()), { status: 201, headers: { 'Content-Type': 'application/json' } })
        }),
      }),
    )
    await api.start({ authKey: 'k', termsVersion: 'v' })
    await api.changeCard({ authKey: 'k2' })
    assert.deepEqual(sent, [
      ['POST', '/api/v1/subscription', '{"authKey":"k","termsVersion":"v"}'],
      ['PUT', '/api/v1/subscription/payment-method', '{"authKey":"k2"}'],
    ])
  })
  it('시작 요청의 제한 시간은 100초이고, 넘기면 network 오류다', async () => {
    const { SUBSCRIPTION_TIMEOUT_MS } = await import('../src/features/subscription/subscriptionApi.js')
    assert.equal(SUBSCRIPTION_TIMEOUT_MS, 100_000)
    const hang = createHttpClient({
      env: mockEnv((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)))),
    })
    await assert.rejects(createSubscriptionApi(hang, { timeoutMs: 5 }).start({ authKey: 'k', termsVersion: 'v' }), { kind: 'network' })
  })
})

describe('통합 확인에서 나온 문구', () => {
  const FALLBACK = '카드 등록을 마치지 못했습니다. 다시 시도해 주세요.'
  const DECLINED = '카드사에서 카드 등록을 거절했습니다. 카드를 확인하거나 다른 카드를 사용해 주세요.'
  const UNSUPPORTED = '이 카드는 등록할 수 없습니다. 다른 카드를 사용해 주세요.'

  it('등록 거절 code: 지원하지 않는 카드, 카드 거절, 모르는 코드', () => {
    assert.equal(windowFailureText('NOT_SUPPORTED_CARD_TYPE'), UNSUPPORTED)
    for (const code of [
      'REJECT_CARD_COMPANY', 'INVALID_REJECT_CARD', 'INVALID_STOPPED_CARD', 'INVALID_CARD_EXPIRATION', 'EXCEED_MAX_AUTH_COUNT',
      'NOT_AVAILABLE_PAYMENT', 'INVALID_PASSWORD',
    ]) {
      assert.equal(windowFailureText(code), DECLINED, code)
    }
    for (const code of ['SOMETHING_NEW', 'INVALID_REQUEST', 'NOT_SUPPORTED_METHOD', 'X_REJECT_CARD', null, undefined]) {
      assert.equal(windowFailureText(code), FALLBACK, String(code))
    }
  })

  it('failUrl로 돌아온 NOT_SUPPORTED_CARD_TYPE: 우리 문구만 보이고 message 쿼리는 쓰지 않는다', () => {
    const storage = memoryStorage()
    savePendingCard(storage, { flow: 'start', customerKey: 'a', termsVersion: 'v' })
    const controller = createCardReturnController({ api: {}, storage: () => storage })
    const message = '주소에 담긴 문구'
    controller.receive('fail', { code: 'NOT_SUPPORTED_CARD_TYPE', message })
    const view = cardReturnView(controller.state)
    assert.deepEqual([view.title, view.message, view.action.to], ['카드를 등록하지 못했습니다', UNSUPPORTED, '/subscription'])
    assert.doesNotMatch(JSON.stringify([view, controller.state]), new RegExp(message))
  })

  it('NOT_ACTIVE 환불 문구: PAST_DUE만 바뀌고 다른 상태·사유는 그대로다', () => {
    const generic = refundReasonText('NOT_ACTIVE', MOCK_PLAN)
    const refund = (status, reason) => subscriptionView(sub({ status, refund: { available: false, deadline: null, reason } }), MOCK_PLAN).refund
    assert.equal(refund('PAST_DUE', 'NOT_ACTIVE').reason, '이번 회차는 결제되지 않아 환불할 금액이 없습니다.')
    assert.equal(refund('ACTIVE', 'NOT_ACTIVE').reason, generic)
    assert.equal(refund('PAST_DUE', 'SOMETHING_NEW').reason, generic)
    assert.equal(refundReasonText('NOT_ACTIVE', MOCK_PLAN, 'REFUNDING'), generic)
    assert.match(generic, /잠시 뒤 다시/)
  })

  it('탈퇴 안내: 스위치 끔 / 구독 없음·종료 / 살아 있는 구독 / 상태 모름', () => {
    const notice = (mineStatus, mine, enabled = true) => withdrawalNotice({ enabled, mineStatus, mine })
    assert.equal(notice('ready', sub(), false), null)
    assert.equal(notice('idle', null, false), null)
    assert.equal(notice('ready', none()), null)
    assert.equal(notice('ready', sub({ status: 'EXPIRED', tier: 'FREE' })), null)
    for (const status of ['PENDING', 'ACTIVE', 'PAST_DUE', 'REFUNDING']) {
      assert.match(notice('ready', sub({ status })), /^Agrimate 플러스는 탈퇴와 함께 바로 끝나고.*자동으로 환불되지 않습니다.*환불을 요청/, status)
    }
    for (const mineStatus of ['idle', 'loading', 'error', 'unavailable']) {
      assert.match(notice(mineStatus, null), /^Agrimate 플러스를 구독 중이라면/, mineStatus)
    }
  })

  it('탈퇴 화면: 메일·소셜 패널의 안내 목록 아래에 두고, 스위치가 꺼져 있으면 만들지 않는다', () => {
    const view = read('src/views/profile/WithdrawalView.vue')
    assert.match(view, /env\.subscription\s*\? defineAsyncComponent/)
    assert.equal((view.match(/<template v-if="WithdrawalSubscriptionNotice" #after-notes>/g) ?? []).length, 2)
    for (const panel of ['WithdrawalPanel', 'SocialWithdrawalPanel']) {
      assert.match(read(`src/components/profile/${panel}.vue`), /<\/ul>\s*<\/section>\s*<slot name="after-notes" \/>/, panel)
    }
  })
})

describe('해지·환불·결제 내역 (개발 mock)', () => {
  let mocks
  before(async () => (mocks = await startMocks()))
  after(() => mocks.close())
  const code = (promise) => promise.then(() => 'ok', (e) => e.code)

  it('상태별 응답이 FE의 응답 검사를 통과한다', async () => {
    for (const [scenario, kind] of [
      ['none', 'none'], ['pending', 'pending'], ['active', 'active'], ['period-expired', 'active'], ['paid-usage', 'active'],
      ['canceling', 'canceling'], ['past-due', 'past-due'], ['refunding', 'refunding'], ['expired', 'expired'],
    ]) {
      mocks.subscription.setScenario(scenario)
      assert.equal(subscriptionView(await mocks.api.mine(), await mocks.api.plan()).kind, kind, scenario)
      await mocks.api.payments()
    }
    mocks.subscription.setScenario('off')
    assert.equal(await code(mocks.api.plan()), 'SUBSCRIPTION_UNAVAILABLE')
  })
  it('해지 예약 → 해지 취소, 결제 실패에서 해지하면 바로 종료', async () => {
    mocks.subscription.setScenario('active')
    assert.equal((await mocks.api.cancel()).cancelScheduled, true)
    assert.equal((await mocks.api.resume()).cancelScheduled, false)
    mocks.subscription.setScenario('past-due')
    assert.equal((await mocks.api.cancel()).status, 'EXPIRED')
  })
  it('환불: 200 종료, 사유별 409, 결과 불명 202', async () => {
    mocks.subscription.setScenario('active')
    assert.equal((await mocks.api.refund()).status, 'EXPIRED')
    assert.equal((await mocks.api.payments())[0].status, 'REFUNDED')
    mocks.subscription.setScenario('period-expired')
    assert.equal(await code(mocks.api.refund()), 'SUBSCRIPTION_REFUND_PERIOD_EXPIRED')
    mocks.subscription.setScenario('paid-usage')
    assert.equal(await code(mocks.api.refund()), 'SUBSCRIPTION_REFUND_PAID_USAGE')
    for (const [prefix, expected] of [['fake-refund-unknown', 'REFUNDING'], ['fake-refund-decline', 'SUBSCRIPTION_REFUND_DECLINED']]) {
      mocks.subscription.setScenario('none')
      await mocks.api.start({ authKey: `${prefix}-1`, termsVersion: MOCK_PLAN.termsVersion })
      assert.equal(await mocks.api.refund().then((s) => s.status, (e) => e.code), expected)
    }
  })
  it('결제 내역: 최신순, 상태 문구', async () => {
    mocks.subscription.setScenario('past-due')
    const rows = paymentRows(await mocks.api.payments())
    assert.deepEqual(rows.map((r) => [r.title, r.status, r.failed]), [['2회차 · 990원', '결제 실패', true], ['1회차 · 990원', '결제 완료', false]])
    const [refunded] = paymentRows([
      { sequence: 1, amount: 990, status: 'REFUNDED', requestedAt: '2026-12-01T09:00:00+09:00', approvedAt: '2026-12-01T09:00:00+09:00', refundedAt: '2026-12-02T09:00:00+09:00' },
    ])
    assert.equal(refunded.detail, '결제 2026년 12월 1일 09:00 · 환불 2026년 12월 2일 09:00')
  })
  it('AI 하루 한도는 /ai/usage의 dailyLimit(등급별)을 따른다', async () => {
    mocks.subscription.setScenario('none')
    assert.equal((await mocks.ai.usage()).chat.dailyLimit, 30)
    mocks.subscription.setScenario('active')
    const plus = await mocks.ai.usage()
    assert.deepEqual([plus.chat.dailyLimit, plus.photo.dailyLimit, plus.chat.remaining], [100, 30, 100])
    assert.match(read('src/components/ai/AiChat.vue'), /\$\{p\.remaining\}\/\$\{p\.dailyLimit\}회/)
  })
  it('오류 코드 문구는 errorPresentation에서 나온다', async () => {
    mocks.subscription.setScenario('paid-usage')
    const error = await mocks.api.refund().catch((e) => e)
    const info = describeApiError(error)
    assert.equal(info.title, '환불할 수 없습니다')
    assert.doesNotMatch(info.message, /mock-internal/)
  })
})

describe('AI 안내와 진입점의 조건', () => {
  it('한도 소진 카드의 플러스 안내는 무료 회원에게만', () => {
    assert.equal(aiPlusOffer(MOCK_PLAN, none()), 'Agrimate 플러스는 하루 질문 100회, 사진 30회까지 쓸 수 있어요.')
    assert.ok(aiPlusOffer(MOCK_PLAN, sub({ status: 'EXPIRED', tier: 'FREE' })))
    for (const mine of [sub(), sub({ status: 'PAST_DUE' }), sub({ status: 'PENDING', tier: 'FREE' }), sub({ status: 'REFUNDING', tier: 'FREE' }), null]) {
      assert.equal(aiPlusOffer(MOCK_PLAN, mine), null, mine?.status ?? '모름')
    }
    assert.equal(aiPlusOffer(null, none()), null)
  })
  it('비로그인 안내의 숫자는 /plan의 무료 한도, 모르면 숫자가 없다', () => {
    assert.match(aiLoginMessage(MOCK_PLAN), /하루 질문 30회, 사진 10회까지/)
    assert.doesNotMatch(aiLoginMessage(null), /\d/)
  })
  it('진입점: 꺼짐·요금제 503·확인 전에는 없다', () => {
    for (const planStatus of ['idle', 'loading', 'unavailable', 'error']) assert.equal(subscriptionEntry({ enabled: true, planStatus }), null)
    assert.equal(subscriptionEntry({ enabled: false, planStatus: 'ready', tier: 'PLUS' }), null)
    assert.deepEqual(subscriptionEntry({ enabled: true, planStatus: 'ready', status: 'NONE', tier: 'FREE' }), { label: 'Agrimate 플러스', to: '/subscription', plus: false })
    assert.deepEqual(subscriptionEntry({ enabled: true, planStatus: 'ready', status: 'ACTIVE', tier: 'PLUS' }), { label: '구독 관리', to: '/subscription/manage', plus: true })
    assert.equal(subscriptionEntry({ enabled: true, planStatus: 'ready', status: 'REFUNDING', tier: 'FREE' }).label, '구독 관리')
  })
})

/* ---------- 스위치 (Vite SSR) ---------- */

function stubBrowser() {
  const location = { pathname: '/', search: '', hash: '', protocol: 'http:', host: 'localhost', origin: 'http://localhost' }
  const history = { state: null, length: 1, replaceState(state) { this.state = state }, pushState(state) { this.state = state }, go() {} }
  const window = Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0 })
  const document = Object.assign(new EventTarget(), { querySelector: () => null, createElement: () => ({}), createElementNS: () => ({}), title: '' })
  Object.assign(globalThis, { window, document, location, history })
  return () => {
    for (const key of ['window', 'document', 'location', 'history']) delete globalThis[key]
  }
}

const STUB = '\0test-subscription-session'
const stubPlugin = {
  name: 'test-subscription-session',
  enforce: 'pre',
  resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
  load: (id) =>
    id === STUB
      ? `const state = () => ({ status: globalThis.__subAuth ?? 'anonymous', busy: null, notice: null })
         const listeners = (globalThis.__subListeners ??= new Set())
         export const authSession = { getState: state, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) }
         export const authInterceptors = (instance) => instance.interceptors.request.use((config) => (config.headers.Authorization = 'Bearer t', config))`
      : null,
}

async function withVite(env, run) {
  Object.assign(process.env, env)
  const vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [stubPlugin],
  })
  try {
    await run(vite)
  } finally {
    await vite.close()
    for (const key of Object.keys(env)) delete process.env[key]
    delete globalThis.__subAuth
    delete globalThis.__subListeners
  }
}

/** 스텁 세션의 상태를 바꾸고 구독자에게 알린다. */
function setSession(status) {
  globalThis.__subAuth = status
  for (const listener of globalThis.__subListeners ?? []) listener({ status, busy: null, notice: null })
}

/** 컴포넌트의 setup과 생명 주기만 마운트한다(템플릿은 그리지 않는다). prepare는 마운트 전에 저장소를 준비한다. */
async function mountComponent(vite, path, prepare = async () => {}) {
  const [{ createRenderer }, { createRouter, createMemoryHistory }, { default: View }] = await Promise.all([
    import('vue'),
    import('vue-router'),
    vite.ssrLoadModule(path),
  ])
  const noop = () => {}
  const node = () => ({})
  const app = createRenderer({
    createElement: node, createText: node, createComment: node, insert: noop, remove: noop, patchProp: noop,
    setText: noop, setElementText: noop, parentNode: () => null, nextSibling: () => null,
  }).createApp({ ...View, ssrRender: undefined, render: () => null })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push('/')
  const pinia = createPinia()
  app.use(pinia).use(router)
  app.provide(Symbol.for('v-scx'), {})
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.config.warnHandler = noop
  setActivePinia(pinia)
  await prepare(pinia)
  const screen = app.mount({}).$.setupState
  return {
    screen,
    errors,
    unmount() {
      app.unmount()
      disposePinia(pinia)
    },
  }
}
const mountScreen = (vite, name) => mountComponent(vite, `/src/views/subscription/${name}.vue`)
const until = async (check) => {
  for (let i = 0; i < 400 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(check(), '기다린 상태가 되지 않았습니다')
}
const settleRequests = () => new Promise((resolve) => setTimeout(resolve, 50))

async function render(vite, componentPath, { pinia = createPinia() } = {}) {
  const [{ default: component }, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    vite.ssrLoadModule(componentPath),
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push('/')
  return renderToString(createSSRApp(component).use(pinia).use(router))
}

const PATHS = ['/subscription', '/subscription/manage', '/subscription/card/success', '/subscription/card/fail', '/dev/subscription/fake-card']
const OLD_LOGIN = 'AI 농사 도우미는 회원만 쓸 수 있어요. 로그인하면 하루 질문 30회, 사진 10회까지 이용할 수 있어요.'

describe('계정 메뉴: 출하 지켜보기·구독 스위치의 네 경우', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  const BASE = ['profile', 'notifications', 'logout']
  for (const [watch, subscription, keys] of [
    [false, false, BASE],
    [true, false, ['profile', 'watch', 'notifications', 'logout']],
    [false, true, ['profile', 'notifications', 'subscription', 'logout']],
    [true, true, ['profile', 'watch', 'notifications', 'subscription', 'logout']],
  ]) {
    it(`출하 지켜보기 ${watch ? '켜짐' : '꺼짐'} · 구독 ${subscription ? '켜짐' : '꺼짐'} → ${keys.join(', ')}`, async () => {
      const mocks = await startMocks()
      const switches = { VITE_API_BASE_URL: mocks.baseUrl }
      if (watch) switches.VITE_SHIPMENT_WATCH = 'true'
      if (subscription) switches.VITE_SUBSCRIPTION = 'true'
      try {
        await withVite(switches, async (vite) => {
          globalThis.__subAuth = 'authenticated'
          // 헤더의 메뉴 컴포넌트가 스위치를 읽어 만드는 항목을 그대로 본다. 요금제 확인은 App.vue가 하므로 여기서는 직접 한다.
          const menu = await mountComponent(vite, '/src/components/account/AccountMenu.vue', async (pinia) => {
            if (!subscription) return
            const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
            await useSubscriptionStore(pinia).loadPlan()
          })
          assert.deepEqual(menu.screen.items.map((item) => item.key), keys)
          assert.deepEqual(menu.errors, [])
          if (!subscription) assert.ok(!mocks.requests.some((r) => r.includes('/subscription')), '꺼져 있으면 구독 요청이 없다')
          menu.unmount()
        })
      } finally {
        mocks.close()
      }
    })
  }
})

describe('VITE_SUBSCRIPTION 스위치', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  for (const [value, enabled] of [[undefined, false], ['', false], ['1', false], ['false', false], [' TRUE ', true]]) {
    it(`${JSON.stringify(value)} → ${enabled ? '켜짐' : '꺼짐(경로 404)'}`, () =>
      withVite(value === undefined ? {} : { VITE_SUBSCRIPTION: value }, async (vite) => {
        const { env } = await vite.ssrLoadModule('/src/config/env.js')
        assert.equal(env.subscription, enabled)
        const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
        for (const path of PATHS) assert.equal(router.resolve(path).name !== 'not-found', enabled, path)
        if (!enabled) return
        assert.equal(router.resolve('/subscription/manage').meta.requiresAuth, true)
        // SCRUM-153: 요금제 안내는 비로그인으로도 볼 수 있다.
        assert.notEqual(router.resolve('/subscription').meta.requiresAuth, true)
      }))
  }

  it('꺼짐: AI 비로그인 문구가 그대로이고 구독 안내가 없다. 계정 메뉴도 그대로다', () =>
    withVite({}, async (vite) => {
      const html = await render(vite, '/src/components/ai/AiChat.vue')
      assert.ok(html.includes(OLD_LOGIN))
      assert.doesNotMatch(html, /플러스|ai-past-due/)
      const { accountMenuItems } = await vite.ssrLoadModule('/src/features/account/accountMenu.js')
      assert.deepEqual(accountMenuItems({}).map((i) => i.key), ['profile', 'notifications', 'logout'])
      assert.deepEqual(accountMenuItems({ subscription: { label: '구독 관리', to: '/subscription/manage' } }).map((i) => i.key), ['profile', 'notifications', 'subscription', 'logout'])
    }))
  it('꺼짐: 화면은 구독 저장소·컴포넌트를 만들지 않는다', () => {
    assert.match(read('src/components/ai/AiChat.vue'), /env\.subscription \? useSubscriptionStore\(\) : null/)
    assert.match(read('src/components/account/AccountMenu.vue'), /env\.subscription \? useSubscriptionStore\(\) : null/)
    assert.match(read('src/App.vue'), /env\.subscription \? useSubscriptionStore\(\) : null/)
    assert.match(read('src/components/profile/MyProfilePanel.vue'), /env\.subscription \? defineAsyncComponent/)
  })
  it('켜짐: 요금제를 받기 전의 비로그인 안내에는 숫자가 없다', () =>
    withVite({ VITE_SUBSCRIPTION: 'true' }, async (vite) => {
      const html = await render(vite, '/src/components/ai/AiChat.vue')
      assert.ok(html.includes(aiLoginMessage(null)))
      assert.ok(!html.includes(OLD_LOGIN))
    }))

  it('켜짐: 안내·관리 화면이 상태에 맞게 그려진다', async () => {
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl, VITE_TOSS_CLIENT_KEY: 'test_gck_widget' }, async (vite) => {
        globalThis.__subAuth = 'authenticated'
        const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
        async function screen(path, scenario) {
          mocks.subscription.setScenario(scenario)
          const pinia = createPinia()
          setActivePinia(pinia)
          const store = useSubscriptionStore(pinia)
          await Promise.all([store.loadPlan(), store.loadMine()])
          const html = await render(vite, `/src/views/subscription/${path}.vue`, { pinia })
          disposePinia(pinia)
          return html
        }

        const offer = await screen('SubscriptionPlanView', 'none')
        for (const text of [TEST_PAYMENT_NOTICE, '월 990원', '100회', '이용 조건', '테스트용 클라이언트 키(test_ck_)만']) {
          assert.ok(offer.includes(text), text)
        }
        assert.doesNotMatch(offer, /구독 시작<\/button>/, '테스트 키가 아니면 시작 버튼이 없다')

        const pending = await screen('SubscriptionPlanView', 'pending')
        assert.ok(pending.includes('결제를 확인하고 있습니다'))
        assert.doesNotMatch(pending, /월 990원|type="checkbox"|구독 시작/)

        assert.ok((await screen('SubscriptionPlanView', 'active')).includes('이미 구독 중입니다'))
        assert.ok((await screen('SubscriptionPlanView', 'off')).includes('지금은 이용할 수 없습니다'))

        const active = await screen('SubscriptionManageView', 'active')
        for (const text of ['이용 중', '다음 결제', '신한 ····789*', '구독 해지', '환불 요청']) assert.ok(active.includes(text), text)
        const used = await screen('SubscriptionManageView', 'paid-usage')
        assert.ok(used.includes('플러스 횟수를 사용해 환불할 수 없습니다'))
        assert.doesNotMatch(used, />환불 요청<\/button>/)
        assert.ok((await screen('SubscriptionManageView', 'off')).includes('지금은 이용할 수 없습니다'))
      })
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl }, async (vite) => {
        globalThis.__subAuth = 'authenticated'
        mocks.subscription.setScenario('none')
        const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
        const pinia = createPinia()
        setActivePinia(pinia)
        const store = useSubscriptionStore(pinia)
        await Promise.all([store.loadPlan(), store.loadMine()])
        const html = await render(vite, '/src/views/subscription/SubscriptionPlanView.vue', { pinia })
        assert.match(html, /<button type="submit" class="button button--block" disabled>카드 등록하고 구독 시작<\/button>/, '동의 전에는 잠겨 있다')
        mocks.subscription.setScenario('off')
        await store.loadPlan()
        assert.equal(store.planStatus, 'unavailable')
        disposePinia(pinia)
      })
    } finally {
      mocks.close()
    }
  })

  it('켜짐: 탈퇴 안내는 상태에 맞게 그려진다', async () => {
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl }, async (vite) => {
        globalThis.__subAuth = 'authenticated'
        const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
        for (const [scenario, expected] of [
          [null, /구독 중이라면/],
          ['none', null],
          ['active', /플러스는 탈퇴와 함께/],
          ['off', /구독 중이라면/],
        ]) {
          const pinia = createPinia()
          setActivePinia(pinia)
          if (scenario) {
            mocks.subscription.setScenario(scenario)
            await useSubscriptionStore(pinia).loadMine()
          }
          const html = await render(vite, '/src/components/subscription/WithdrawalSubscriptionNotice.vue', { pinia })
          if (expected) {
            assert.match(html, expected, String(scenario))
            assert.match(html, /href="\/subscription\/manage"/)
          } else assert.doesNotMatch(html, /withdrawal-plus|플러스/, scenario)
          disposePinia(pinia)
        }
      })
    } finally {
      mocks.close()
    }
  })

  it('화면 원문: 해지·환불은 확인 창을 거치고 처리 중에는 버튼을 잠근다. 주소의 authKey는 먼저 지운다', () => {
    const manage = read('src/views/subscription/SubscriptionManageView.vue')
    assert.match(manage, /전액 환불되고 플러스가 바로 끝납니다/)
    assert.match(manage, /<ConfirmDialog/)
    assert.equal((manage.match(/:disabled="busy !== null"/g) ?? []).length, 5)
    const returned = read('src/views/subscription/SubscriptionReturnView.vue')
    assert.match(returned, /await router\.replace\(\{ path: route\.path \}\)\s*cardReturn\.receive/)
    assert.match(returned, /router\.replace\(loginLocation\(route\.path\)\)/)
    assert.match(returned, /aria-live="polite"/)
  })

  it('테스트 결제 안내: 요금제·구독 관리·카드 등록 복귀 화면에 한 번씩 보인다', async () => {
    assert.equal(TEST_PAYMENT_NOTICE, '지금은 테스트 결제로 운영합니다. 카드를 등록해도 실제로 청구되지 않습니다.')
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl }, async (vite) => {
        globalThis.__subAuth = 'authenticated'
        const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
        const once = (html, name) => assert.equal(html.split(TEST_PAYMENT_NOTICE).length - 1, 1, name)
        for (const [name, scenario] of [
          ['SubscriptionPlanView', 'none'],
          ['SubscriptionManageView', 'active'],
        ]) {
          mocks.subscription.setScenario(scenario)
          const pinia = createPinia()
          setActivePinia(pinia)
          const store = useSubscriptionStore(pinia)
          await Promise.all([store.loadPlan(), store.loadMine()])
          const html = await render(vite, `/src/views/subscription/${name}.vue`, { pinia })
          once(html, name)
          // 동의·카드 등록 버튼보다 위에 있다.
          if (name === 'SubscriptionPlanView') {
            assert.ok(html.indexOf(TEST_PAYMENT_NOTICE) < html.indexOf('type="checkbox"'))
            const stored = termsSummary(MOCK_PLAN).at(-1)
            assert.ok(html.includes(stored) && html.indexOf(stored) < html.indexOf('type="checkbox"'), '저장 정보 안내는 동의 위에 있다')
          }
          disposePinia(pinia)
        }
        once(await render(vite, '/src/views/subscription/SubscriptionReturnView.vue'), 'SubscriptionReturnView')
      })
    } finally {
      mocks.close()
    }
  })

  it('테스트 결제 안내: 문구는 상수 한 곳에 있고, 구독 화면 밖에서는 쓰지 않는다', () => {
    const users = readdirSync(new URL('../src', import.meta.url), { recursive: true })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => /\.(vue|js)$/.test(path) && /TEST_PAYMENT_NOTICE|테스트 결제로 운영/.test(read(`src/${path}`)))
    // 세 화면은 스위치가 켜졌을 때만 등록되는 경로다(위의 스위치 검사). 꺼져 있으면 어디에도 늘지 않는다.
    assert.deepEqual(users.sort(), [
      'features/subscription/subscriptionContract.js',
      'views/subscription/SubscriptionManageView.vue',
      'views/subscription/SubscriptionPlanView.vue',
      'views/subscription/SubscriptionReturnView.vue',
    ])
  })

  it('구독 화면의 스타일이 쓰는 색·크기 변수는 모두 base.css에 있다', () => {
    const defined = new Set([...read('src/styles/base.css').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]))
    const used = [...read('src/styles/subscription.css').matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1])
    assert.ok(used.length > 0)
    assert.deepEqual([...new Set(used.filter((name) => !defined.has(name)))], [])
  })
  it('구독 경로는 Vercel SPA fallback을 받는다', () => {
    const matcher = spaRewriteMatcher(readVercelConfig(new URL('..', import.meta.url)))
    for (const path of PATHS.slice(0, 4)) assert.equal(resolveVercelRequest(path, { files: new Set(['/index.html']), matcher }).kind, 'spa', path)
  })

  it('문서: README·.env.example이 스위치와 기본 꺼짐, 테스트 키를 적는다', () => {
    assert.match(read('README.md'), /\| `VITE_SUBSCRIPTION` \| 비어 있음\(꺼짐\)/)
    assert.match(read('README.md'), /\| `VITE_TOSS_CLIENT_KEY` \|/)
    assert.match(read('.env.example'), /# VITE_SUBSCRIPTION=true/)
    assert.match(read('.env.example'), /# VITE_TOSS_CLIENT_KEY=/)
  })
})

describe('비로그인 요금제 화면 (SCRUM-153)', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  async function withScreens(run) {
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl }, (vite) => run(vite, mocks))
    } finally {
      mocks.close()
    }
  }

  it('(가) 비로그인 가드는 /subscription을 통과시키고 /subscription/manage는 로그인으로 보낸다', () =>
    withScreens(async (vite) => {
      const { decideRouteAccess } = await vite.ssrLoadModule('/src/auth/routeGuard.js')
      const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
      for (const status of ['anonymous', 'initializing']) {
        assert.deepEqual(decideRouteAccess(router.resolve('/subscription'), { status, notice: null }), { action: 'allow' }, status)
      }
      const manage = decideRouteAccess(router.resolve('/subscription/manage'), { status: 'anonymous', notice: null })
      assert.equal(manage.action, 'redirect')
      assert.equal(manage.to.query.redirect, '/subscription/manage')
    }))

  it('(나)(다) 요금제는 보이고 내 구독 요청은 없고, 시작 영역 대신 로그인 단추가 /subscription으로 돌아온다', () =>
    withScreens(async (vite, mocks) => {
      globalThis.__subAuth = 'anonymous'
      mocks.requests.length = 0
      const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useSubscriptionStore(pinia)
      await Promise.all([store.loadPlan(), store.loadMine()])
      const html = await render(vite, '/src/views/subscription/SubscriptionPlanView.vue', { pinia })
      disposePinia(pinia)
      for (const text of [TEST_PAYMENT_NOTICE, '월 990원', '이용 조건', '로그인하고 시작하기', 'href="/login?redirect=/subscription"']) assert.ok(html.includes(text), text)
      assert.doesNotMatch(html, /type="checkbox"|카드 등록하고 구독 시작|이미 구독 중|sub-pending/)
      assert.deepEqual(mocks.requests.filter((r) => r === 'GET /api/v1/subscription'), [], '내 구독(401) 요청 없음')
      assert.equal(mocks.requests.filter((r) => r === 'GET /api/v1/subscription/plan').length, 1)
    }))

  it('화면이 마운트되면 비로그인은 요금제만 받고, 로그인이 확인되면 내 구독을 받는다', () =>
    withScreens(async (vite, mocks) => {
      globalThis.__subAuth = 'anonymous'
      mocks.requests.length = 0
      const view = await mountScreen(vite, 'SubscriptionPlanView')
      await settleRequests()
      assert.deepEqual(mocks.requests, ['GET /api/v1/subscription/plan'])
      assert.equal(view.screen.loading, false)
      setSession('authenticated')
      await until(() => view.screen.mine)
      assert.equal(mocks.requests.filter((r) => r === 'GET /api/v1/subscription').length, 1)
      setSession('anonymous')
      await settleRequests()
      assert.equal(view.screen.mine, null)
      assert.deepEqual(view.errors, [])
      view.unmount()
    }))

  it('AI 비로그인 카드: 스위치가 켜지면 요금제 보기 링크가 있고, 꺼지면 없다', async () => {
    const mocks = await startMocks()
    try {
      for (const [env, shown] of [[{ VITE_SUBSCRIPTION: 'true' }, true], [{}, false]]) {
        await withVite({ ...env, VITE_API_BASE_URL: mocks.baseUrl }, async (vite) => {
          globalThis.__subAuth = 'anonymous'
          const html = await render(vite, '/src/components/ai/AiChat.vue')
          assert.equal(html.includes('data-testid="ai-plus-preview"'), shown)
          assert.ok(html.includes('로그인 하러 가기'))
        })
      }
    } finally {
      mocks.close()
    }
  })
})

describe('결제 내역 키·기간이 지난 구독·요청 제한', () => {
  const pay = (sequence, status, at) => ({ sequence, amount: 990, status, requestedAt: at, approvedAt: status === 'FAILED' ? null : at, refundedAt: null })

  it('결제 내역의 키: 같은 회차의 실패 2건과 다시 구독한 1회차가 섞여도 모두 다르다', () => {
    const rows = paymentRows([
      pay(1, 'SUCCEEDED', '2026-12-10T09:00:00+09:00'), // 다시 구독
      pay(2, 'FAILED', '2026-11-02T09:00:00+09:00'),
      pay(2, 'FAILED', '2026-11-02T09:00:00+09:00'), // 요청 시각까지 같아도
      pay(1, 'SUCCEEDED', '2026-10-01T09:00:00+09:00'),
    ])
    assert.equal(new Set(rows.map((r) => r.key)).size, 4)
    assert.deepEqual(rows.map((r) => r.title), ['1회차 · 990원', '2회차 · 990원', '2회차 · 990원', '1회차 · 990원'])
  })

  it('개발 mock: 같은 회차의 실패 여러 건, 다시 구독하면 1회차부터', async () => {
    const mocks = await startMocks()
    try {
      mocks.subscription.setScenario('lapsed')
      const lapsed = paymentRows(await mocks.api.payments())
      assert.deepEqual(lapsed.map((r) => r.title[0]), ['2', '2', '1', '1'])
      assert.equal(new Set(lapsed.map((r) => r.key)).size, 4)
      mocks.subscription.setScenario('expired')
      await mocks.api.start({ authKey: 'fake-ok-again', termsVersion: MOCK_PLAN.termsVersion })
      const again = await mocks.api.payments()
      assert.deepEqual(again.map((p) => p.sequence), [1, 1])
      assert.equal(new Set(paymentRows(again).map((r) => r.key)).size, 2)
    } finally {
      mocks.close()
    }
  })

  it('lapsed + 해지 예약 아님: 다음 시도 시각, 해지·카드 변경·다시 확인. 환불은 없다', () => {
    const v = subscriptionView(sub({ tier: 'FREE', nextBillingAt: '2026-12-15T10:00:00+09:00' }), MOCK_PLAN)
    assert.equal(v.title, '이용 기간이 지났습니다')
    assert.equal(v.description, '결제를 다시 시도하고 있습니다. 다음 시도는 2026년 12월 15일 10:00입니다. 결제되면 그때부터 한 달 동안 이용할 수 있습니다.')
    assert.equal(v.cancelDialog, '지금 해지하면 더 결제하지 않고 구독이 끝납니다.')
    assert.deepEqual([v.actions.cancel, v.actions.changeCard, v.actions.recheck, v.actions.resume], [true, true, true, false])
    assert.equal(v.refund, null)
    const unknown = subscriptionView(sub({ tier: 'FREE', nextBillingAt: null }), MOCK_PLAN)
    assert.equal(unknown.description, '결제를 다시 시도하고 있습니다. 결제되면 그때부터 한 달 동안 이용할 수 있습니다.')
  })

  it('lapsed + 해지 예약: 다시 확인만', () => {
    const v = subscriptionView(sub({ tier: 'FREE', cancelScheduled: true, nextBillingAt: null }), MOCK_PLAN)
    assert.deepEqual([v.kind, v.title, v.description], ['lapsed', '이용 기간이 끝났습니다', '더 결제되지 않으며 곧 구독이 종료 처리됩니다.'])
    assert.deepEqual(Object.keys(v.actions).filter((k) => v.actions[k]), ['recheck'])
    assert.deepEqual([v.refund, v.cancelDialog, v.nextPayment], [null, null, null])
  })

  it('429 TOO_MANY_REQUESTS: 시작·카드 변경의 복귀 화면은 청구되지 않았다고 알린다', async () => {
    const problem = { type: 'about:blank', title: 'x', status: 429, detail: 'x', code: 'TOO_MANY_REQUESTS' }
    const api = createSubscriptionApi(
      createHttpClient({
        env: mockEnv(async () => new Response(JSON.stringify(problem), { status: 429, headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '30' } })),
      }),
    )
    for (const [flow, message, to] of [
      ['start', '청구되지 않았습니다. 잠시 뒤 카드 등록부터 다시 해 주세요.', '/subscription'],
      ['change', '기존 카드를 그대로 사용합니다. 잠시 뒤 카드 등록부터 다시 해 주세요.', '/subscription/manage'],
    ]) {
      const storage = memoryStorage()
      savePendingCard(storage, { flow, customerKey: 'a', termsVersion: flow === 'start' ? 'v' : null })
      const controller = createCardReturnController({ api, storage: () => storage })
      controller.receive('success', { authKey: `k-${flow}`, customerKey: 'a' })
      await controller.submit()
      assert.equal(controller.state.status, 'limited')
      const view = cardReturnView(controller.state)
      assert.deepEqual([view.title, view.message, view.action.to], ['요청이 너무 많습니다', message, to])
    }
  })
})

describe('화면이 뜬 뒤에 확인되는 로그인과 lapsed 화면 (Vite SSR)', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  async function withScreens(run) {
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl }, (vite) => run(vite, mocks))
    } finally {
      mocks.close()
    }
  }
  const count = (mocks, path) => mocks.requests.filter((r) => r === `GET /api/v1/subscription${path}`).length

  for (const initial of ['initializing', 'anonymous']) {
    it(`${initial}로 화면이 뜬 뒤 로그인이 확인되면 내 구독·결제 내역을 받는다`, () =>
      withScreens(async (vite, mocks) => {
        mocks.subscription.setScenario('active')
        for (const name of ['SubscriptionPlanView', 'SubscriptionManageView']) {
          globalThis.__subAuth = initial
          mocks.requests.length = 0
          const view = await mountScreen(vite, name)
          await settleRequests()
          assert.deepEqual([count(mocks, ''), count(mocks, '/payments')], [0, 0], `${name}: 확인 전에는 회원 요청이 없다`)
          setSession('authenticated')
          const manage = name === 'SubscriptionManageView'
          await until(() => (manage ? view.screen.view && view.screen.rows.length : view.screen.mine))
          assert.deepEqual([count(mocks, ''), count(mocks, '/payments')], [1, manage ? 1 : 0], name)
          if (manage) {
            setSession('anonymous')
            await settleRequests()
            assert.deepEqual([view.screen.view, view.screen.payments], [null, null], '로그인이 끝나면 비운다')
          } else assert.equal(view.screen.loading, false)
          assert.deepEqual(view.errors, [])
          view.unmount()
        }
      }))
  }

  it('lapsed 관리 화면에서 해지하면 해지 예약 화면이 되고, 해지 취소는 409다', () =>
    withScreens(async (vite, mocks) => {
      mocks.subscription.setScenario('lapsed')
      globalThis.__subAuth = 'authenticated'
      const view = await mountScreen(vite, 'SubscriptionManageView')
      await until(() => view.screen.view)
      assert.equal(view.screen.view.actions.cancel, true)
      view.screen.ask('cancel', { currentTarget: {} })
      assert.equal(view.screen.dialogMessage, '지금 해지하면 더 결제하지 않고 구독이 끝납니다.')
      await view.screen.confirm()
      assert.equal(view.screen.message, '해지했습니다. 더 결제되지 않습니다.')
      assert.equal(view.screen.view.title, '이용 기간이 끝났습니다')
      assert.equal(view.screen.view.actions.resume, false)
      await assert.rejects(mocks.api.resume(), { code: 'SUBSCRIPTION_STATE_CONFLICT' })
      assert.deepEqual(view.errors, [])
      view.unmount()
    }))

  it('lapsed 두 경우의 관리 화면에 나오는 버튼', () =>
    withScreens(async (vite, mocks) => {
      globalThis.__subAuth = 'authenticated'
      const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
      async function screen(scenario) {
        mocks.subscription.setScenario(scenario)
        const pinia = createPinia()
        setActivePinia(pinia)
        const store = useSubscriptionStore(pinia)
        await Promise.all([store.loadPlan(), store.loadMine()])
        const html = await render(vite, '/src/views/subscription/SubscriptionManageView.vue', { pinia })
        disposePinia(pinia)
        return html
      }
      const retrying = await screen('lapsed')
      for (const text of ['이용 기간이 지났습니다', '다음 시도는', '구독 해지', '카드 변경', '상태 다시 확인']) assert.ok(retrying.includes(text), text)
      assert.doesNotMatch(retrying, /해지 취소|환불 요청|data-testid="sub-refund"/)
      const canceling = await screen('lapsed-canceling')
      for (const text of ['이용 기간이 끝났습니다', '상태 다시 확인']) assert.ok(canceling.includes(text), text)
      assert.doesNotMatch(canceling, /구독 해지|해지 취소|카드 변경<|환불 요청|data-testid="sub-refund"/)
    }))
})

/* ---------- v5.1 구독 시안 (SCRUM-140): 모양만 바꿨다. 버튼 배치 규칙, 내용 유지·스켈레톤, 꺼짐 동작 ---------- */

describe('v5.1 구독 시안 (SCRUM-140)', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  async function withManage(run) {
    const mocks = await startMocks()
    try {
      await withVite({ VITE_SUBSCRIPTION: 'true', VITE_API_BASE_URL: mocks.baseUrl, VITE_TOSS_CLIENT_KEY: 'test_ck_layout' }, async (vite) => {
        globalThis.__subAuth = 'authenticated'
        const { useSubscriptionStore } = await vite.ssrLoadModule('/src/stores/subscription.js')
        async function open(scenario) {
          mocks.subscription.setScenario(scenario)
          const pinia = createPinia()
          setActivePinia(pinia)
          const store = useSubscriptionStore(pinia)
          await Promise.all([store.loadPlan(), store.loadMine()])
          return { pinia, store }
        }
        await run({ vite, mocks, open })
      })
    } finally {
      mocks.close()
    }
  }
  /** 상태 카드 안의 버튼을 보이는 순서대로: [글, 모양] */
  const stateButtons = (html) =>
    [...html.slice(html.indexOf('sub-card--state'), html.indexOf('sub-card--payments')).matchAll(/<(button|a)\b([^>]*class="[^"]*\bbutton\b[^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => [
      m[3].trim(),
      /button--danger/.test(m[2]) ? 'danger' : /sub-button--plain/.test(m[2]) ? 'outline' : 'primary',
    ])

  const card = ['카드 변경', 'outline']
  const cancel = ['구독 해지', 'outline']
  const refund = ['환불 요청', 'danger']
  const recheck = ['상태 다시 확인', 'outline']
  const restart = ['Agrimate 플러스 보기', 'primary']
  for (const [scenario, expected, stacked] of [
    ['active', [card, cancel, refund], false],
    ['period-expired', [card, cancel], false],
    ['canceling', [['해지 취소', 'primary'], card], false],
    ['past-due', [['카드 변경', 'primary'], cancel], true],
    ['lapsed', [card, cancel, recheck], false],
    ['lapsed-canceling', [recheck], false],
    ['pending', [recheck], false],
    ['refunding', [recheck], false],
    ['expired', [restart], false],
    ['none', [restart], false],
  ]) {
    it(`상태 카드의 버튼 배치: ${scenario}`, () =>
      withManage(async ({ vite, open }) => {
        const { pinia } = await open(scenario)
        const html = await render(vite, '/src/views/subscription/SubscriptionManageView.vue', { pinia })
        assert.deepEqual(stateButtons(html), expected)
        assert.equal(html.includes('sub-actions__pair--stack'), stacked, '결제 실패만 위아래로 둔다')
        disposePinia(pinia)
      }))
  }

  it('다시 불러오는 동안 상태 카드는 그대로이고 스켈레톤으로 바꾸지 않는다', () =>
    withManage(async ({ vite, open }) => {
      const { pinia, store } = await open('active')
      const reloading = store.loadMine() // 응답 전
      const html = await render(vite, '/src/views/subscription/SubscriptionManageView.vue', { pinia })
      assert.match(html, /data-sub-kind="active"/)
      assert.doesNotMatch(html, /skeleton-block--sub-manage/)
      await reloading
      disposePinia(pinia)
    }))

  it('첫 진입은 카드 모양 스켈레톤이고, 읽어 주는 문장은 그대로다', () =>
    withVite({ VITE_SUBSCRIPTION: 'true' }, async (vite) => {
      globalThis.__subAuth = 'authenticated'
      for (const [name, variant, label] of [
        ['SubscriptionPlanView', 'sub-plan', '요금제를 불러오는 중입니다…'],
        ['SubscriptionManageView', 'sub-manage', '구독 정보를 불러오는 중입니다…'],
      ]) {
        const html = await render(vite, `/src/views/subscription/${name}.vue`)
        assert.match(html, new RegExp(`skeleton-block--${variant} is-waiting`), name)
        assert.ok(html.includes(`<span class="visually-hidden">${label}</span>`), name)
      }
      // base.css는 막대를 기본으로 숨기므로 구독 변형이 다시 보여야 한다.
      assert.match(read('src/styles/subscription.css'), /:is\(\.skeleton-block--sub-plan, \.skeleton-block--sub-manage, \.skeleton-block--sub-rows\) \.sk-bar \{\s*display: block;/)
    }))

  it('꺼짐: 프로필의 표시 자리와 메뉴 줄은 구독 컴포넌트가 있을 때만 만들고, 한도 카드의 안내는 글이 없으면 아무것도 그리지 않는다', () =>
    withVite({}, async (vite) => {
      const panel = read('src/components/profile/MyProfilePanel.vue')
      assert.match(panel, /<template v-if="ProfileSubscription" #badge>/)
      assert.match(panel, /<component :is="ProfileSubscription" v-if="ProfileSubscription" part="row" \/>/)
      const offer = await render(vite, '/src/components/ai/AiPlusOffer.vue')
      assert.doesNotMatch(offer, /<p|<a|플러스/)
    }))
})
