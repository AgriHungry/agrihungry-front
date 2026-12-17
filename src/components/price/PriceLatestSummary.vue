<script setup>
import { computed } from 'vue'
import {
  daysBetween,
  describeChange,
  describeComparison,
  formatPrice,
  formatRateAbs,
  formatShortDate,
  isPriceValue,
  statusLabel,
} from '@/features/prices/priceFormat'

/**
 * 가격 화면의 최신 가격 요약 (v5.1, SCRUM-131 · 수정 시안 SCRUM-156): 최신 값·등락, 선택 기간의 최저·최고와 그 날짜.
 * 값은 선택한 지역·품목의 I-3 응답이다. 767px 이하는 위쪽 카드 안, 768px 이상은 오른쪽 열에 놓인다(PriceExplorer).
 * 모바일: "소매가격 (12.11 기준)" · 큰 가격 · 오른쪽 "전날보다 ▼ 60원 (2.4%)". PC: "최신 소매가격 · 12.11 기준" · 가격 · "▼ 60원  전날(12.10)과 비교".
 * 보이는 "▼ 60원"과 별도로 뜻("60원 내렸어요")은 읽히게만 둔다.
 */
const props = defineProps({
  /** I-3 latest */
  latest: { type: Object, default: null },
  /** summarizePoints 결과 */
  summary: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
  periodLabel: { type: String, required: true },
  /** 값 이름: "소매가격" 또는 합성 소스의 이름 */
  priceWord: { type: String, required: true },
  badge: { type: String, default: null },
  /** 지역 · 품목 (화면에는 위 선택 상자에 있어 읽히게만 둔다) */
  target: { type: String, default: '' },
  /** 768px 이상(오른쪽 열) */
  wide: { type: Boolean, default: false },
})
const change = computed(() =>
  describeChange(props.latest?.changeAmount, {
    date: props.latest?.date,
    comparisonDate: props.latest?.comparisonDate,
    currency: props.currency,
  }),
)
const dayWord = computed(() => (daysBetween(props.latest?.comparisonDate, props.latest?.date) === 1 ? '전날' : '이전'))
const rate = computed(() => (change.value.direction === 'up' || change.value.direction === 'down' ? formatRateAbs(props.latest?.changeRate) : ''))
const basis = computed(() => describeComparison(props.latest?.comparisonDate, props.latest?.date))
const ends = computed(() => [
  { key: 'low', label: '최저', point: props.summary.min },
  { key: 'high', label: '최고', point: props.summary.max },
])
</script>

<template>
  <div class="price-latest" :class="{ 'price-latest--wide': wide }">
    <p class="price-latest__label">
      <template v-if="wide">최신 {{ priceWord }} · {{ formatShortDate(latest?.date) }} 기준</template>
      <template v-else>{{ priceWord }} ({{ formatShortDate(latest?.date) }} 기준)</template>
    </p>
    <p class="visually-hidden">{{ target }}</p>
    <div class="price-latest__main">
      <p class="price-latest__value">
        <span v-if="badge" class="status-badge">{{ badge }}</span>
        <template v-if="isPriceValue(latest?.price)">{{ formatPrice(latest.price, currency) }}</template>
        <span v-else class="price-latest__none">값 없음 · {{ statusLabel(latest?.status) }}</span>
      </p>
      <div class="price-latest__compare">
        <p class="price-latest__change" :data-direction="change.direction">
          <template v-if="change.direction === 'none'">{{ change.text }}</template>
          <template v-else>
            <span v-if="!wide" class="price-latest__than" aria-hidden="true">{{ dayWord }}보다 </span>
            <span aria-hidden="true" class="price-latest__shown">{{ change.shown }}<template v-if="!wide && rate"> ({{ rate }})</template></span>
            <span class="visually-hidden"
              ><template v-if="change.direction !== 'flat'">{{ dayWord }}보다 </template>{{ change.text }}<template v-if="rate"> ({{ rate }})</template></span
            >
          </template>
        </p>
        <p v-if="wide && basis" class="price-latest__basis">{{ basis }}</p>
      </div>
    </div>
    <dl class="price-range">
      <div v-for="end in ends" :key="end.key" :class="`price-range__${end.key}`">
        <dt>{{ periodLabel }} {{ end.label }}</dt>
        <dd>
          <strong>{{ end.point ? formatPrice(end.point.price, currency) : '—' }}</strong>
          <small v-if="end.point">{{ formatShortDate(end.point.date) }}</small>
        </dd>
      </div>
    </dl>
  </div>
</template>
