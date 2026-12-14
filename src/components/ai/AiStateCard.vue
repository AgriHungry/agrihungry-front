<script setup>
import { AI_STATES } from '@/features/ai/aiContract'
import AiIcon from './AiIcon.vue'

/** AI-M8 오류·제한 카드 하나. 동작 버튼은 slot으로 받는다. */
defineProps({
  state: { type: String, required: true },
  /** 기본 문구를 바꿀 때만 */
  message: { type: String, default: null },
})
</script>

<template>
  <div class="ai-card ai-state" :data-ai-state="state">
    <p class="ai-badge" :class="`ai-badge--${AI_STATES[state].tone}`">
      <AiIcon :name="AI_STATES[state].icon" />{{ AI_STATES[state].badge }}
    </p>
    <h2 class="ai-card__title">{{ AI_STATES[state].title }}</h2>
    <p class="ai-card__text">{{ message ?? AI_STATES[state].message }}</p>
    <slot />
  </div>
</template>
