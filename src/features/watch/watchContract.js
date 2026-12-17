/**
 * 출하 전 시세 지켜보기 계약과 화면 규칙 (SCRUM-119 FE, 계약 BE 저장소 docs/watch/shipment-watch-contract.md v1.1, BE SCRUM-118).
 * 화면과 Node 테스트가 함께 쓰므로 Vue·DOM·별칭(@/) 없이 순수 함수로 둔다.
 */
import { ApiError } from '../../api/ApiError.js'
import { describeApiError } from '../../api/errorPresentation.js'
import { addDays, formatChange, formatDate, formatPrice, isPriceValue, todayInSeoul } from '../prices/priceFormat.js'

/** 계약 2·4장: 이름 1~30자, 메모 0~20자(앞뒤 공백 제거 후, 코드포인트), 회원당 그룹 20개, 그룹당 항목 30개, 출하일 오늘~+365일 */
export const WATCH_LIMITS = Object.freeze({ name: 30, label: 20, groups: 20, itemsPerGroup: 30, shipDateMaxDays: 365 })

/** 계약 6장 실측 비교 상태 7종 */
export const ACTUAL_STATUSES = Object.freeze(['UP', 'DOWN', 'UNCHANGED', 'NO_NEW_OBSERVATION', 'NO_BASELINE', 'NO_PRICE', 'UNAVAILABLE'])
/** 계약 7장 예측 상태 5종 */
export const PREDICTION_STATUSES = Object.freeze(['DISABLED', 'NOT_SUPPORTED', 'OUT_OF_RANGE', 'NO_DATA', 'AVAILABLE'])

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isId = (v) => Number.isSafeInteger(v) && v > 0
const isCount = (v) => Number.isSafeInteger(v) && v >= 0

/** 실제 달력에 있는 yyyy-MM-dd인지 */
export function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/** 앞뒤 공백을 뺀 글자 수(코드포인트). BE가 String.strip() 뒤 코드포인트로 센다(BE docs/watch/watch-group-api.md 2장). */
export const textLength = (value) => [...String(value ?? '').trim()].length

export const todayKst = (now = new Date()) => todayInSeoul(now)

/** 출하 예정일 입력 범위: 오늘(KST) ~ 오늘+365일 */
export function shipDateBounds(today = todayKst()) {
  return { min: today, max: addDays(today, WATCH_LIMITS.shipDateMaxDays) }
}

// ---------------------------------------------------------------- 입력 검증 (화면 문구, 해요체)

/** @returns {string|null} 오류 문구 */
export function validateGroupName(value) {
  const length = textLength(value)
  if (length === 0) return '그룹 이름을 입력해 주세요.'
  if (length > WATCH_LIMITS.name) return `그룹 이름은 ${WATCH_LIMITS.name}자 이하로 입력해 주세요.`
  return null
}
/** 메모는 선택이다. @returns {string|null} */
export function validateLabel(value) {
  return textLength(value) > WATCH_LIMITS.label ? `메모는 ${WATCH_LIMITS.label}자 이하로 입력해 주세요.` : null
}
/** @returns {string|null} */
export function validateShipDate(value, today = todayKst()) {
  if (!value) return '출하 예정일을 골라 주세요.'
  if (!isValidDate(value)) return '출하 예정일을 날짜로 골라 주세요.'
  const { min, max } = shipDateBounds(today)
  if (value < min || value > max) return `출하 예정일은 오늘부터 1년 안(${formatDate(min)} ~ ${formatDate(max)})으로 골라 주세요.`
  return null
}

// ---------------------------------------------------------------- 요청 본문

const trimmedLabel = (label) => {
  const value = String(label ?? '').trim()
  return value === '' ? null : value
}

/** WG-6 본문(그리고 WG-2 items의 한 칸). 메모가 비어 있으면 보내지 않는다(서버도 빈 문자열을 null로 저장한다). */
export function buildItemBody({ regionCode, itemId, shipDate, label }) {
  const body = { regionCode, itemId, shipDate }
  const memo = trimmedLabel(label)
  if (memo !== null) body.label = memo
  return body
}
/** WG-2 본문. items가 비어 있으면 빈 그룹을 만든다. */
export function buildCreateGroupBody(name, items = []) {
  const body = { name: String(name ?? '').trim() }
  if (items.length > 0) body.items = items.map(buildItemBody)
  return body
}
/** WG-4 본문 */
export const buildRenameBody = (name) => ({ name: String(name ?? '').trim() })
/**
 * WG-7 본문: 바뀐 필드만 보낸다. 메모를 비우면 label: null(메모 지우기). 바뀐 것이 없으면 null(요청하지 않는다).
 * @param {{ shipDate: string, label: string|null }} original
 */
export function buildItemPatch(original, { shipDate, label }) {
  const body = {}
  if (shipDate !== original.shipDate) body.shipDate = shipDate
  const next = trimmedLabel(label)
  if (next !== (original.label ?? null)) body.label = next
  return Object.keys(body).length > 0 ? body : null
}

// ---------------------------------------------------------------- 응답 검사 (최소 형식. 어긋나면 ApiError kind 'parse')

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}
const isDateOrNull = (v) => v === null || isValidDate(v)
const isPoint = (v) => v === null || (isObject(v) && isValidDate(v.date) && isPriceValue(v.price))

function assertSummary(summary) {
  if (summary === null) return null
  if (!isObject(summary)) throw invalid('summary 형식이 올바르지 않습니다.')
  for (const key of ['up', 'down', 'unchanged', 'noNewObservation', 'noBaseline', 'noPrice']) {
    if (!isCount(summary[key])) throw invalid(`summary.${key}가 올바르지 않습니다.`)
  }
  return summary
}

function assertGroupSummary(group) {
  if (!isObject(group) || !isId(group.groupId) || typeof group.name !== 'string' || !isCount(group.itemCount) || !isDateOrNull(group.nextShipDate ?? null)) {
    throw invalid('관찰 그룹 형식이 올바르지 않습니다.')
  }
  return { ...group, nextShipDate: group.nextShipDate ?? null, summary: assertSummary(group.summary ?? null) }
}

/** WG-1 */
export function assertGroupList(body) {
  if (!isObject(body) || !Array.isArray(body.groups)) throw invalid('WG-1 응답 형식이 올바르지 않습니다.')
  return { groups: body.groups.map(assertGroupSummary) }
}

/** WG-6·WG-7과 상세의 항목 */
export function assertWatchItem(item) {
  if (
    !isObject(item) ||
    !isId(item.watchItemId) ||
    !isObject(item.item) ||
    !isId(item.item.itemId) ||
    typeof item.item.name !== 'string' ||
    !isObject(item.region) ||
    typeof item.region.regionCode !== 'string' ||
    !isValidDate(item.shipDate) ||
    typeof item.shipDatePassed !== 'boolean' ||
    !(item.label === null || item.label === undefined || typeof item.label === 'string') ||
    !(item.offered === null || item.offered === undefined || typeof item.offered === 'boolean') ||
    !isObject(item.actual) ||
    typeof item.actual.status !== 'string' ||
    !isPoint(item.actual.base ?? null) ||
    !isPoint(item.actual.latest ?? null) ||
    !isObject(item.prediction) ||
    typeof item.prediction.status !== 'string'
  ) {
    throw invalid('관찰 항목 형식이 올바르지 않습니다.')
  }
  return { ...item, label: item.label ?? null, offered: item.offered ?? null }
}

/** WG-2·WG-3·WG-4 */
export function assertGroupDetail(body) {
  if (!isObject(body) || !isId(body.groupId) || typeof body.name !== 'string' || !Array.isArray(body.items)) {
    throw invalid('관찰 그룹 상세 형식이 올바르지 않습니다.')
  }
  return { ...body, currency: body.currency ?? 'KRW', priceType: body.priceType ?? 'RETAIL', items: body.items.map(assertWatchItem) }
}

// ---------------------------------------------------------------- 화면 표시

/** 품목 이름: 이름 · 품종(이름과 다를 때) · 등급. 단위는 따로 보인다. */
export function itemTitle(item) {
  if (!item) return ''
  return [item.name, item.kind && item.kind !== item.name ? item.kind : null, item.grade].filter(Boolean).join(' · ')
}

/** 카드의 좁은 칸에 쓰는 날짜: 올해면 12.24, 해가 다르면 2027.01.05 */
export function shortDate(date, today = todayKst()) {
  if (!isValidDate(date)) return ''
  return date.slice(0, 4) === today.slice(0, 4) ? formatDate(date).slice(5) : formatDate(date)
}

/** 항목 카드의 남은 날 글자: 'N일 남음' · '오늘 출하' · '출하일 지남' */
export function shipRemaining(shipDate, today = todayKst()) {
  const text = shipCountdown(shipDate, today)
  return text.startsWith('D-') ? `${text.slice(2)}일 남음` : text
}

/**
 * 출하일 꼬리표(모바일 D-day 배지)의 색 기준 (SCRUM-157): 7일 이내(오늘 포함)는 'soon'(주황), 그 밖은 'later'(초록), 지난 날은 'passed'(회색).
 * 날짜를 알 수 없으면 ''.
 */
export const DDAY_SOON_DAYS = 7
export function shipDdayTone(shipDate, today = todayKst()) {
  if (!isValidDate(shipDate)) return ''
  const days = Math.round((Date.parse(`${shipDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (days < 0) return 'passed'
  return days <= DDAY_SOON_DAYS ? 'soon' : 'later'
}

/** 출하일까지 남은 날: 'D-3' · '오늘 출하' · '출하일 지남' */
export function shipCountdown(shipDate, today = todayKst()) {
  if (!isValidDate(shipDate)) return ''
  const days = Math.round((Date.parse(`${shipDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (days < 0) return '출하일 지남'
  if (days === 0) return '오늘 출하'
  return `D-${days}`
}

/**
 * 실측 상태별 문구 (계약 6장의 화면 문구 제안을 따른다). tone은 색·모양 구분용이며 문구만으로도 뜻이 전해진다.
 */
export const ACTUAL_TEXT = Object.freeze({
  UP: { label: '올랐어요', tone: 'up', message: '등록할 때보다 소매 시세가 올랐어요.' },
  DOWN: { label: '내렸어요', tone: 'down', message: '등록할 때보다 소매 시세가 내렸어요.' },
  UNCHANGED: { label: '변동 없음', tone: 'flat', message: '새로 관측된 소매 시세가 등록할 때와 같아요.' },
  NO_NEW_OBSERVATION: { label: '등록 후 새 관측 없음', tone: 'none', message: '등록한 뒤로 새로 관측된 소매 시세가 아직 없어요.' },
  NO_BASELINE: { label: '비교 기준 없음', tone: 'none', message: '등록할 때 관측된 시세가 없어 비교할 기준가가 없어요. 이후 기준가는 바뀌지 않아요.' },
  NO_PRICE: { label: '가격 정보 없음', tone: 'none', message: '이 지역·품목은 아직 관측된 소매 시세가 없어요.' },
  UNAVAILABLE: { label: '시세를 지금 볼 수 없음', tone: 'muted', message: '지금은 시세를 확인할 수 없어요. 출하일·메모 수정과 삭제는 할 수 있어요.' },
})
const UNKNOWN_ACTUAL = { label: '시세 상태를 알 수 없음', tone: 'muted', message: '시세 상태를 확인할 수 없어요.' }
const ARROWS = { up: '▲', down: '▼', flat: '―' }

/**
 * 항목의 actual → 화면 모델.
 * @returns {{ status: string, label: string, tone: string, message: string, arrow: string,
 *   base: { date: string, dateText: string, priceText: string } | null,
 *   latest: { date: string, dateText: string, priceText: string } | null,
 *   change: { text: string, direction: string } | null }}
 */
export function describeActual(actual, currency = 'KRW') {
  const status = actual?.status ?? null
  const text = ACTUAL_TEXT[status] ?? UNKNOWN_ACTUAL
  const point = (p) => (p && isPriceValue(p.price) ? { date: p.date, dateText: formatDate(p.date), priceText: formatPrice(p.price, currency) } : null)
  const comparable = status === 'UP' || status === 'DOWN' || status === 'UNCHANGED'
  const change = comparable && isPriceValue(actual.changeAmount) ? formatChange(actual.changeAmount, actual.changeRate, currency) : null
  return {
    status,
    label: text.label,
    tone: text.tone,
    message: text.message,
    arrow: ARROWS[text.tone] ?? '',
    base: status === 'UNAVAILABLE' ? null : point(actual?.base),
    latest: status === 'UNAVAILABLE' ? null : point(actual?.latest),
    change,
  }
}

/** 예측 상태별 문구 (계약 7장). 실측과 구분해 "예측가 (기준일 …)"로 표시한다. */
export function describePrediction(prediction, currency = 'KRW') {
  const status = prediction?.status ?? null
  const baseDate = isValidDate(prediction?.baseDate) ? prediction.baseDate : null
  const base = baseDate ? ` (기준일 ${formatDate(baseDate)})` : ''
  const views = {
    DISABLED: { title: '예측 준비 중', message: '출하일 가격 예측은 아직 제공하지 않아요.' },
    NOT_SUPPORTED: { title: '예측 없음', message: '이 지역·품목은 지금 볼 수 있는 예측이 없어요.' },
    OUT_OF_RANGE: { title: '출하일이 예측 범위 밖', message: `출하 예정일이 최신 예측${base}의 대상 기간 밖이에요.` },
    NO_DATA: { title: '출하일 예측값 없음', message: `최신 예측${base}에 출하 예정일 값이 없어요.` },
    AVAILABLE: { title: '출하일 예측가', message: '' },
  }
  const view = views[status] ?? { title: '예측 상태를 알 수 없음', message: '예측 정보를 확인할 수 없어요.' }
  const available = status === 'AVAILABLE' && isPriceValue(prediction.price)
  return {
    status,
    available,
    title: view.title,
    message: view.message,
    baseDate,
    baseDateText: baseDate ? formatDate(baseDate) : '',
    targetDateText: available && isValidDate(prediction.targetDate) ? formatDate(prediction.targetDate) : '',
    priceText: available ? formatPrice(prediction.price, currency) : '',
  }
}

const SUMMARY_LABELS = [
  ['up', '▲ 올랐어요'],
  ['down', '▼ 내렸어요'],
  ['unchanged', '같아요'],
  ['noNewObservation', '새 관측 없음'],
  ['noBaseline', '기준 없음'],
  ['noPrice', '가격 없음'],
]
/** WG-1 summary → 0이 아닌 칸만. summary가 null(가격 조회를 쓸 수 없음)이면 null: 화면은 요약을 숨긴다. */
export function summaryChips(summary) {
  if (!isObject(summary)) return null
  return SUMMARY_LABELS.filter(([key]) => summary[key] > 0).map(([key, label]) => ({ key, label, count: summary[key] }))
}

// ---------------------------------------------------------------- 오류 안내

/**
 * 계약 8장의 오류 코드별 문구. 서버 detail·title 원문은 쓰지 않는다.
 * field: 고칠 입력 칸. list: 그룹이 없으니 목록으로. refresh: 화면을 서버 값으로 다시 맞춘다. retry: 다시 시도해 볼 수 있다.
 */
const CODE_MESSAGES = Object.freeze({
  WATCH_GROUP_NAME_DUPLICATED: { title: '같은 이름의 그룹이 있어요', message: '다른 이름을 입력해 주세요.', field: 'name' },
  WATCH_GROUP_LIMIT_EXCEEDED: { title: '그룹을 더 만들 수 없어요', message: `그룹은 ${WATCH_LIMITS.groups}개까지 만들 수 있어요. 쓰지 않는 그룹을 지운 뒤 다시 시도해 주세요.` },
  WATCH_ITEM_LIMIT_EXCEEDED: { title: '작물을 더 담을 수 없어요', message: `한 그룹에는 작물을 ${WATCH_LIMITS.itemsPerGroup}개까지 담을 수 있어요. 다른 그룹을 쓰거나 항목을 정리해 주세요.` },
  WATCH_ITEM_DUPLICATED: { title: '이미 지켜보는 출하 건이에요', message: '이 그룹에 같은 지역·품목·출하 예정일 항목이 있어요. 출하 예정일을 바꿔 주세요.', field: 'shipDate' },
  WATCH_GROUP_NOT_FOUND: { title: '그룹을 찾을 수 없어요', message: '이미 삭제된 그룹이에요. 그룹 목록으로 돌아가요.', list: true },
  WATCH_ITEM_NOT_FOUND: { title: '항목을 찾을 수 없어요', message: '이미 제거된 항목이에요. 화면을 새로 맞췄어요.', refresh: true },
  REGION_NOT_FOUND: { title: '지원하지 않는 지역이에요', message: '다른 지역을 골라 주세요.' },
  ITEM_NOT_FOUND: { title: '찾을 수 없는 품목이에요', message: '다른 품목을 골라 주세요.' },
  ITEM_NOT_AVAILABLE_IN_REGION: { title: '이 지역에서 제공하지 않는 품목이에요', message: '다른 지역이나 품목을 골라 주세요.' },
  PRICE_API_UNAVAILABLE: {
    title: '지금은 작물을 추가할 수 없어요',
    message: '가격 정보를 확인할 수 없어 잠시 뒤 다시 시도해 주세요. 그룹 이름 변경·삭제와 출하일·메모 수정은 할 수 있어요.',
    retry: true,
  },
  INVALID_INPUT: { title: '입력을 확인해 주세요', message: '표시된 칸을 고쳐서 다시 눌러 주세요.' },
})
const STATUS_MESSAGES = Object.freeze({
  503: { title: '잠시 뒤 다시 시도해 주세요', message: '서버가 잠시 바빠요. 로그인 상태는 그대로예요.', retry: true },
})

/** 400 errors[].field → 입력 칸 이름 (items[0].shipDate → shipDate) */
function fieldOf(fieldErrors) {
  for (const entry of fieldErrors ?? []) {
    const name = String(entry?.field ?? '').split('.').at(-1)
    if (['name', 'shipDate', 'label', 'regionCode', 'itemId'].includes(name)) return name
  }
  return null
}

/** @returns {{ title: string, message: string, code: string|null, status: number, field: string|null, list: boolean, refresh: boolean, retry: boolean, auth: boolean }} */
export function describeWatchError(error) {
  const base = describeApiError(error)
  const known = (base.code && CODE_MESSAGES[base.code]) || (base.kind !== 'network' && STATUS_MESSAGES[base.status]) || null
  const chosen = known ?? { title: base.title, message: base.message, retry: base.retryable }
  return {
    title: chosen.title,
    message: chosen.message,
    code: base.code,
    status: base.status,
    field: chosen.field ?? (base.code === 'INVALID_INPUT' ? fieldOf(base.fieldErrors) : null),
    list: chosen.list === true,
    refresh: chosen.refresh === true,
    retry: chosen.retry === true,
    // 401은 기존 세션 처리에 맡긴다(화면은 로그인 링크만 붙인다).
    auth: base.status === 401,
  }
}
