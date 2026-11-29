<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import {
  dateToMs,
  daysBetween,
  formatPrice,
  formatShortDate,
  isPriceValue,
  statusLabel,
  summarizePoints,
  toLineSegments,
} from '@/features/prices/priceFormat'

/**
 * 실측 가격 선 차트 (SVG). 값이 없는 날은 회색 띠로 표시하고 선으로 잇지 않는다.
 * 예측은 점선이며 신뢰구간은 그리지 않는다 (검증된 구간이 없음).
 * 같은 값은 아래 요약 문장과 PriceTable(표)로도 제공한다.
 */
const props = defineProps({
  /** 오름차순 { date, price|null, status } */
  points: { type: Array, required: true },
  /** 오름차순 { date, price } (없으면 []) */
  predictions: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  unit: { type: String, default: '' },
  label: { type: String, required: true },
})

const summaryId = useId()
const wrap = ref(null)
const width = ref(340)
const HEIGHT = 220
const PAD = { top: 12, right: 12, bottom: 26, left: 56 }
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
    .map((p) => ({ date: p.date, price: p.price })),
)
const allDates = computed(() => [...props.points.map((p) => p.date), ...predictionPoints.value.map((p) => p.date)].sort())
const startDate = computed(() => allDates.value[0] ?? null)
const endDate = computed(() => allDates.value.at(-1) ?? null)
const spanDays = computed(() => (startDate.value ? Math.max(1, daysBetween(startDate.value, endDate.value)) : 1))
const innerW = computed(() => width.value - PAD.left - PAD.right)
const innerH = HEIGHT - PAD.top - PAD.bottom
const dayW = computed(() => innerW.value / spanDays.value)

const domain = computed(() => {
  const values = [...props.points.filter((p) => isPriceValue(p.price)).map((p) => p.price), ...predictionPoints.value.map((p) => p.price)]
  if (!values.length) return null
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    min *= 0.9
    max *= 1.1
  }
  const step = niceStep((max - min) / 3)
  return { min: Math.floor(min / step) * step, max: Math.ceil(max / step) * step, step }
})

function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
}

const xFor = (date) => PAD.left + daysBetween(startDate.value, date) * dayW.value
const yFor = (v) => PAD.top + innerH - ((v - domain.value.min) / (domain.value.max - domain.value.min)) * innerH

const yTicks = computed(() => {
  if (!domain.value) return []
  const ticks = []
  for (let v = domain.value.min; v <= domain.value.max + 1e-9; v += domain.value.step) ticks.push(v)
  return ticks
})
const xTicks = computed(() => {
  if (!startDate.value) return []
  const dates = [...new Set([startDate.value, allDates.value[Math.floor(allDates.value.length / 2)], endDate.value])]
  return dates.map((d, i) => ({ date: d, anchor: i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle' }))
})

const toPath = (segment) => segment.map((p, i) => `${i ? 'L' : 'M'}${xFor(p.date).toFixed(1)},${yFor(p.price).toFixed(1)}`).join(' ')
const actualSegments = computed(() => (domain.value ? toLineSegments(props.points) : []))
const predictionSegments = computed(() => (domain.value ? toLineSegments(predictionPoints.value) : []))
const missingBands = computed(() =>
  props.points
    .filter((p) => !isPriceValue(p.price))
    .map((p) => ({ date: p.date, x: xFor(p.date) - dayW.value / 2, w: Math.max(dayW.value, 2) })),
)

const summary = computed(() => summarizePoints(props.points))
const summaryText = computed(() => {
  const s = summary.value
  if (!s.total) return `${props.label}: 기간 안에 관측이 없습니다.`
  const money = (p) => `${formatPrice(p.price, props.currency)}(${formatShortDate(p.date)})`
  const parts = [`${props.label}, ${formatShortDate(s.first)}~${formatShortDate(s.end)} 관측 ${s.total}일`]
  if (s.valuedCount) parts.push(`최저 ${money(s.min)}, 최고 ${money(s.max)}, 최근 ${money(s.last)}`)
  else parts.push('가격이 있는 날이 없습니다')
  const missing = Object.entries(s.statusCounts).map(([k, n]) => `${statusLabel(k)} ${n}일`)
  if (missing.length) parts.push(`값 없음 ${s.missingCount}일(${missing.join(', ')}), 선으로 잇지 않음`)
  if (predictionPoints.value.length) parts.push(`예측 ${predictionPoints.value.length}일은 점선`)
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
  const offset = Math.round((x - PAD.left) / dayW.value)
  const clamped = Math.min(spanDays.value, Math.max(0, offset))
  const candidate = new Date(Date.parse(`${startDate.value}T00:00:00Z`) + clamped * 86_400_000).toISOString().slice(0, 10)
  hoverDate.value = byDate.value.has(candidate) || predByDate.value.has(candidate) ? candidate : null
}
const hover = computed(() => {
  if (!hoverDate.value) return null
  const actual = byDate.value.get(hoverDate.value)
  const predicted = predByDate.value.get(hoverDate.value)
  const x = xFor(hoverDate.value)
  return {
    x,
    left: `${Math.min(Math.max((x / width.value) * 100, 18), 82)}%`,
    date: hoverDate.value,
    actual: actual
      ? isPriceValue(actual.price)
        ? formatPrice(actual.price, props.currency)
        : `값 없음 · ${statusLabel(actual.status)}`
      : null,
    predicted: predicted ? formatPrice(predicted.price, props.currency) : null,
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
        <path v-for="(seg, i) in predictionSegments" :key="`p${i}`" class="price-chart__prediction" :d="toPath(seg)" />
        <template v-for="(seg, i) in actualSegments" :key="`a${i}`">
          <path v-if="seg.length > 1" class="price-chart__line" :d="toPath(seg)" />
          <circle v-else class="price-chart__dot" :cx="xFor(seg[0].date)" :cy="yFor(seg[0].price)" r="3" />
        </template>
        <line v-if="hover" class="price-chart__cursor" :x1="hover.x" :x2="hover.x" :y1="PAD.top" :y2="PAD.top + innerH" />
      </svg>
      <p v-else class="price-chart__none">기간 안에 가격이 있는 날이 없어 선을 그릴 수 없습니다.</p>
      <div v-if="hover" class="price-chart__tooltip" :style="{ left: hover.left }" aria-hidden="true">
        <strong>{{ formatShortDate(hover.date) }}</strong>
        <span v-if="hover.actual">실측 {{ hover.actual }}</span>
        <span v-if="hover.predicted">예측 {{ hover.predicted }}</span>
      </div>
    </div>
    <ul class="price-chart__legend" aria-hidden="true">
      <li><span class="swatch swatch--line"></span>실측 ({{ unit }})</li>
      <li v-if="predictionPoints.length"><span class="swatch swatch--prediction"></span>예측</li>
      <li v-if="missingBands.length"><span class="swatch swatch--missing"></span>값 없음 (휴장·미거래·수집 실패·결측)</li>
    </ul>
    <figcaption :id="summaryId" class="price-chart__summary">{{ summaryText }}</figcaption>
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
  font-size: 11px;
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
.price-chart__missing {
  fill: var(--chart-missing);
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
  display: flex;
  flex-direction: column;
  padding: 4px 8px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius);
  font-size: 0.8125rem;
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
  font-size: 0.8125rem;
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
  border-top: 2px dashed var(--chart-prediction);
  height: 0;
}
.swatch--missing {
  background: var(--chart-missing);
}
.price-chart__summary {
  margin-top: 8px;
  font-size: 0.875rem;
  color: var(--color-muted);
}
</style>
