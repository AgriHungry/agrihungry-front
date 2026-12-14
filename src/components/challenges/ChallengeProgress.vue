<script setup>
import { computed, useId } from 'vue'
import { progressOf } from '@/features/challenges/challengeContract'

/**
 * 달성도: 숫자와 막대를 함께 쓴다. 막대는 100%에서 멈추고, 역할(progressbar)과 값(valuenow·valuetext)이 읽히게 한다.
 * 색만으로 구분하지 않는다.
 * variant: 'line'(홈 카드: "내 달성도  3 / 8회") | 'summary'(v5.1 목록·상세: 막대 아래 "3회 인증 · 목표까지 5회", SCRUM-133)
 */
const props = defineProps({
  goal: { type: Number, required: true },
  count: { type: Number, required: true },
  label: { type: String, default: '내 달성도' },
  variant: { type: String, default: 'line' },
  tone: { type: String, default: 'default' }, // default | done | muted
})
const id = useId()
const p = computed(() => progressOf(props.goal, props.count))
const valueText = computed(() => `목표 ${p.value.goal}회 중 ${p.value.shown}회 인증, ${p.value.percent}%`)
const rest = computed(() => (p.value.reached ? '목표 달성' : `목표까지 ${p.value.remaining}회`))
</script>

<template>
  <div class="ch-progress" :class="[`ch-progress--${variant}`, `ch-progress--${tone}`]">
    <div v-if="variant === 'line'" class="ch-progress__head">
      <span :id="id" class="ch-progress__label">{{ label }}</span>
      <span class="ch-progress__value" data-testid="progress-value">{{ p.shown }} / {{ p.goal }}회</span>
    </div>
    <span v-else :id="id" class="visually-hidden">{{ label }}</span>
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
    <p v-if="variant === 'summary'" class="ch-progress__foot">
      <span class="ch-progress__count" data-testid="progress-value">{{ p.shown }}회 인증</span>
      <span class="ch-progress__rest">{{ rest }}</span>
    </p>
  </div>
</template>
