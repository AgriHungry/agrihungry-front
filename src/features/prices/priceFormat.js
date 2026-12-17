/**
 * 가격 화면 공통 변환·표기 (API 명세 v2 §5, I-0~I-4).
 * 화면과 Node 테스트가 함께 쓰므로 Vue·브라우저 의존 없이 순수 함수로 둔다.
 */

/** 실측 상태 (v2). 알 수 없는 값은 그대로 보존하고 '알 수 없음'으로 표기한다. */
export const PRICE_STATUS_LABELS = Object.freeze({
  TRADED: '거래',
  CLOSED: '휴장',
  NO_TRADE: '미거래',
  COLLECTION_FAILED: '수집 실패',
  MISSING: '결측',
})

export function statusLabel(status) {
  return PRICE_STATUS_LABELS[status] ?? '알 수 없음'
}

/** 기간 선택지. 과거 보관은 최대 4년이므로 그 안의 값만 둔다. */
export const PRICE_PERIODS = Object.freeze([
  { id: '1m', label: '1개월', days: 30 },
  { id: '3m', label: '3개월', days: 90 },
  { id: '6m', label: '6개월', days: 180 },
  { id: '1y', label: '1년', days: 365 },
])
export const DEFAULT_PERIOD = '3m'

export function findPeriod(id) {
  return PRICE_PERIODS.find((p) => p.id === id) ?? PRICE_PERIODS.find((p) => p.id === DEFAULT_PERIOD)
}

const DAY_MS = 86_400_000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 'YYYY-MM-DD' → UTC 자정 ms. 형식이 다르면 NaN */
export function dateToMs(date) {
  return typeof date === 'string' && DATE_RE.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN
}
export function msToDate(ms) {
  return new Date(ms).toISOString().slice(0, 10)
}
export function addDays(date, days) {
  return msToDate(dateToMs(date) + days * DAY_MS)
}
export function daysBetween(from, to) {
  return Math.round((dateToMs(to) - dateToMs(from)) / DAY_MS)
}

/** 한국 시간 기준 오늘 날짜 ('YYYY-MM-DD') */
export function todayInSeoul(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** 기간 id와 종료일로 양 끝 포함 from <= to 범위를 만든다. */
export function periodRange(periodId, to) {
  const { days } = findPeriod(periodId)
  return { from: addDays(to, -(days - 1)), to }
}

/** 가격이 유효한 숫자인지. null·undefined·문자열을 0으로 바꾸지 않는다 (Number(null) === 0 주의). */
export function isPriceValue(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * I-3 prices(날짜 내림차순)를 차트용 오름차순 점으로 바꾼다.
 * - 가격이 없으면 null을 유지한다 (0으로 그리지 않음). status는 원래 값을 보존한다.
 * - 같은 날짜가 중복되면 첫 값만 쓴다.
 * @param {{ date: string, price: number|null, status: string }[]} prices
 */
export function toChartPoints(prices) {
  if (!Array.isArray(prices)) return []
  const seen = new Set()
  const points = []
  for (const row of prices) {
    if (!row || Number.isNaN(dateToMs(row.date)) || seen.has(row.date)) continue
    seen.add(row.date)
    points.push({
      date: row.date,
      price: isPriceValue(row.price) ? row.price : null,
      status: typeof row.status === 'string' ? row.status : null,
    })
  }
  return points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * 오름차순 점을 선으로 이을 수 있는 구간으로 나눈다.
 * 값이 없는 날(null)이나 응답에 없는 날짜(하루보다 큰 간격)를 사이에 두고는 잇지 않는다.
 * @returns {{ date: string, price: number }[][]}
 */
export function toLineSegments(points) {
  const segments = []
  let current = []
  let prevDate = null
  for (const point of points) {
    const contiguous = prevDate !== null && daysBetween(prevDate, point.date) === 1
    if (!isPriceValue(point.price)) {
      if (current.length) segments.push(current)
      current = []
    } else {
      if (current.length && !contiguous) {
        segments.push(current)
        current = []
      }
      current.push({ date: point.date, price: point.price })
    }
    prevDate = point.date
  }
  if (current.length) segments.push(current)
  return segments
}

/** 실측 선에서 이 일수를 넘는 빈 구간은 옅게 그린다 (SCRUM-156). */
export const FAINT_GAP_DAYS = 7

/**
 * 실측 선 (v5.1 수정, 사용자 결정 2026-12-17): 가격이 없는 날이나 응답에 없는 날짜가 끼어도 앞뒤 실제 값을 같은 실선으로 잇는다.
 * 이어진 두 실제 값 사이가 FAINT_GAP_DAYS(7일)를 넘으면 그 구간만 옅은 선이다(faint). 값을 지어내지 않으므로 빈 날짜에는 점을 두지 않는다.
 * 실제 값이 하나뿐이면 그 점 하나(길이 1의 실선 조각)를 돌려준다. 옅은 구간에 이웃한 외톨이 값도 조각 하나(점)다.
 * @param {{ date: string, price: number|null }[]} points 오름차순
 * @returns {{ faint: boolean, points: { date: string, price: number }[] }[]}
 */
export function toActualLine(points) {
  const valued = points.filter((p) => p && isPriceValue(p.price)).map((p) => ({ date: p.date, price: p.price }))
  const pieces = []
  let run = []
  for (const point of valued) {
    const prev = run.at(-1)
    if (prev && daysBetween(prev.date, point.date) > FAINT_GAP_DAYS) {
      pieces.push({ faint: false, points: run }, { faint: true, points: [prev, point] })
      run = []
    }
    run.push(point)
  }
  if (run.length) pieces.push({ faint: false, points: run })
  return pieces
}

/** 값이 없는 날(응답에 없는 날짜 포함)을 가리켰을 때의 안내 */
export const NO_TRADE_TEXT = '거래 없음'

/**
 * 차트에서 한 날짜를 가리켰을 때의 실제 가격 글자. 관측 기간(첫 점~마지막 점) 안에서 값이 없거나 응답에 없는 날은 값을 지어내지 않고 "거래 없음"이다.
 * 기간 밖(예측만 있는 날)은 null: 실제 값에 대해 말하지 않는다.
 */
export function describeActualOn(points, date, currency = 'KRW') {
  if (!points.length || !(date >= points[0].date && date <= points.at(-1).date)) return null
  const row = points.find((p) => p.date === date)
  return isPriceValue(row?.price) ? formatPrice(row.price, currency) : NO_TRADE_TEXT
}

/**
 * 같은 화면의 품목 목록에서 한 품목의 보조 글자를 정한다 (v5.1 수정: 시안에는 "1kg"처럼 단위만 있다).
 * 이름이 같은 품목이 또 있으면 구분에 필요한 만큼(종류·등급 중 서로 다른 것)을 단위 앞에 붙인다. 없으면 단위만이다.
 * @param {{ name: string, kind?: string|null, grade?: string|null, unit?: string|null }} item
 * @param {{ name: string, kind?: string|null, grade?: string|null }[]} items 같은 화면에 나오는 품목들(자기 자신 포함)
 * @param {string|null} [unit] 가격 줄처럼 단위를 따로 받은 경우
 */
export function itemMeta(item, items, unit = item.unit) {
  const same = items.filter((other) => other !== item && other.name === item.name)
  const differs = (key) => same.some((other) => (other[key] ?? null) !== (item[key] ?? null))
  const kind = item.kind && item.kind !== item.name && differs('kind') ? item.kind : null
  const grade = item.grade && differs('grade') ? item.grade : null
  return [kind, grade, unit].filter(Boolean).join(' · ')
}

/** 축 눈금 간격을 1·2·5·10 × 10^n 으로 맞춘다. */
export function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

/**
 * 차트 y축 범위. 값이 모두 같으면(0 포함) 위아래로 여유를 둬 max > min 을 보장한다.
 * 값이 모두 0 이상이면 축을 0 아래로 내리지 않는다. 값이 없으면 null.
 * @param {number[]} values 유효한 가격만
 * @returns {{ min: number, max: number, step: number } | null}
 */
export function priceAxisDomain(values) {
  const valid = values.filter(isPriceValue)
  if (!valid.length) return null
  let min = Math.min(...valid)
  let max = Math.max(...valid)
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1
    max += pad
    min = min >= 0 ? Math.max(0, min - pad) : min - pad
  }
  const step = niceStep((max - min) / 3)
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step }
}

/** domain 안의 값을 SVG y 좌표로 바꾼다 (위가 큰 값). */
export function scalePriceY(domain, value, top, height) {
  return top + height - ((value - domain.min) / (domain.max - domain.min)) * height
}

/** 상태별 개수와 최저·최고·최근 값 요약 (차트 대체 텍스트용) */
export function summarizePoints(points) {
  const valued = points.filter((p) => isPriceValue(p.price))
  const statusCounts = {}
  for (const p of points) {
    if (isPriceValue(p.price)) continue
    const key = p.status ?? 'UNKNOWN'
    statusCounts[key] = (statusCounts[key] ?? 0) + 1
  }
  const pick = (cmp) => valued.reduce((best, p) => (best === null || cmp(p.price, best.price) ? p : best), null)
  return {
    total: points.length,
    valuedCount: valued.length,
    missingCount: points.length - valued.length,
    statusCounts,
    min: pick((a, b) => a < b),
    max: pick((a, b) => a > b),
    last: valued.at(-1) ?? null,
    first: points[0]?.date ?? null,
    end: points.at(-1)?.date ?? null,
  }
}

export function formatPrice(value, currency = 'KRW') {
  if (!isPriceValue(value)) return '—'
  if (currency === 'KRW') return `${Math.round(value).toLocaleString('ko-KR')}원`
  return `${value.toLocaleString('ko-KR')} ${currency}`
}

/**
 * 직전 비교 대비 변동. 현재 가격이나 비교 가능한 이전 관측이 없으면 API가 null을 주므로 '비교 불가'.
 * changeRate는 퍼센트 값(예: 3.2 → 3.2%)으로 해석한다 (v2 예시 기준, 계약 확정 시 확인).
 */
export function formatChange(changeAmount, changeRate, currency = 'KRW') {
  if (!isPriceValue(changeAmount)) return { text: '비교 불가', direction: 'none' }
  const direction = changeAmount > 0 ? 'up' : changeAmount < 0 ? 'down' : 'flat'
  const sign = changeAmount > 0 ? '+' : changeAmount < 0 ? '−' : ''
  const amount = formatPrice(Math.abs(changeAmount), currency)
  const rate = isPriceValue(changeRate) ? ` (${sign}${Math.abs(changeRate).toFixed(1)}%)` : ''
  return { text: `${sign}${amount}${rate}`, direction }
}

/**
 * v5.1 등락 문장 (SCRUM-131, 수정 시안 SCRUM-156): "60원 내렸어요"·"120원 올랐어요"·"어제와 같아요"(비교일이 관측일의 전날이 아니면 "이전과 같아요").
 * 이 문장(text)은 화면에 보이지 않고 읽히게만 둔다(visually-hidden). 눈에 보이는 것은 shown이다: "▼ 60원"·"▲ 120원"·"-"(같음).
 * 화살표(arrow)는 장식이라 따로 주고, 방향은 text에 담는다(색과 기호만으로 뜻을 전하지 않는다).
 * @param {number|null} changeAmount
 * @param {{ date?: string|null, comparisonDate?: string|null, currency?: string }} [context] date는 이 값의 관측일
 * @returns {{ direction: 'up'|'down'|'flat'|'none', arrow: string, amount: string, shown: string, text: string }}
 */
export function describeChange(changeAmount, { date, comparisonDate, currency = 'KRW' } = {}) {
  if (!isPriceValue(changeAmount)) return { direction: 'none', arrow: '', amount: '', shown: '비교 불가', text: '비교 불가' }
  if (changeAmount === 0) {
    return {
      direction: 'flat',
      arrow: '',
      amount: '',
      shown: '-',
      text: daysBetween(comparisonDate, date) === 1 ? '어제와 같아요' : '이전과 같아요',
    }
  }
  const up = changeAmount > 0
  const amount = formatPrice(Math.abs(changeAmount), currency)
  return {
    direction: up ? 'up' : 'down',
    arrow: up ? '▲' : '▼',
    amount,
    shown: `${up ? '▲' : '▼'} ${amount}`,
    text: `${amount} ${up ? '올랐어요' : '내렸어요'}`,
  }
}

/** 비교 기준일 문장: 전날이면 "전날(12.10)과 비교", 아니면 "이전(12.01)과 비교". 비교일이 없으면 빈 문자열 */
export function describeComparison(comparisonDate, date) {
  if (Number.isNaN(dateToMs(comparisonDate))) return ''
  return `${daysBetween(comparisonDate, date) === 1 ? '전날' : '이전'}(${formatShortDate(comparisonDate)})과 비교`
}

/** 등락률 보조 글자: "+2.4%"·"−2.4%". 값이 없으면 빈 문자열 */
export function formatRate(changeRate) {
  if (!isPriceValue(changeRate)) return ''
  return `${changeRate > 0 ? '+' : changeRate < 0 ? '−' : ''}${Math.abs(changeRate).toFixed(1)}%`
}

/**
 * 예측점(I-4)의 참고 범위. 하한·상한이 둘 다 0 이상의 숫자이고 하한 ≤ 예측값 ≤ 상한일 때만 쓴다.
 * 한쪽만 있거나 앞뒤가 맞지 않는 값은 범위가 없는 것으로 본다(값을 지어내지 않는다).
 * @returns {{ lowerBound: number, upperBound: number } | null}
 */
export function predictionRange(point) {
  const { price, lowerBound, upperBound } = point ?? {}
  if (![price, lowerBound, upperBound].every(isPriceValue)) return null
  if (lowerBound < 0 || lowerBound > price || price > upperBound) return null
  return { lowerBound, upperBound }
}

/** 예측값 표기: '3,200원 (2,900~3,600원)'. 범위가 없으면 값만. */
export function formatPrediction(point, currency = 'KRW') {
  const price = formatPrice(point?.price, currency)
  const range = predictionRange(point)
  if (!range) return price
  const lower = formatPrice(range.lowerBound, currency)
  return `${price} (${currency === 'KRW' ? lower.replace(/원$/, '') : lower}~${formatPrice(range.upperBound, currency)})`
}

/** 기준일에서 대상일까지를 쉬운 말로: 1일 뒤 · 1주 뒤 · 2주 뒤 · 4주 뒤 */
export function horizonLabel(baseDate, date) {
  const days = daysBetween(baseDate, date)
  if (!Number.isInteger(days) || days < 1) return ''
  return days % 7 === 0 ? `${days / 7}주 뒤` : `${days}일 뒤`
}

/** 'YYYY-MM-DD' → '2026.11.27' */
export function formatDate(date) {
  return typeof date === 'string' && DATE_RE.test(date) ? date.replaceAll('-', '.') : '—'
}
export function formatShortDate(date) {
  return typeof date === 'string' && DATE_RE.test(date) ? `${date.slice(5, 7)}.${date.slice(8, 10)}` : '—'
}

/** ISO 시각 → 한국 시간 '2026.11.27 09:10'. 없거나 잘못되면 null */
export function formatCollectedAt(value) {
  if (!value) return null
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms))
  const get = (type) => parts.find((p) => p.type === type)?.value
  return `${get('year')}.${get('month')}.${get('day')} ${get('hour')}:${get('minute')}`
}

/** 출처 표기: source·priceType을 화면 문구로 (v2: KAMIS 일별 소매가) */
export function describeSource({ source, priceType } = {}) {
  const kind = priceType === 'RETAIL' ? '일별 소매가격' : priceType ? `${priceType} 가격` : '가격'
  return `${source || '출처 미상'} ${kind}`
}

/**
 * I-2·I-3 응답의 출처·통화·수집 시각 한 줄.
 * collectedAt null은 '수집 시각을 모름'일 수 있으므로(값은 있음), 자료가 전혀 없을 때만 '수집된 값 없음'이라 한다.
 */
export function formatSourceLine(meta) {
  if (!meta) return ''
  const parts = [`출처: ${describeSource(meta)}`]
  parts.push(meta.currency === 'KRW' ? '단위: 원(KRW)' : `통화: ${meta.currency ?? '미상'}`)
  const collected = formatCollectedAt(meta.collectedAt)
  const hasValues = Boolean(meta.baseDate || meta.latest || meta.items?.length || meta.prices?.length)
  parts.push(collected ? `수집 ${collected}` : hasValues ? '수집 시각 정보 없음' : '아직 수집된 값 없음')
  return parts.join(' · ')
}

/**
 * 그래프 아래의 출처 한 줄 (SCRUM-158): "출처: KAMIS 일별 소매가격". 기간(축에 있음)과 단위(제목 줄에 있음)는 뺀다.
 * 수집 시각은 값이 있을 때만 뒤에 붙이고, 없으면 아무 말도 하지 않는다. 자료가 전혀 없을 때만 "아직 수집된 값 없음".
 */
export function formatChartSourceLine(meta) {
  if (!meta) return ''
  const parts = [`출처: ${describeSource(meta)}`]
  const collected = formatCollectedAt(meta.collectedAt)
  if (collected) parts.push(`수집 ${collected}`)
  else if (!(meta.baseDate || meta.latest || meta.items?.length || meta.prices?.length)) parts.push('아직 수집된 값 없음')
  return parts.join(' · ')
}

/**
 * 가격 화면의 값 이름. 실제(KAMIS)·개발 mock 소스는 이 기본값을 쓰고, 다른 종류의 자료를 보여 주는 소스는
 * source.wording으로 바꾼다 (SCRUM-77).
 */
export const DEFAULT_PRICE_WORDING = Object.freeze({
  /** 구역 제목·차트 이름의 값 이름 */
  price: '소매가',
  /** 차트 범례·툴팁·최근 값의 관측 이름 */
  observed: '실제 가격',
  /** 가격 값 옆에 붙이는 표시. 없으면 null */
  badge: null,
  /** I-2·I-3 응답의 출처 한 줄 */
  sourceLine: formatSourceLine,
  /** 그래프 아래의 출처 한 줄 (SCRUM-158) */
  chartSourceLine: formatChartSourceLine,
})

/** 부호 없는 등락률: "2.4%". 방향은 화살표·글자가 맡는다(수정 시안의 가격 화면). 값이 없으면 빈 문자열 */
export function formatRateAbs(changeRate) {
  return isPriceValue(changeRate) ? `${Math.abs(changeRate).toFixed(1)}%` : ''
}
