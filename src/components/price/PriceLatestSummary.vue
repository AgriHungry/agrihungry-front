<script setup>
import { computed } from 'vue'
import {
  describeChange,
  describeComparison,
  formatPrice,
  formatRate,
  formatShortDate,
  isPriceValue,
  statusLabel,
} from '@/features/prices/priceFormat'

/**
 * 가격 화면의 최신 가격 요약 (v5.1, SCRUM-131): 최신 값·등락·비교일, 선택 기간의 최저·최고와 그 날짜.
 * 값은 선택한 지역·품목의 I-3 응답이다. 767px 이하는 위쪽 카드 안, 768px 이상은 오른쪽 열에 놓인다(PriceExplorer).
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
})
const change = computed(() =>
  describeChange(props.latest?.changeAmount, {
    date: props.latest?.date,
    comparisonDate: props.latest?.comparisonDate,
    currency: props.currency,
  }),
)
const basis = computed(() =>
  [describeComparison(props.latest?.comparisonDate, props.latest?.date), formatRate(props.latest?.changeRate)].filter(Boolean).join(' · '),
)
const ends = computed(() => [
  { key: 'low', label: '최저', point: props.summary.min },
  { key: 'high', label: '최고', point: props.summary.max },
])
</script>

<template>
  <div class="price-latest">
    <p class="price-latest__label">최신 {{ priceWord }} · {{ formatShortDate(latest?.date) }} 기준</p>
    <p class="visually-hidden">{{ target }}</p>
    <p class="price-latest__value">
      <span v-if="badge" class="status-badge">{{ badge }}</span>
      <template v-if="isPriceValue(latest?.price)">{{ formatPrice(latest.price, currency) }}</template>
      <span v-else class="price-latest__none">값 없음 · {{ statusLabel(latest?.status) }}</span>
    </p>
    <div class="price-latest__compare">
      <p class="price-latest__change" :data-direction="change.direction">
        <span v-if="change.arrow" aria-hidden="true">{{ `${change.arrow} ` }}</span>{{ change.text }}
      </p>
      <p v-if="basis" class="price-latest__basis">{{ basis }}</p>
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
