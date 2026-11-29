<script setup>
defineProps({
  title: { type: String, default: '표시할 내용이 없습니다' },
  description: { type: String, default: '' },
})
</script>

<template>
  <div class="state state--empty" role="status" data-state="empty">
    <p class="state-title">{{ title }}</p>
    <p v-if="description" class="state-message">{{ description }}</p>
    <div v-if="$slots.default" class="state-actions"><slot /></div>
  </div>
</template>
