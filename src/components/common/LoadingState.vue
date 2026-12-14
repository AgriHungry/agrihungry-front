<script setup>
/** 전체 화면 기다림 (v5.1 states2, SCRUM-135): 돌아가는 고리 + 제목 + 한 줄 설명. 목록·상세의 첫 진입은 SkeletonBlock을 쓴다. */
defineProps({
  message: { type: String, default: '불러오는 중입니다…' },
  description: { type: String, default: '' },
})
</script>

<template>
  <div class="state state--loading" role="status" aria-live="polite" aria-busy="true" data-state="loading">
    <span class="state-spinner" aria-hidden="true"></span>
    <p class="state-title">{{ message }}</p>
    <p v-if="description" class="state-message">{{ description }}</p>
  </div>
</template>
