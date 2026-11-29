<script setup>
import { computed } from 'vue'
import { formatDate, formatPrice, isPriceValue, statusLabel } from '@/features/prices/priceFormat'

/** 차트의 원래 값 표 (최근 날짜가 위). 값이 없는 날은 상태를 그대로 보여 준다. */
const props = defineProps({
  points: { type: Array, required: true },
  predictions: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  caption: { type: String, required: true },
})
const rows = computed(() => [...props.points].reverse())
const predictionRows = computed(() => props.predictions.filter((p) => isPriceValue(p.price)))
</script>

<template>
  <details class="price-table">
    <summary>일별 가격 표 보기 ({{ points.length }}일)</summary>
    <div class="price-table__scroll" role="region" tabindex="0" :aria-label="caption">
      <table class="table">
        <caption class="visually-hidden">{{ caption }}</caption>
        <thead>
          <tr>
            <th scope="col">날짜</th>
            <th scope="col">상태</th>
            <th scope="col">가격</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in predictionRows.slice().reverse()" :key="`p${row.date}`" class="is-prediction">
            <td>{{ formatDate(row.date) }}</td>
            <td>예측</td>
            <td>{{ formatPrice(row.price, currency) }}</td>
          </tr>
          <tr v-for="row in rows" :key="row.date" :class="{ 'is-missing': !isPriceValue(row.price) }">
            <td>{{ formatDate(row.date) }}</td>
            <td>{{ statusLabel(row.status) }}</td>
            <td>{{ isPriceValue(row.price) ? formatPrice(row.price, currency) : '값 없음' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>
