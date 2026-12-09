<script setup>
import { computed, useId } from 'vue'
import { progressOf } from '@/features/challenges/challengeContract'

/**
 * 달성도: 숫자("3 / 8회")와 막대를 함께 쓴다. 막대는 100%에서 멈추고(목표를 넘으면 숫자는 목표까지만 보인다),
 * 역할(progressbar)과 값(valuenow·valuetext)이 읽히게 한다. 색만으로 구분하지 않는다.
 * size: 'large'(상세의 큰 숫자) | 'card'(목록·홈 카드의 한 줄)
 */
const props = defineProps({
  goal: { type: Number, required: true },
  count: { type: Number, required: true },
  label: { type: String, default: '내 달성도' },
  size: { type: String, default: 'card' },
  tone: { type: String, default: 'default' }, // default | done | muted
  /** 숫자 줄에 붙일 짧은 글자 (예: "(달성)") */
  suffix: { type: String, default: '' },
})
const id = useId()
const p = computed(() => progressOf(props.goal, props.count))
const valueText = computed(() => `목표 ${p.value.goal}회 중 ${p.value.shown}회 인증, ${p.value.percent}%`)
</script>

<template>
  <div class="ch-progress" :class="[`ch-progress--${size}`, `ch-progress--${tone}`]">
    <div class="ch-progress__head">
      <span :id="id" class="ch-progress__label">{{ label }}</span>
      <span class="ch-progress__value" data-testid="progress-value">{{ p.shown }} / {{ p.goal }}회{{ suffix ? ` ${suffix}` : '' }}</span>
    </div>
    <div
      class="ch-progress__bar"
      role="progressbar"
      :aria-labelledby="id"
      aria-valuemin="0"
      :aria-valuemax="p.goal"
      :aria-valuenow="p.shown"
      :aria-valuetext="valueText"
    >
      <span class="ch-progress__fill" :style="{ width: `${p.percent}%` }"></span>
    </div>
  </div>
</template>
