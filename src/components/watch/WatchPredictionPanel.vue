<script setup>
import { computed } from 'vue'
import { describePrediction, shortDate, todayKst } from '@/features/watch/watchContract'

/**
 * 출하일 예측 (SCRUM-119, 계약 7장 상태 5종 · v5.1 SCRUM-133). 실측과 섞이지 않게 회색 상자에 "출하일 가격 예측"으로 따로 둔다.
 * AVAILABLE이면 "참고용" 표식과 예측가·기준일·대상일, 그 밖에는 상태 문구만 보인다. 계약에 없는 가격 범위는 만들지 않는다.
 */
const props = defineProps({
  prediction: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
  today: { type: String, default: () => todayKst() },
})
const view = computed(() => describePrediction(props.prediction, props.currency))
const base = computed(() => shortDate(props.prediction.baseDate, props.today))
const target = computed(() => shortDate(props.prediction.targetDate, props.today))
</script>

<template>
  <section class="watch-prediction" :data-status="view.status" aria-label="출하일 가격 예측">
    <p class="watch-prediction__head">
      출하일 가격 예측
      <span v-if="view.available" class="watch-kind watch-kind--prediction">참고용</span>
    </p>
    <template v-if="view.available">
      <p class="watch-prediction__value" data-testid="prediction-price">
        <strong>{{ view.priceText }}</strong>
        <small>기준일 {{ base }}</small>
      </p>
      <p class="watch-prediction__message">{{ target }} 출하일의 예측값이에요. 실제 시세와 다를 수 있어요.</p>
    </template>
    <p v-else class="watch-prediction__message"><strong>{{ view.title }}</strong> · {{ view.message }}</p>
  </section>
</template>
