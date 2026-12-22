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
 * 수정 시안(SCRUM-156): 예측 행(상태 칸 "예측")과 실제 행 사이에 초록 구분선과 가운데 "오늘" 라벨을 둔다.
 * 값이 없는 날: 모바일은 상태 "거래 없음"·가격 "–", PC는 상태 "자료 없음"·가격 "값 없음"(시안 그대로). 실제 상태(휴장·수집 실패 등)는 읽히게만 남긴다.
 * 처음에는 실측 몇 날만 보이고(예측 행은 모두) "더 보기"로 이어서 편다.
 */
const PAGE = 30
const props = defineProps({
  points: { type: Array, required: true },
  predictions: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  caption: { type: String, required: true },
  wide: { type: Boolean, default: false },
  /** 제목 아래 "양파 1kg, 청주" 줄 (수정 시안). 없으면 줄을 두지 않는다 */
  subtitle: { type: String, default: '' },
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
  const rowsOut = out.map((row) => ({ ...row, diff: row.predicted ? null : dayChange(row) }))
  // 예측 행들(위)과 실제 행들(아래)의 경계: 마지막 예측 행 뒤에 "오늘" 구분선을 둔다.
  const edge = rowsOut.findLastIndex((row) => row.predicted)
  return rowsOut.map((row, i) => ({ ...row, todayAfter: i === edge && i < rowsOut.length - 1 }))
})
// 한 해 이상에 걸치면 월·일만으로는 같은 날짜가 두 번 나올 수 있어 연도까지 적는다.
const longSpan = computed(() => rows.value.length > 1 && daysBetween(rows.value.at(-1).date, rows.value[0].date) >= 365)
const dateText = (date) => (longSpan.value ? formatDate(date) : formatShortDate(date))
function priceText(row) {
  return isPriceValue(row.price) ? formatPrice(row.price, props.currency) : props.wide ? '값 없음' : '–'
}
const missingText = computed(() => (props.wide ? '자료 없음' : '거래 없음'))
// 예측 범위는 값 아래 작은 줄로 둔다. 범위가 없으면 빈 배열. 좁은 칸에서는 "~" 뒤에서만 나눌 수 있게 두 조각으로 준다.
function rangeParts(row) {
  if (!row.predicted || !isPriceValue(row.price)) return []
  const text = formatPrediction(row, props.currency).slice(priceText(row).length).trim()
  if (!text) return []
  const cut = text.indexOf('~') + 1
  return [text.slice(0, cut), text.slice(cut)]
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
          <span class="price-table__open">펼치기</span><span class="price-table__close">접기</span>
          <svg viewBox="0 0 24 24" width="14" height="14" focusable="false">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </span>
    </component>
    <div class="price-table__body">
      <!-- 모바일은 펼친 동안만 보인다(접힌 카드에는 제목과 일 수뿐). PC 시안에는 이 줄이 없다. -->
      <p v-if="subtitle && !wide" class="price-table__subtitle">{{ subtitle }}</p>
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
          <template v-for="row in visible" :key="`${row.predicted ? 'p' : 'a'}${row.date}`">
            <tr :class="{ 'is-prediction': row.predicted, 'is-missing': !isPriceValue(row.price), 'is-before-today': row.todayAfter }">
              <td>{{ dateText(row.date) }}</td>
              <td>
                <span v-if="row.predicted" class="price-table__tag">예측<span class="visually-hidden"> · 참고용</span></span>
                <template v-else-if="isPriceValue(row.price)">{{ statusLabel(row.status) }}</template>
                <template v-else>{{ missingText }}<span class="visually-hidden"> ({{ statusLabel(row.status) }})</span></template>
              </td>
              <td>{{ priceText(row) }}<span v-for="parts in [rangeParts(row)].filter((p) => p.length)" :key="parts[0]" class="price-table__range"><span>{{ parts[0] }}</span><wbr /><span>{{ parts[1] }}</span></span></td>
              <td v-if="wide" class="price-table__diff" :data-direction="row.diff > 0 ? 'up' : row.diff < 0 ? 'down' : 'flat'">
                <template v-if="row.diff">
                  <span aria-hidden="true">{{ row.diff > 0 ? '▲ ' : '▼ ' }}</span><span class="visually-hidden">{{ row.diff > 0 ? '오름 ' : '내림 ' }}</span>{{ formatPrice(Math.abs(row.diff), currency) }}
                </template>
                <template v-else-if="isPriceValue(row.price) && !row.predicted">
                  <span aria-hidden="true">—</span><span class="visually-hidden">{{ row.diff === 0 ? '같음' : '비교 불가' }}</span>
                </template>
              </td>
            </tr>
            <!-- 예측 행과 실제 행 사이: 초록 구분선과 가운데 "오늘" 라벨 -->
            <tr v-if="row.todayAfter" class="price-table__today">
              <td :colspan="wide ? 4 : 3"><span class="price-table__today-label">오늘</span></td>
            </tr>
          </template>
        </tbody>
      </table>
      <button v-if="visible.length < rows.length" type="button" class="price-more" @click="more += PAGE">더 보기</button>
    </div>
  </component>
</template>
