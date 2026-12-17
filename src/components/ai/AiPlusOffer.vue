<script setup>
import { RouterLink } from 'vue-router'
import { PLUS_PATH } from '@/features/subscription/subscriptionContract'

/** 한도 소진 카드의 Agrimate 플러스 안내. text가 있을 때(스위치 켜짐 + 무료 회원)만 보인다. */
defineProps({ text: { type: String, default: null } })
</script>

<template>
  <template v-if="text">
    <p class="ai-card__text ai-plus__text" data-testid="ai-plus-offer">{{ text }}</p>
    <RouterLink :to="PLUS_PATH" class="ai-button ai-button--primary ai-plus__button">Agrimate 플러스 보기</RouterLink>
  </template>
</template>
