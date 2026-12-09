<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { AI_PATH, AI_WIDE_QUERY, launcher, openAi } from '@/features/ai/aiLauncher'
import AiIcon from './AiIcon.vue'

/** AI-M1 진입: 홈·가격 화면의 떠 있는 버튼과 PC 오른쪽 패널. App.vue가 스위치(VITE_AI_CHAT)가 켜졌을 때만 그린다. */
const AiChatPanel = defineAsyncComponent(() => import('./AiChatPanel.vue'))
const route = useRoute()
const router = useRouter()
const wide = ref(false)
const button = ref(null)

let media = null
const sync = () => (wide.value = media.matches)
onMounted(() => {
  media = window.matchMedia?.(AI_WIDE_QUERY) ?? null
  if (!media) return
  sync()
  media.addEventListener('change', sync)
})
onBeforeUnmount(() => {
  media?.removeEventListener('change', sync)
  document.documentElement.classList.remove('ai-panel-open')
})

const showButton = computed(() => (route.name === 'home' || route.name === 'prices') && !(wide.value && launcher.panelOpen))
const showPanel = computed(() => wide.value && launcher.panelOpen && route.path !== AI_PATH)
// 패널이 본문을 가리지 않게 #app에 같은 폭의 오른쪽 여백을 둔다(base.css).
watch(showPanel, (open) => document.documentElement.classList.toggle('ai-panel-open', open))

const open = () => openAi(router, { regionCode: typeof route.query.region === 'string' ? route.query.region : null })
async function close() {
  launcher.panelOpen = false
  await nextTick()
  button.value?.focus()
}
</script>

<template>
  <button v-if="showButton" ref="button" type="button" class="ai-fab" @click="open">
    <AiIcon name="sprout" />AI 도우미
  </button>
  <AiChatPanel v-if="showPanel" @close="close" />
</template>
