<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import {
  dateToMs,
  daysBetween,
  formatDate,
  formatPrediction,
  formatPrice,
  formatShortDate,
  isPriceValue,
  predictionRange,
  priceAxisDomain,
  scalePriceY,
  statusLabel,
  summarizePoints,
  toLineSegments,
} from '@/features/prices/priceFormat'

/**
 * 실측 가격 선 차트 (SVG). 값이 없는 날은 회색 띠로 표시하고 선으로 잇지 않는다.
 * 예측은 값이 있는 날마다 빈 원으로 표시한다. 참고 범위(lowerBound·upperBound)가 있는 점에는 세로 범위 막대를 둔다.
 * 점이 드물어(기준일 +1·7·14·28일) 점 사이를 칠하는 띠는 쓰지 않는다(없는 날의 범위처럼 보인다).
 * baseDate가 있으면 기준일까지의 마지막 실측점에서 예측점들을 점선으로 잇고 "예측" 글자를 둔다(예측 흐름 표시이며 사이 날짜의 값은 없다).
 * baseDate가 없거나 이을 실측점이 없으면 날짜가 하루씩 이어지는 점만 점선으로 잇는다.
 * 같은 값은 아래 요약 문장과 PriceTable(표)로도 제공한다.
 */
const props = defineProps({
  /** 오름차순 { date, price|null, status } */
  points: { type: Array, required: true },
  /** 오름차순 { date, price, lowerBound?, upperBound? } (없으면 []) */
  predictions: { type: Array, default: () => [] },
  /** 예측 기준일. 없으면 null */
  baseDate: { type: String, default: null },
  currency: { type: String, default: 'KRW' },
  unit: { type: String, default: '' },
  label: { type: String, required: true },
  /** 범례·툴팁의 관측 값 이름 */
  observedLabel: { type: String, default: '실측' },
})

const summaryId = useId()
const wrap = ref(null)
const width = ref(340)
const HEIGHT = 220
const PAD_BASE = { top: 12, right: 12, bottom: 26, left: 56 }
/** 눈금 글자(14px) 한 자의 대략 너비. 숫자·쉼표가 8~9px이라 넉넉히 잡는다. */
const TICK_CHAR_PX = 9
let observer = null

onMounted(() => {
  if (!wrap.value) return
  width.value = Math.max(240, Math.round(wrap.value.clientWidth || 340))
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(([entry]) => {
      width.value = Math.max(240, Math.round(entry.contentRect.width))
    })
    observer.observe(wrap.value)
  }
})
onBeforeUnmount(() => observer?.disconnect())

const predictionPoints = computed(() =>
  props.predictions
    .filter((p) => p && isPriceValue(p.price) && !Number.isNaN(dateToMs(p.date)))
    .map((p) => ({ date: p.date, price: p.price, ...predictionRange(p) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
)
const rangePoints = computed(() => predictionPoints.value.filter((p) => predictionRange(p)))
const allDates = computed(() =>
  [...new Set([...props.points.map((p) => p.date), ...predictionPoints.value.map((p) => p.date)])].sort(),
)
const startDate = computed(() => allDates.value[0] ?? null)
const endDate = computed(() => allDates.value.at(-1) ?? null)
const spanDays = computed(() => (startDate.value ? Math.max(1, daysBetween(startDate.value, endDate.value)) : 1))
// 왼쪽 여백은 가장 긴 눈금 글자(예: 100,000)가 잘리지 않게 글자 수에 맞춘다.
const PAD = computed(() => {
  const longest = Math.max(0, ...yTicks.value.map((t) => t.toLocaleString('ko-KR').length))
  return { ...PAD_BASE, left: Math.max(PAD_BASE.left, longest * TICK_CHAR_PX + 14) }
})
const innerW = computed(() => width.value - PAD.value.left - PAD.value.right)
const innerH = HEIGHT - PAD_BASE.top - PAD_BASE.bottom
const dayW = computed(() => innerW.value / spanDays.value)

const domain = computed(() =>
  priceAxisDomain([
    ...props.points.map((p) => p.price),
    ...predictionPoints.value.flatMap((p) => [p.price, p.lowerBound, p.upperBound]),
  ]),
)

const xFor = (date) => PAD.value.left + daysBetween(startDate.value, date) * dayW.value
const yFor = (v) => scalePriceY(domain.value, v, PAD_BASE.top, innerH)

const yTicks = computed(() => {
  if (!domain.value) return []
  const ticks = []
  for (let v = domain.value.min; v <= domain.value.max + 1e-9; v += domain.value.step) ticks.push(v)
  return ticks
})
/** 날짜 눈금 라벨이 겹치지 않는 최소 간격(px): 14px 글자 'MM.DD' 한 칸(약 40px)의 절반 + 이웃 칸 + 여유 */
const TICK_GAP = 72
const xTicks = computed(() => {
  if (!startDate.value) return []
  const middle = allDates.value[Math.floor(allDates.value.length / 2)]
  // 예측점이 드물면 가운데 날짜가 양 끝에 붙을 수 있어, 가까우면 가운데 눈금을 뺀다.
  const roomy = xFor(middle) - xFor(startDate.value) >= TICK_GAP && xFor(endDate.value) - xFor(middle) >= TICK_GAP
  const dates = [...new Set([startDate.value, ...(roomy ? [middle] : []), endDate.value])]
  return dates.map((d, i) => ({ date: d, anchor: i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle' }))
})

const toPath = (segment) => segment.map((p, i) => `${i ? 'L' : 'M'}${xFor(p.date).toFixed(1)},${yFor(p.price).toFixed(1)}`).join(' ')
const actualSegments = computed(() => (domain.value ? toLineSegments(props.points) : []))
const predictionSegments = computed(() => (domain.value ? toLineSegments(predictionPoints.value) : []))
// 예측 흐름: 기준일까지의 마지막 실측점 → 그 뒤의 예측점
const anchor = computed(() => {
  if (!props.baseDate || !predictionPoints.value.length) return null
  return props.points.filter((p) => isPriceValue(p.price) && p.date <= props.baseDate).at(-1) ?? null
})
const flow = computed(() => {
  if (!anchor.value || !domain.value) return null
  const ahead = predictionPoints.value.filter((p) => p.date > anchor.value.date)
  return ahead.length ? [anchor.value, ...ahead] : null
})
// 범위 막대 너비: 가까운 두 점(1일·1주 뒤)의 막대가 되도록 겹치지 않게 하루 폭에 맞춘다.
const barW = computed(() => Math.min(8, Math.max(3, dayW.value * 4)))
const rangeBars = computed(() =>
  domain.value
    ? rangePoints.value.map((p) => ({
        date: p.date,
        x: xFor(p.date),
        top: yFor(p.upperBound),
        bottom: yFor(p.lowerBound),
      }))
    : [],
)
// 이웃 날짜가 없는 점은 선이 없으므로 크게, 이어지는 점은 하루 폭에 맞춰 줄인다.
const predictionMarkers = computed(() =>
  predictionSegments.value.flatMap((segment) =>
    segment.map((p) => ({ ...p, r: segment.length === 1 || dayW.value >= 8 ? 3.5 : 1.5 })),
  ),
)
const missingBands = computed(() =>
  props.points
    .filter((p) => !isPriceValue(p.price))
    .map((p) => ({ date: p.date, x: xFor(p.date) - dayW.value / 2, w: Math.max(dayW.value, 2) })),
)

const predictionSummary = computed(() => {
  const list = predictionPoints.value
  if (!list.length) return []
  const dates = list.map((p) => p.date).sort()
  const line = flow.value ? '마지막 실측값에서 점선으로 연결' : '날짜가 이어지는 구간만 점선'
  const parts = [`예측 ${list.length}건(대상일 ${formatDate(dates[0])}~${formatDate(dates.at(-1))})은 빈 원, ${line}`]
  if (rangePoints.value.length) parts.push('세로 막대는 참고용 범위')
  const overlap = list.filter((p) => byDate.value.has(p.date)).length
  if (overlap) parts.push(`${props.observedLabel}과 날짜가 겹치는 예측 ${overlap}건은 두 값을 따로 표시`)
  return parts
})
// 점이 적을 때(운영은 네 점)는 값과 범위도 읽어 준다. 화면에는 아래 "참고용 예측" 상자와 표에 있으므로 숨긴다.
const predictionValues = computed(() => {
  const list = predictionPoints.value
  if (!list.length || list.length > 8) return ''
  return ` ${list.map((p) => `${formatShortDate(p.date)} 예측 ${formatPrediction(p, props.currency)}`).join(', ')}.`
})
const summary = computed(() => summarizePoints(props.points))
const summaryText = computed(() => {
  const s = summary.value
  if (!s.total) return `${[`${props.label}: 기간 안에 관측이 없습니다`, ...predictionSummary.value].join('. ')}.`
  const money = (p) => `${formatPrice(p.price, props.currency)}(${formatShortDate(p.date)})`
  const parts = [`${props.label}, ${formatShortDate(s.first)}~${formatShortDate(s.end)} 관측 ${s.total}일`]
  if (s.valuedCount) parts.push(`최저 ${money(s.min)}, 최고 ${money(s.max)}, 최근 ${money(s.last)}`)
  else parts.push('가격이 있는 날이 없습니다')
  const missing = Object.entries(s.statusCounts).map(([k, n]) => `${statusLabel(k)} ${n}일`)
  if (missing.length) parts.push(`값 없음 ${s.missingCount}일(${missing.join(', ')}), 선으로 잇지 않음`)
  parts.push(...predictionSummary.value)
  return `${parts.join('. ')}.`
})

// hover: 가장 가까운 날짜의 실측·예측 값을 보여 준다
const hoverDate = ref(null)
const byDate = computed(() => new Map(props.points.map((p) => [p.date, p])))
const predByDate = computed(() => new Map(predictionPoints.value.map((p) => [p.date, p])))
function onPointer(event) {
  if (!startDate.value) return
  const rect = event.currentTarget.getBoundingClientRect()
  const x = ((event.clientX - rect.left) / rect.width) * width.value
  const offset = Math.round((x - PAD.value.left) / dayW.value)
  const clamped = Math.min(spanDays.value, Math.max(0, offset))
  const candidate = new Date(Date.parse(`${startDate.value}T00:00:00Z`) + clamped * 86_400_000).toISOString().slice(0, 10)
  if (byDate.value.has(candidate) || predByDate.value.has(candidate)) hoverDate.value = candidate
  else hoverDate.value = nearestPrediction(x)
}
/** 드문 예측점은 하루 폭이 좁아 정확히 가리키기 어려우므로 가까운 점을 잡는다. */
const SNAP_PX = 8
function nearestPrediction(x) {
  let best = null
  for (const p of predictionPoints.value) {
    const distance = Math.abs(xFor(p.date) - x)
    if (distance <= SNAP_PX && (best === null || distance < best.distance)) best = { date: p.date, distance }
  }
  return best?.date ?? null
}
const hover = computed(() => {
  if (!hoverDate.value) return null
  const actual = byDate.value.get(hoverDate.value)
  const predicted = predByDate.value.get(hoverDate.value)
  const x = xFor(hoverDate.value)
  return {
    x,
    // 범위까지 적은 툴팁(약 200px)이 카드 밖으로 나가지 않게 양 끝에서 안쪽에 둔다.
    left: `${Math.min(Math.max((x / width.value) * 100, 34), 66)}%`,
    date: hoverDate.value,
    actual: actual
      ? isPriceValue(actual.price)
        ? formatPrice(actual.price, props.currency)
        : `값 없음 · ${statusLabel(actual.status)}`
      : null,
    predicted: predicted ? formatPrediction(predicted, props.currency) : null,
  }
})
</script>

<template>
  <figure class="price-chart">
    <div ref="wrap" class="price-chart__plot">
      <svg
        v-if="domain"
        :viewBox="`0 0 ${width} ${HEIGHT}`"
        :width="width"
        :height="HEIGHT"
        role="img"
        :aria-labelledby="summaryId"
        @pointermove="onPointer"
        @pointerleave="hoverDate = null"
      >
        <g class="price-chart__grid">
          <template v-for="t in yTicks" :key="t">
            <line :x1="PAD.left" :x2="width - PAD.right" :y1="yFor(t)" :y2="yFor(t)" />
            <text :x="PAD.left - 6" :y="yFor(t)" text-anchor="end" dominant-baseline="middle">
              {{ t.toLocaleString('ko-KR') }}
            </text>
          </template>
          <text
            v-for="t in xTicks"
            :key="t.date"
            :x="xFor(t.date)"
            :y="HEIGHT - 6"
            :text-anchor="t.anchor"
          >
            {{ formatShortDate(t.date) }}
          </text>
        </g>
        <rect
          v-for="band in missingBands"
          :key="band.date"
          class="price-chart__missing"
          :x="band.x"
          :y="PAD.top"
          :width="band.w"
          :height="innerH"
        />
        <g v-for="bar in rangeBars" :key="`r${bar.date}`" class="price-chart__range">
          <rect :x="bar.x - barW / 2" :y="bar.top" :width="barW" :height="Math.max(1, bar.bottom - bar.top)" />
          <line :x1="bar.x - barW / 2 - 1" :x2="bar.x + barW / 2 + 1" :y1="bar.top" :y2="bar.top" />
          <line :x1="bar.x - barW / 2 - 1" :x2="bar.x + barW / 2 + 1" :y1="bar.bottom" :y2="bar.bottom" />
        </g>
        <path v-if="flow" class="price-chart__prediction" :d="toPath(flow)" />
        <template v-for="(seg, i) in flow ? [] : predictionSegments" :key="`p${i}`">
          <path v-if="seg.length > 1" class="price-chart__prediction" :d="toPath(seg)" />
        </template>
        <template v-for="(seg, i) in actualSegments" :key="`a${i}`">
          <path v-if="seg.length > 1" class="price-chart__line" :d="toPath(seg)" />
          <circle v-else class="price-chart__dot" :cx="xFor(seg[0].date)" :cy="yFor(seg[0].price)" r="3" />
        </template>
        <circle
          v-for="m in predictionMarkers"
          :key="`pm${m.date}`"
          class="price-chart__prediction-dot"
          :cx="xFor(m.date)"
          :cy="yFor(m.price)"
          :r="m.r"
        />
        <g v-if="flow" class="price-chart__ahead">
          <line :x1="xFor(anchor.date)" :x2="xFor(anchor.date)" :y1="PAD.top" :y2="PAD.top + innerH" />
          <text :x="width - PAD.right" :y="PAD.top + 10" text-anchor="end">예측 →</text>
        </g>
        <line v-if="hover" class="price-chart__cursor" :x1="hover.x" :x2="hover.x" :y1="PAD.top" :y2="PAD.top + innerH" />
      </svg>
      <p v-else class="price-chart__none">기간 안에 가격이 있는 날이 없어 선을 그릴 수 없습니다.</p>
      <div v-if="hover" class="price-chart__tooltip" :style="{ left: hover.left }" aria-hidden="true">
        <strong>{{ formatShortDate(hover.date) }}</strong>
        <span v-if="hover.actual">{{ observedLabel }} {{ hover.actual }}</span>
        <span v-if="hover.predicted">예측 {{ hover.predicted }}</span>
      </div>
    </div>
    <ul class="price-chart__legend" aria-hidden="true">
      <li><span class="swatch swatch--line"></span>{{ observedLabel }} ({{ unit }})</li>
      <li v-if="predictionPoints.length">
        <span v-if="flow" class="swatch swatch--flow"></span><span class="swatch swatch--prediction"></span>예측 ({{ flow ? '점선·' : '' }}빈 원)
      </li>
      <li v-if="rangeBars.length"><span class="swatch swatch--range"></span>참고용 범위 (세로 막대)</li>
      <li v-if="missingBands.length"><span class="swatch swatch--missing"></span>값 없음 (휴장·미거래·수집 실패·결측)</li>
    </ul>
    <figcaption :id="summaryId" class="price-chart__summary">
      {{ summaryText }}<span v-if="predictionValues" class="visually-hidden">{{ predictionValues }}</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.price-chart {
  margin: 0;
}
.price-chart__plot {
  position: relative;
  width: 100%;
}
.price-chart__plot svg {
  display: block;
  max-width: 100%;
  height: auto;
  touch-action: pan-y;
}
.price-chart__grid line {
  stroke: var(--color-border);
  stroke-width: 1;
}
.price-chart__grid text {
  fill: var(--color-muted);
  font-size: var(--font-size-small);
}
.price-chart__line {
  fill: none;
  stroke: var(--chart-actual);
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.price-chart__dot {
  fill: var(--chart-actual);
}
.price-chart__prediction {
  fill: none;
  stroke: var(--chart-prediction);
  stroke-width: 2;
  stroke-dasharray: 5 4;
}
.price-chart__prediction-dot {
  fill: var(--color-surface);
  stroke: var(--chart-prediction);
  stroke-width: 1.5;
}
.price-chart__missing {
  fill: var(--chart-missing);
}
.price-chart__range rect {
  fill: var(--chart-prediction);
  fill-opacity: 0.18;
}
.price-chart__range line {
  stroke: var(--chart-prediction);
  stroke-width: 1.5;
}
.price-chart__ahead line {
  stroke: var(--chart-prediction);
  stroke-width: 1;
  stroke-dasharray: 2 3;
}
.price-chart__ahead text {
  fill: var(--chart-prediction);
  font-size: var(--font-size-small);
  font-weight: 700;
}
.price-chart__cursor {
  stroke: var(--color-muted);
  stroke-width: 1;
}
.price-chart__none {
  margin: 0;
  padding: 24px 8px;
  text-align: center;
  color: var(--color-muted);
}
.price-chart__tooltip {
  position: absolute;
  top: 4px;
  transform: translateX(-50%);
  z-index: 1;
  display: flex;
  flex-direction: column;
  padding: 4px 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  font-size: var(--font-size-small);
  pointer-events: none;
  white-space: nowrap;
}
.price-chart__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  font-size: var(--font-size-small);
  color: var(--color-muted);
}
.swatch {
  display: inline-block;
  width: 16px;
  height: 10px;
  margin-right: 4px;
  vertical-align: middle;
}
.swatch--line {
  border-top: 2px solid var(--chart-actual);
  height: 0;
}
.swatch--prediction {
  width: 8px;
  height: 8px;
  border: 1.5px solid var(--chart-prediction);
  border-radius: 50%;
}
.swatch--missing {
  background: var(--chart-missing);
}
.swatch--flow {
  height: 0;
  border-top: 2px dashed var(--chart-prediction);
}
.swatch--range {
  width: 8px;
  height: 14px;
  border-block: 2px solid var(--chart-prediction);
  background: color-mix(in srgb, var(--chart-prediction) 18%, transparent);
}
.price-chart__summary {
  margin-top: 8px;
  font-size: 0.875rem;
  color: var(--color-muted);
}
</style>
