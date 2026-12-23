/**
 * 유료 구독(Agrimate 플러스) 계약과 화면 모델 (SCRUM-130, BE docs/subscription/subscription-contract.md).
 * 화면과 Node 테스트가 함께 쓰므로 Vue·DOM·별칭(@/) 없이 순수 함수로 둔다. 계약에 없는 필드는 만들지 않는다.
 */
import { invalid, isObject } from '../../api/contractChecks.js'

export const PLUS_PATH = '/subscription'
export const MANAGE_PATH = '/subscription/manage'
export const CARD_SUCCESS_PATH = '/subscription/card/success'
export const CARD_FAIL_PATH = '/subscription/card/fail'

/** 요금제·구독 관리·카드 등록 복귀 화면이 함께 보인다. FE는 테스트 클라이언트 키(test_ck_)만 받으므로 조건 없이 보인다. */
export const TEST_PAYMENT_NOTICE = '지금은 테스트 결제로 운영합니다. 카드를 등록해도 실제로 청구되지 않습니다.'

export const STATUSES = Object.freeze(['NONE', 'PENDING', 'ACTIVE', 'PAST_DUE', 'REFUNDING', 'EXPIRED'])
const PAYMENT_STATUSES = Object.freeze({ SUCCEEDED: '결제 완료', FAILED: '결제 실패', REFUNDED: '환불 완료', PROCESSING: '확인 중' })

/* ---------- 응답 검사 ---------- */

const isText = (v) => typeof v === 'string' && v.length > 0
const isTextOrNull = (v) => v === null || typeof v === 'string'
const isCount = (v) => Number.isInteger(v) && v >= 0
/** 다음 결제 금액(원). 필드를 주지 않는 BE는 undefined, 다음 결제가 없으면 null이다. */
const isNextAmount = (v) => v === undefined || v === null || (Number.isSafeInteger(v) && v >= 0)
const isLimits = (v) => isObject(v) && isCount(v['price-chat']) && isCount(v['crop-coaching'])

export function assertPlan(raw) {
  const ok =
    isObject(raw) &&
    isText(raw.name) &&
    isCount(raw.amount) &&
    isLimits(raw.freeDailyLimits) &&
    isLimits(raw.plusDailyLimits) &&
    isText(raw.refundWindow) &&
    isText(raw.termsVersion) &&
    typeof raw.testPayment === 'boolean'
  if (!ok) throw invalid('요금제 응답 형식이 올바르지 않습니다.')
  return raw
}

export function assertSubscription(raw) {
  const ok =
    isObject(raw) &&
    (raw.tier === 'FREE' || raw.tier === 'PLUS') &&
    STATUSES.includes(raw.status) &&
    typeof raw.cancelScheduled === 'boolean' &&
    isTextOrNull(raw.currentPeriodStart) &&
    isTextOrNull(raw.currentPeriodEnd) &&
    isTextOrNull(raw.benefitUntil) &&
    isTextOrNull(raw.nextBillingAt) &&
    isNextAmount(raw.nextBillingAmount) &&
    (raw.card === null || (isObject(raw.card) && isTextOrNull(raw.card.issuerCode) && isTextOrNull(raw.card.last4))) &&
    isObject(raw.refund) &&
    typeof raw.refund.available === 'boolean' &&
    isTextOrNull(raw.refund.deadline) &&
    isTextOrNull(raw.refund.reason)
  if (!ok) throw invalid('구독 응답 형식이 올바르지 않습니다.')
  return raw
}

/** 토스 SDK의 customerKey 규칙. 어긋나면 SDK가 INVALID_CUSTOMER_KEY로 거절한다. */
const CUSTOMER_KEY = /^[A-Za-z0-9\-_=.@]{22,255}$/

export function assertCustomerKey(raw) {
  if (!isObject(raw) || !isText(raw.customerKey) || !CUSTOMER_KEY.test(raw.customerKey)) throw invalid('customerKey 응답 형식이 올바르지 않습니다.')
  return raw
}

export function assertPayments(raw) {
  const ok =
    isObject(raw) &&
    Array.isArray(raw.payments) &&
    raw.payments.every(
      (p) =>
        isObject(p) &&
        isCount(p.sequence) &&
        isCount(p.amount) &&
        Object.hasOwn(PAYMENT_STATUSES, p.status) &&
        isText(p.requestedAt) &&
        isTextOrNull(p.approvedAt) &&
        isTextOrNull(p.refundedAt),
    )
  if (!ok) throw invalid('결제 내역 응답 형식이 올바르지 않습니다.')
  return raw.payments
}

/* ---------- 표시 ---------- */

/** 토스 카드 발급사 코드 → 이름 (https://docs.tosspayments.com/codes/org-codes, 2026-12-11 확인). */
export const CARD_ISSUERS = Object.freeze({
  '3K': '기업BC',
  46: '광주',
  71: '롯데',
  30: '산업',
  31: 'BC',
  51: '삼성',
  38: '새마을',
  41: '신한',
  62: '신협',
  36: '씨티',
  33: '우리',
  W1: '우리',
  37: '우체국',
  39: '저축은행',
  35: '전북',
  42: '제주',
  15: '카카오뱅크',
  '3A': '케이뱅크',
  24: '토스뱅크',
  21: '하나',
  61: '현대',
  11: 'KB국민',
  91: 'NH농협',
  34: '수협',
  '6D': '다이너스',
  '4M': '마스터',
  '3C': '유니온페이',
  '7A': '아메리칸 익스프레스',
  '4J': 'JCB',
  '4V': '비자',
})
export const issuerName = (code) => (Object.hasOwn(CARD_ISSUERS, code) ? CARD_ISSUERS[code] : '카드')

/** last4는 토스가 가린 값이라 `*`가 섞일 수 있다. 받은 그대로 보이고, 없으면(null·빈 문자열) 발급사 이름만 보인다. */
export const cardLabel = (card) => {
  if (!card) return null
  const name = issuerName(card.issuerCode)
  return card.last4 ? `${name} ····${card.last4}` : name
}

export const formatWon = (value) => `${value.toLocaleString('ko-KR')}원`

const dateFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' })
const timeFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** ISO-8601 → 한국 시각. 없거나 해석할 수 없으면 빈 문자열 */
export function formatDateTime(value) {
  const ms = Date.parse(value ?? '')
  return Number.isNaN(ms) ? '' : `${dateFormat.format(ms)} ${timeFormat.format(ms)}`
}

/** refundWindow "P7D" → 7. 다른 모양이면 null */
export function refundDays(window) {
  const found = /^P(\d+)D$/.exec(window ?? '')
  return found ? Number(found[1]) : null
}
const refundPeriod = (plan) => {
  const days = refundDays(plan?.refundWindow)
  return days ? `${days}일` : '정해진 기간'
}

export function termsSummary(plan) {
  return [
    `매달 ${formatWon(plan.amount)}이 자동으로 결제됩니다.`,
    '해지해도 이미 낸 기간이 끝날 때까지 사용할 수 있습니다.',
    `환불은 결제 후 ${refundPeriod(plan)} 이내이고 플러스 횟수(무료 한도를 넘는 사용)를 쓰지 않았을 때 전액 가능합니다.`,
    '카드 등록은 토스페이먼츠 창에서 합니다. Agrimate는 카드 번호 전체를 저장하지 않고, 카드사와 카드 번호 끝 4자리, 자동 결제용 키(암호화), 결제 내역을 저장합니다.',
  ]
}

export function planRows(plan) {
  return [
    { label: '월 요금', free: formatWon(0), plus: formatWon(plan.amount) },
    { label: '시세 질문(하루)', free: `${plan.freeDailyLimits['price-chat']}회`, plus: `${plan.plusDailyLimits['price-chat']}회` },
    { label: '사진 코칭(하루)', free: `${plan.freeDailyLimits['crop-coaching']}회`, plus: `${plan.plusDailyLimits['crop-coaching']}회` },
  ]
}

/** 살아 있는 구독(다시 시작할 수 없는 상태) */
export const isLiveStatus = (status) => ['PENDING', 'ACTIVE', 'PAST_DUE', 'REFUNDING'].includes(status)

/** 환불할 수 없는 이유를 문장으로. status는 내 구독 상태다. */
export function refundReasonText(reason, plan, status = null) {
  if (reason === 'NOT_ACTIVE' && status === 'PAST_DUE') return '이번 회차는 결제되지 않아 환불할 금액이 없습니다.'
  switch (reason) {
    case 'PERIOD_EXPIRED':
      return `환불 기간(결제 후 ${refundPeriod(plan)})이 지났습니다.`
    case 'PAID_USAGE':
      return '플러스 횟수를 사용해 환불할 수 없습니다. AI 요청이 아직 처리 중이었다면 몇 분 뒤 다시 확인해 주세요.'
    case 'NO_PAYMENT':
      return '환불할 결제가 없습니다.'
    default:
      return '지금 상태에서는 환불할 수 없습니다. 처리 중인 결제가 있으면 잠시 뒤 다시 확인해 주세요.'
  }
}

/**
 * 구독 관리 화면의 모델.
 * kind: none | pending | active | canceling | past-due | refunding | expired | lapsed(ACTIVE인데 혜택 기간이 지남)
 * lapsed는 BE가 결제를 계속 다시 시도하는 동안 오래갈 수 있어, 해지 예약이 아니면 해지·카드 변경을 연다. 해지 취소는 BE가 409다.
 * @param {object} sub 내 구독 응답
 * @param {object | null} plan 요금제 응답(모르면 금액·환불 기간 숫자를 비운다)
 */
export function subscriptionView(sub, plan = null) {
  const until = formatDateTime(sub.benefitUntil)
  const view = {
    kind: 'none',
    badge: '무료',
    tone: 'sand',
    title: '구독 중이 아닙니다',
    description: 'Agrimate 플러스를 시작하면 AI를 하루에 더 많이 쓸 수 있습니다.',
    nextPayment: null,
    card: cardLabel(sub.card),
    actions: { cancel: false, resume: false, changeCard: false, restart: false, recheck: false },
    refund: null,
    cancelDialog: null,
  }
  const set = (patch, actions = {}) => Object.assign(view, patch, { actions: { ...view.actions, ...actions } })
  const refund = () =>
    sub.refund.available
      ? { available: true, deadline: formatDateTime(sub.refund.deadline), reason: null }
      : { available: false, deadline: '', reason: refundReasonText(sub.refund.reason, plan, sub.status) }
  // 갱신은 요금제의 현재 가격이 아니라 BE가 알려 준 금액으로 청구된다. 금액이 없거나(옛 BE) null이면 요금제 가격을 보인다.
  // 줄을 보일지는 결제 날짜로만 정한다.
  const nextPayment = () => {
    if (!sub.nextBillingAt) return null
    const amount = sub.nextBillingAmount ?? plan?.amount
    return { at: formatDateTime(sub.nextBillingAt), amount: amount === undefined ? null : formatWon(amount) }
  }

  switch (sub.status) {
    case 'PENDING':
      set(
        { kind: 'pending', badge: '확인 중', tone: 'accent', title: '결제를 확인하고 있습니다', description: '확인이 끝나기 전에는 다시 결제하지 않아도 됩니다.' },
        { recheck: true },
      )
      break
    case 'ACTIVE':
      if (sub.tier !== 'PLUS') {
        const lapsed = { kind: 'lapsed', badge: '기간 지남', tone: 'accent' }
        if (sub.cancelScheduled) {
          set({ ...lapsed, title: '이용 기간이 끝났습니다', description: '더 결제되지 않으며 곧 구독이 종료 처리됩니다.' }, { recheck: true })
        } else {
          const next = sub.nextBillingAt ? `다음 시도는 ${formatDateTime(sub.nextBillingAt)}입니다. ` : ''
          set(
            {
              ...lapsed,
              title: '이용 기간이 지났습니다',
              description: `결제를 다시 시도하고 있습니다. ${next}결제되면 그때부터 한 달 동안 이용할 수 있습니다.`,
              cancelDialog: '지금 해지하면 더 결제하지 않고 구독이 끝납니다.',
            },
            { cancel: true, changeCard: true, recheck: true },
          )
        }
      } else if (sub.cancelScheduled) {
        set(
          {
            kind: 'canceling',
            badge: '해지 예약됨',
            tone: 'accent',
            title: `${until}까지 이용할 수 있습니다`,
            description: '그 뒤에는 결제되지 않고 무료로 바뀝니다.',
            refund: refund(),
          },
          { resume: true, changeCard: true },
        )
      } else {
        set(
          {
            kind: 'active',
            badge: '이용 중',
            tone: 'primary',
            title: 'Agrimate 플러스를 이용 중입니다',
            description: `이번 이용 기간은 ${until}까지입니다.`,
            nextPayment: nextPayment(),
            refund: refund(),
            cancelDialog: `해지해도 ${until}까지는 계속 이용할 수 있고, 그 뒤에는 결제되지 않습니다.`,
          },
          { cancel: true, changeCard: true },
        )
      }
      break
    case 'PAST_DUE': {
      const retry = sub.nextBillingAt ? `${formatDateTime(sub.nextBillingAt)}에 다시 결제를 시도합니다. ` : ''
      set(
        {
          kind: 'past-due',
          badge: '결제 실패',
          tone: 'error',
          title: '결제에 실패했습니다',
          description: `${retry}${until}까지는 이용할 수 있습니다.`,
          refund: refund(),
          cancelDialog: '결제에 실패한 상태라 해지하면 플러스가 바로 끝납니다.',
        },
        { cancel: true, changeCard: true },
      )
      break
    }
    case 'REFUNDING':
      set(
        { kind: 'refunding', badge: '환불 처리 중', tone: 'accent', title: '환불을 처리하고 있습니다', description: '결과를 확인하는 동안에는 플러스 혜택이 적용되지 않습니다.' },
        { recheck: true },
      )
      break
    case 'EXPIRED':
      set({ kind: 'expired', badge: '종료됨', title: '구독이 끝났습니다', description: '지금은 무료로 이용 중입니다.' }, { restart: true })
      break
    default:
      set({}, { restart: true })
  }
  return view
}

export function paymentRows(payments) {
  // 회차(sequence)는 겹친다: 거절된 시도가 같은 회차로 여러 건 오고, 다시 구독하면 1부터 다시 시작한다.
  return payments.map((p, index) => ({
    key: `${index}:${p.requestedAt}`,
    title: `${p.sequence}회차 · ${formatWon(p.amount)}`,
    status: PAYMENT_STATUSES[p.status],
    failed: p.status === 'FAILED',
    detail: p.refundedAt
      ? `결제 ${formatDateTime(p.approvedAt ?? p.requestedAt)} · 환불 ${formatDateTime(p.refundedAt)}`
      : formatDateTime(p.approvedAt ?? p.requestedAt),
  }))
}

/**
 * 계정 메뉴·프로필의 진입점. 스위치가 꺼졌거나 요금제를 확인하지 못했으면(503 포함) 없다.
 * @param {{ enabled: boolean, planStatus: string, status?: string | null, tier?: string | null }} state
 * @returns {{ label: string, to: string, plus: boolean } | null}
 */
export function subscriptionEntry({ enabled, planStatus, status = null, tier = null }) {
  if (!enabled || planStatus !== 'ready') return null
  const plus = tier === 'PLUS'
  return plus || isLiveStatus(status) ? { label: '구독 관리', to: MANAGE_PATH, plus } : { label: 'Agrimate 플러스', to: PLUS_PATH, plus }
}

/* ---------- 탈퇴 화면 ---------- */

const WITHDRAWAL_REFUND = '이미 결제한 금액은 자동으로 환불되지 않습니다. 환불 대상이면 탈퇴하기 전에 구독 관리에서 환불을 요청해 주세요.'

/**
 * 탈퇴 화면의 구독 안내. BE는 탈퇴하면 구독과 혜택을 즉시 끝내고, 승인된 결제는 자동 환불하지 않는다.
 * 내 구독을 읽기 전이거나 읽지 못했으면 구독 중이라고 단정하지 않는다. 구독이 없거나 끝났으면 null.
 * @param {{ enabled: boolean, mineStatus: string, mine?: { status: string } | null }} state
 */
export function withdrawalNotice({ enabled, mineStatus, mine = null }) {
  if (!enabled) return null
  if (mineStatus !== 'ready' || !mine) return `Agrimate 플러스를 구독 중이라면 탈퇴와 함께 바로 끝나고, ${WITHDRAWAL_REFUND}`
  return isLiveStatus(mine.status) ? `Agrimate 플러스는 탈퇴와 함께 바로 끝나고, ${WITHDRAWAL_REFUND}` : null
}

/* ---------- AI 화면 ---------- */

/** 비로그인 안내(스위치가 켜진 때). 숫자는 /plan의 무료 한도이며 모르면 뺀다. */
export function aiLoginMessage(plan) {
  const limits = plan
    ? `하루 질문 ${plan.freeDailyLimits['price-chat']}회, 사진 ${plan.freeDailyLimits['crop-coaching']}회까지 `
    : ''
  return `AI 농사 도우미는 회원만 쓸 수 있어요. 로그인하면 ${limits}이용할 수 있어요.`
}

/** 한도 소진 카드의 플러스 안내. 무료 회원(구독 없음·종료)에게만. */
export function aiPlusOffer(plan, mine) {
  if (!plan || !mine || mine.tier !== 'FREE' || isLiveStatus(mine.status)) return null
  return `Agrimate 플러스는 하루 질문 ${plan.plusDailyLimits['price-chat']}회, 사진 ${plan.plusDailyLimits['crop-coaching']}회까지 쓸 수 있어요.`
}
