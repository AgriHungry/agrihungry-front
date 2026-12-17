<script setup>
import { computed } from 'vue'
import { describeActual, shortDate, todayKst } from '@/features/watch/watchContract'
import { describeChange, formatRate } from '@/features/prices/priceFormat'

/**
 * 실측 소매 시세 비교 (SCRUM-119, 계약 6장 상태 7종 · v5.1 SCRUM-133). 기준가(등록할 때)·최신가·관측일·변화량·변화율.
 * 오름·내림은 색만으로 구분하지 않는다: 화살표 + 문구("2,800원 올랐어요") + 등락률의 부호를 함께 보인다.
 * 관측일은 원천 조사일이다(수집 시각이 아니다).
 */
const props = defineProps({
  actual: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
  unit: { type: String, default: '' },
  today: { type: String, default: () => todayKst() },
})
const view = computed(() => describeActual(props.actual, props.currency))
// 등록 뒤 새 관측이 없으면 이름표는 늘 "등록할 때와 비교"이고 값 자리에는 "-"를 둔다(두 줄로 꺾이지 않게, SCRUM-158).
const noNew = computed(() => view.value.status === 'NO_NEW_OBSERVATION')
const change = computed(() => {
  const view_ = view.value
  if (!view_.change || view_.status === 'UNCHANGED') return null
  return { ...describeChange(props.actual.changeAmount, { currency: props.currency }), rate: formatRate(props.actual.changeRate) }
})
</script>

<template>
  <section class="watch-actual" :data-status="view.status" :data-tone="view.tone" aria-label="소매 시세 실측">
    <p class="visually-hidden">소매 시세 · 실측<template v-if="unit">, 원/{{ unit }}</template></p>
    <dl v-if="view.base || view.latest" class="watch-actual__prices">
      <div>
        <dt>기준가<span class="visually-hidden">(등록할 때)</span></dt>
        <dd v-if="view.base"><strong>{{ view.base.priceText }}</strong> <small>{{ shortDate(view.base.date, today) }} 등록</small></dd>
        <dd v-else><span class="watch-actual__none">없음</span></dd>
      </div>
      <div>
        <dt>최신가</dt>
        <dd v-if="view.latest"><strong>{{ view.latest.priceText }}</strong> <small>{{ shortDate(view.latest.date, today) }} 관측</small></dd>
        <dd v-else><span class="watch-actual__none">없음</span></dd>
      </div>
    </dl>
    <div class="watch-actual__line">
      <p class="watch-actual__status" data-testid="actual-status">
        <template v-if="change"><span aria-hidden="true">{{ change.arrow }}</span> {{ change.amount }} <span class="visually-hidden">{{ change.text.slice(change.amount.length).trim() }}</span></template>
        <template v-else-if="noNew"><span aria-hidden="true">-</span><span class="visually-hidden">{{ view.label.replace('등록 후', '등록한 뒤') }}</span></template>
        <template v-else>{{ view.label }}</template>
      </p>
      <p v-if="view.change || noNew" class="watch-actual__basis">등록할 때와 비교<span v-if="change?.rate" class="visually-hidden">, 변동률 {{ change.rate }}</span></p>
    </div>
    <p v-if="!view.change" class="watch-actual__message">{{ view.message }}</p>
  </section>
</template>
