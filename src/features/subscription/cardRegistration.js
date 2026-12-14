/**
 * 카드 등록(토스 자동결제) 왕복의 시작 쪽. Vue·DOM에 직접 의존하지 않는다(저장소·SDK·이동 함수를 받는다).
 * 왕복 동안 이 탭의 sessionStorage에 { flow, customerKey, termsVersion, at }만 보관한다. authKey는 보관하지 않는다.
 */
export const PENDING_CARD_KEY = 'agrihungry-subscription-card'
export const PENDING_CARD_TTL_MS = 60 * 60 * 1000
export const TEST_CLIENT_KEY_PREFIX = 'test_ck_'

/**
 * 'toss'        : 테스트 클라이언트 키가 있다
 * 'invalid-key' : 키가 있지만 API 개별 연동 테스트 클라이언트 키가 아니다(실험 구현은 테스트 키만 쓴다)
 * 'fake'        : 키가 없고 개발 서버다(fakePath는 개발 서버에서만 값이 있다)
 * 'not-ready'   : 키가 없는 빌드
 */
export function registrationMethod({ clientKey, fakePath }) {
  const key = String(clientKey ?? '').trim()
  if (key) return key.startsWith(TEST_CLIENT_KEY_PREFIX) ? 'toss' : 'invalid-key'
  return fakePath ? 'fake' : 'not-ready'
}

export function savePendingCard(storage, { flow, customerKey, termsVersion = null }, now = Date.now()) {
  try {
    if (!storage) return false
    storage.setItem(PENDING_CARD_KEY, JSON.stringify({ flow, customerKey, termsVersion, at: now }))
    return true
  } catch {
    return false
  }
}

export function readPendingCard(storage, now = Date.now()) {
  try {
    const record = JSON.parse(storage?.getItem(PENDING_CARD_KEY) ?? 'null')
    const ok =
      record &&
      (record.flow === 'start' || record.flow === 'change') &&
      typeof record.customerKey === 'string' &&
      (record.flow === 'change' || typeof record.termsVersion === 'string') &&
      now - record.at >= 0 &&
      now - record.at <= PENDING_CARD_TTL_MS
    return ok ? record : null
  } catch {
    return null
  }
}

export function clearPendingCard(storage) {
  try {
    storage?.removeItem(PENDING_CARD_KEY)
  } catch {
    // 지울 수 없으면 읽을 때도 실패한다
  }
}

/** 읽고 바로 지운다(일회용). 지우지 못하면 일회용을 보장할 수 없으므로 없는 것으로 본다. */
export function takePendingCard(storage, now = Date.now()) {
  const record = readPendingCard(storage, now)
  try {
    storage?.removeItem(PENDING_CARD_KEY)
  } catch {
    return null
  }
  return record
}

export class CardRegistrationError extends Error {
  constructor(code) {
    super(`card registration failed: ${code}`)
    this.name = 'CardRegistrationError'
    this.code = code
  }
}

// BE의 카드 거절 분류와 같은 목록이다.
const DECLINE_PREFIXES = ['REJECT_', 'INVALID_REJECT_', 'INVALID_STOPPED_', 'INVALID_CARD_', 'EXCEED_']
const DECLINE_CODES = ['NOT_AVAILABLE_PAYMENT', 'INVALID_PASSWORD']
const isCardDeclined = (code) =>
  typeof code === 'string' && (DECLINE_CODES.includes(code) || DECLINE_PREFIXES.some((prefix) => code.startsWith(prefix)))

/** 카드 등록의 code → 문구. 주소·SDK의 message 원문은 화면에 쓰지 않는다. */
export function windowFailureText(code) {
  switch (code) {
    case 'USER_CANCEL':
    case 'PAY_PROCESS_CANCELED':
      return '카드 등록을 취소했습니다.'
    case 'PAY_PROCESS_ABORTED':
      return '카드 등록이 중간에 멈췄습니다.'
    case 'NOT_SUPPORTED_CARD_TYPE':
      return '이 카드는 등록할 수 없습니다. 다른 카드를 사용해 주세요.'
    case 'NOT_SUPPORTED_WIDGET_KEY':
    case 'INVALID_CUSTOMER_KEY':
      return '카드 등록 설정이 올바르지 않습니다.'
    case 'storage':
      return '이 브라우저에서는 카드 등록을 이어 갈 수 없습니다. 개인 정보 보호 모드를 끄고 다시 시도해 주세요.'
    case 'sdk':
      return '카드 등록창을 불러오지 못했습니다. 네트워크를 확인하고 다시 시도해 주세요.'
    default:
      if (isCardDeclined(code)) return '카드사에서 카드 등록을 거절했습니다. 카드를 확인하거나 다른 카드를 사용해 주세요.'
      return '카드 등록을 마치지 못했습니다. 다시 시도해 주세요.'
  }
}

/**
 * customerKey를 받아 보관한 뒤 카드 등록창(또는 개발용 가짜 등록)으로 간다.
 * API 실패는 ApiError, 등록창 실패는 CardRegistrationError로 던진다.
 * @param {{ flow: 'start'|'change', termsVersion?: string|null, method: string, clientKey: string, api: object,
 *   storage: Storage|null, successUrl: string, failUrl: string, loadToss: () => Promise<Function>, goFake: () => void }} options
 */
export async function startCardRegistration({ flow, termsVersion = null, method, clientKey, api, storage, successUrl, failUrl, loadToss, goFake }) {
  if (method !== 'toss' && method !== 'fake') throw new CardRegistrationError(method)
  const { customerKey } = await api.billingAuth()
  if (!savePendingCard(storage, { flow, customerKey, termsVersion })) throw new CardRegistrationError('storage')
  if (method === 'fake') return goFake()
  let TossPayments
  try {
    TossPayments = await loadToss()
  } catch {
    clearPendingCard(storage)
    throw new CardRegistrationError('sdk')
  }
  try {
    await TossPayments(clientKey).payment({ customerKey }).requestBillingAuth({ method: 'CARD', successUrl, failUrl })
  } catch (error) {
    clearPendingCard(storage)
    throw new CardRegistrationError(typeof error?.code === 'string' ? error.code : 'unknown')
  }
}
