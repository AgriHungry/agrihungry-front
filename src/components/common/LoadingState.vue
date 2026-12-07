<script setup>
/** 불러오는 중 (시안 v2 E2): 안내 글자 + 회색 뼈대 카드. 뼈대는 장식이라 읽지 않고, 좁은 영역(카드 안·더 보기)은 CSS가 한 장만 남긴다. */
defineProps({
  message: { type: String, default: '불러오는 중입니다…' },
})
</script>

<template>
  <div class="state state--loading" role="status" aria-live="polite" aria-busy="true" data-state="loading">
    <p class="state-message">{{ message }}</p>
    <div class="skeleton" aria-hidden="true">
      <div v-for="n in 3" :key="n" class="skeleton-card">
        <span class="skeleton-line skeleton-line--tag"></span>
        <span class="skeleton-line skeleton-line--title"></span>
        <span class="skeleton-line skeleton-line--text"></span>
      </div>
    </div>
  </div>
</template>
