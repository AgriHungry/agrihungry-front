<script setup>
defineProps({
  message: { type: String, default: '불러오는 중입니다…' },
})
</script>

<template>
  <div class="state state--loading" role="status" aria-live="polite" aria-busy="true" data-state="loading">
    <span class="spinner" aria-hidden="true"></span>
    <p class="state-message">{{ message }}</p>
  </div>
</template>
