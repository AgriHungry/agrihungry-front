<script setup>
import { onMounted } from 'vue'
import AiChat from '@/components/ai/AiChat.vue'
import { launcher } from '@/features/ai/aiLauncher'

// 전체 화면으로 열면 PC 패널은 닫힌 것으로 본다(화면을 떠난 뒤 저절로 다시 뜨지 않게).
onMounted(() => (launcher.panelOpen = false))
</script>

<template>
  <AiChat variant="page" />
</template>
