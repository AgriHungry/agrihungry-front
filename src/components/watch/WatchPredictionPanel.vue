<script setup>
import { computed } from 'vue'
import { describePrediction, shortDate, todayKst } from '@/features/watch/watchContract'

/**
 * 출하일 예측 (SCRUM-119, 계약 7장 상태 5종 · v5.1 SCRUM-133). 실측과 섞이지 않게 회색 상자에 "출하일 가격 예측"으로 따로 둔다.
 * AVAILABLE이면 "참고용" 표식과 예측가·기준일·대상일, 그 밖에는 상태 문구만 보인다.
 * NO_DATA·OUT_OF_RANGE에 가까운 날짜 예측(nearest)이 있으면 "가까운 날짜 예측가"로 그 날짜의 값을 참고용으로 보여 준다(SCRUM-152, 계산하지 않음). 계약에 없는 가격 범위는 만들지 않는다.
 */
const props = defineProps({
  prediction: { type: Object, required: true },
  currency: { type: String, default: 'KRW' },
  today: { type: String, default: () => todayKst() },
  // 가까운 날짜 예측(SCRUM-152): NO_DATA·OUT_OF_RANGE일 때 화면이 따로 받아 고른 값. 없으면 서버 상태 문구만 보인다.
  nearest: { type: Object, default: null },
})
const view = computed(() => describePrediction(props.prediction, props.currency))
const base = computed(() => shortDate(props.prediction.baseDate, props.today))
const target = computed(() => shortDate(props.prediction.targetDate, props.today))
// SCRUM-169: 안내는 문장마다 줄을 바꾼다. 문구는 그대로 두고 마침표 뒤의 공백에서만 나눈다(날짜의 점 뒤에는 공백이 없다).
const nearestSentences = computed(() => props.nearest?.message.split(/(?<=\.)\s+/) ?? [])
</script>

<template>
  <section v-if="nearest" class="watch-prediction watch-prediction--nearest" :data-status="view.status" data-nearest="true" aria-label="가까운 날짜 가격 예측">
    <p class="watch-prediction__head">
      {{ nearest.title }}
      <span class="watch-kind watch-kind--prediction">참고용</span>
    </p>
    <p class="watch-prediction__value" data-testid="nearest-price">
      <strong>{{ nearest.priceText }}</strong>
      <small>기준일 {{ nearest.baseDateText }}</small>
    </p>
    <p class="watch-prediction__message" data-testid="nearest-message">
      <template v-for="(sentence, index) in nearestSentences" :key="index">{{ index ? ' ' : '' }}<span class="watch-prediction__sentence">{{ sentence }}</span></template>
    </p>
    <p v-if="nearest.outOfRange" class="watch-prediction__message" data-testid="nearest-out-of-range">{{ nearest.outOfRangeNote }}</p>
  </section>
  <section v-else class="watch-prediction" :data-status="view.status" aria-label="출하일 가격 예측">
    <p class="watch-prediction__head">
      출하일 가격 예측
      <span v-if="view.available" class="watch-kind watch-kind--prediction">참고용</span>
    </p>
    <template v-if="view.available">
      <p class="watch-prediction__value" data-testid="prediction-price">
        <strong>{{ view.priceText }}</strong>
        <small>기준일 {{ base }}</small>
      </p>
      <p class="watch-prediction__message">
        <span class="watch-prediction__sentence">{{ target }} 출하일의 예측값이에요.</span> <span class="watch-prediction__sentence">실제 시세와 다를 수 있어요.</span>
      </p>
    </template>
    <p v-else class="watch-prediction__message"><strong>{{ view.title }}</strong> · {{ view.message }}</p>
  </section>
</template>
