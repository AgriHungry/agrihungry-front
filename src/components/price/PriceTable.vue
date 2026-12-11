<script setup>
import { computed } from 'vue'
import { formatDate, formatPrediction, formatPrice, isPriceValue, statusLabel } from '@/features/prices/priceFormat'

/**
 * 차트의 원래 값 표 (최근 날짜가 위). 값이 없는 날은 상태를 그대로 보여 준다.
 * 예측은 응답에 있는 점만 넣고, 참고 범위가 있으면 값 옆에 함께 적는다. 실측과 날짜가 같으면 합치지 않고 예측 행과 실측 행을 나란히 둔다.
 */
const props = defineProps({
  points: { type: Array, required: true },
  predictions: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  caption: { type: String, required: true },
})
const predictionRows = computed(() => props.predictions.filter((p) => isPriceValue(p.price)))
const rows = computed(() =>
  [
    ...predictionRows.value.map((p) => ({ ...p, predicted: true })),
    ...props.points.map((p) => ({ date: p.date, price: p.price, status: p.status, predicted: false })),
  ].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.predicted - a.predicted)),
)
</script>

<template>
  <details class="price-table">
    <summary>
      <span>일별 가격 표 ({{ points.length }}일<template v-if="predictionRows.length"> · 예측 {{ predictionRows.length }}건</template>)</span>
      <!-- 펼침 상태는 summary가 알리므로 단추 모양의 글자는 읽지 않는다. -->
      <span class="price-table__toggle" aria-hidden="true">
        <span class="price-table__open">표 펼쳐 보기 ▼</span><span class="price-table__close">표 접기 ▲</span>
      </span>
    </summary>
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
          <tr
            v-for="row in rows"
            :key="`${row.predicted ? 'p' : 'a'}${row.date}`"
            :class="{ 'is-prediction': row.predicted, 'is-missing': !isPriceValue(row.price) }"
          >
            <td>{{ formatDate(row.date) }}</td>
            <td>{{ row.predicted ? '예측' : statusLabel(row.status) }}</td>
            <td>{{ !isPriceValue(row.price) ? '값 없음' : row.predicted ? formatPrediction(row, currency) : formatPrice(row.price, currency) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </details>
</template>
