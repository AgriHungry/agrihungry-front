<script setup>
import { AI_STATES } from '@/features/ai/aiContract'
/** AI-M8 오류·제한 카드 하나. 동작 버튼은 slot으로 받는다. */
defineProps({
  state: { type: String, required: true },
  /** 기본 문구를 바꿀 때만 */
  message: { type: String, default: null },
})
</script>

<template>
  <div class="ai-card ai-state" :data-ai-state="state">
    <!-- 시안의 상태 카드에는 표지가 없다. 종류 이름은 읽어 주기만 한다. -->
    <p class="visually-hidden">{{ AI_STATES[state].badge }}</p>
    <h2 class="ai-card__title">{{ AI_STATES[state].title }}</h2>
    <p class="ai-card__text">{{ message ?? AI_STATES[state].message }}</p>
    <slot />
  </div>
</template>
