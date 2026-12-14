<script setup>
import { computed, ref } from 'vue'
import {
  daysBetween,
  formatDate,
  formatPrediction,
  formatPrice,
  formatShortDate,
  isPriceValue,
  statusLabel,
} from '@/features/prices/priceFormat'

/**
 * 차트의 원래 값 표 (최근 날짜가 위). 값이 없는 날은 상태를 그대로 보여 준다.
 * 예측은 응답에 있는 점만 넣고, 참고 범위가 있으면 값 옆에 함께 적는다. 실측과 날짜가 같으면 합치지 않고 예측 행과 실측 행을 나란히 둔다.
 * v5.1(SCRUM-131): 767px 이하는 접힌 카드(details), 768px 이상은 펼친 카드이고 "전날 대비" 칸이 있다.
 * 처음에는 실측 몇 날만 보이고(예측 행은 모두) "더 보기"로 이어서 편다.
 */
const PAGE = 30
const props = defineProps({
  points: { type: Array, required: true },
  predictions: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  caption: { type: String, required: true },
  wide: { type: Boolean, default: false },
})
const predictionRows = computed(() => props.predictions.filter((p) => isPriceValue(p.price)))
const priceOn = computed(() => new Map(props.points.filter((p) => isPriceValue(p.price)).map((p) => [p.date, p.price])))
/** 전날(달력상 하루 앞) 값과의 차이. 전날 값이 없으면 null: 그보다 이전 값과 비교해 "전날"이라 하지 않는다. */
function dayChange(row) {
  if (!isPriceValue(row.price)) return null
  for (const [date, price] of priceOn.value) if (daysBetween(date, row.date) === 1) return row.price - price
  return null
}
const rows = computed(() =>
  [
    ...predictionRows.value.map((p) => ({ ...p, predicted: true })),
    ...props.points.map((p) => ({ date: p.date, price: p.price, status: p.status, predicted: false })),
  ].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.predicted - a.predicted)),
)
const more = ref(0)
const limit = computed(() => (props.wide ? 5 : 7) + more.value)
const visible = computed(() => {
  let actual = 0
  const out = []
  for (const row of rows.value) {
    if (!row.predicted && (actual += 1) > limit.value) break
    out.push(row)
  }
  return out.map((row) => ({ ...row, diff: row.predicted ? null : dayChange(row) }))
})
// 한 해 이상에 걸치면 월·일만으로는 같은 날짜가 두 번 나올 수 있어 연도까지 적는다.
const longSpan = computed(() => rows.value.length > 1 && daysBetween(rows.value.at(-1).date, rows.value[0].date) >= 365)
const dateText = (date) => (longSpan.value ? formatDate(date) : formatShortDate(date))
function priceText(row) {
  return isPriceValue(row.price) ? formatPrice(row.price, props.currency) : '값 없음'
}
// 예측 범위는 값 아래 작은 줄로 둔다. 범위가 없으면 빈 문자열.
function rangeText(row) {
  if (!row.predicted || !isPriceValue(row.price)) return ''
  return formatPrediction(row, props.currency).slice(priceText(row).length)
}
</script>

<template>
  <component :is="wide ? 'section' : 'details'" class="price-table">
    <component :is="wide ? 'div' : 'summary'" class="price-table__head">
      <h3 class="price-table__title">일별 가격 표</h3>
      <span class="price-table__count">
        {{ points.length }}일<span v-if="predictionRows.length" :class="{ 'visually-hidden': !wide }"> · 예측 {{ predictionRows.length }}건</span>
        <!-- 펼침 상태는 summary가 알리므로 "펼치기·접기" 글자는 읽지 않는다. -->
        <span v-if="!wide" class="price-table__toggle" aria-hidden="true">
          · <span class="price-table__open">펼치기</span><span class="price-table__close">접기</span>
          <svg viewBox="0 0 24 24" width="14" height="14" focusable="false">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </span>
    </component>
    <div class="price-table__body">
      <table class="table">
        <caption class="visually-hidden">{{ caption }}</caption>
        <thead>
          <tr>
            <th scope="col">날짜</th>
            <th scope="col">상태</th>
            <th scope="col">가격</th>
            <th v-if="wide" scope="col">전날 대비</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in visible"
            :key="`${row.predicted ? 'p' : 'a'}${row.date}`"
            :class="{ 'is-prediction': row.predicted, 'is-missing': !isPriceValue(row.price) }"
          >
            <td>{{ dateText(row.date) }}</td>
            <td><span v-if="row.predicted" class="price-table__tag">예측 · 참고용</span><template v-else>{{ statusLabel(row.status) }}</template></td>
            <td>{{ priceText(row) }}<span v-if="rangeText(row)" class="price-table__range">{{ rangeText(row) }}</span></td>
            <td v-if="wide" class="price-table__diff" :data-direction="row.diff > 0 ? 'up' : row.diff < 0 ? 'down' : 'flat'">
              <template v-if="row.diff">
                <span aria-hidden="true">{{ row.diff > 0 ? '▲ ' : '▼ ' }}</span><span class="visually-hidden">{{ row.diff > 0 ? '오름 ' : '내림 ' }}</span>{{ formatPrice(Math.abs(row.diff), currency) }}
              </template>
              <template v-else-if="isPriceValue(row.price) && !row.predicted">
                <span aria-hidden="true">—</span><span class="visually-hidden">{{ row.diff === 0 ? '같음' : '비교 불가' }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <button v-if="visible.length < rows.length" type="button" class="price-more" @click="more += PAGE">더 보기</button>
    </div>
  </component>
</template>
