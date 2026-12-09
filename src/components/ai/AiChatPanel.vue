<script setup>
import { nextTick, onMounted, ref } from 'vue'
import AiChat from './AiChat.vue'

/** PC 오른쪽 패널. 왼쪽 화면을 그대로 쓸 수 있는 비모달 영역이며 Esc·닫기로 닫는다. */
const emit = defineEmits(['close'])
const root = ref(null)
onMounted(async () => {
  await nextTick()
  root.value?.querySelector('.ai-head__title')?.focus({ preventScroll: true })
})
</script>

<template>
  <aside ref="root" class="ai-panel" aria-label="AI 농사 도우미 패널" @keydown.esc="emit('close')">
    <AiChat variant="panel" @close="emit('close')" />
  </aside>
</template>
