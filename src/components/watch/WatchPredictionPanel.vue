<script setup>
import { computed } from 'vue'
import { describePrediction } from '@/features/watch/watchContract'

/**
 * 출하일 예측 (SCRUM-119, 계약 7장 상태 5종). 실측과 섞이지 않게 점선 테두리·파랑 계열·"예측" 표기로 구분한다
 * (가격 차트의 예측=파랑 점선 규칙과 같다). AVAILABLE이면 예측가·기준일·대상일, 그 밖에는 상태 문구만 보인다.
 */
const props = defineProps({
  prediction: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
})
const view = computed(() => describePrediction(props.prediction, props.currency))
</script>

<template>
  <section class="watch-prediction" :data-status="view.status" aria-label="출하일 가격 예측">
    <p class="watch-prediction__head"><span class="watch-kind watch-kind--prediction">예측</span> {{ view.title }}</p>
    <template v-if="view.available">
      <p class="watch-prediction__value" data-testid="prediction-price">예측가 {{ view.priceText }} <small class="muted">(기준일 {{ view.baseDateText }})</small></p>
      <p class="watch-prediction__message">대상일 {{ view.targetDateText }}(출하 예정일)의 예측값이에요. 실제 시세와 다를 수 있어요.</p>
    </template>
    <p v-else class="watch-prediction__message">{{ view.message }}</p>
  </section>
</template>
