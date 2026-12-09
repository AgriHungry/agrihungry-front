<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { env } from '@/config/env'

/** 개발 전용: AI 도우미 mock(mock-server/aiMock.js)의 상태 전환. 고른 상태는 바꿀 때까지 개발 서버에 남는다. */
const scenarios = ref([])
const current = ref('')
const failed = ref(false)

async function call(path, init) {
  try {
    const response = await fetch(`/__mock-ai/${path}`, init)
    if (!response.ok) throw new Error(String(response.status))
    const body = await response.json()
    scenarios.value = body.scenarios
    current.value = body.scenario
    failed.value = false
  } catch {
    failed.value = true
  }
}
const pick = (scenario) =>
  call('control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario }) })
onMounted(() => call('state'))
</script>

<template>
  <section aria-labelledby="ai-mock-title">
    <h2 id="ai-mock-title" class="section-title">AI 도우미 mock 상태</h2>
    <p v-if="!env.aiChat" class="muted">AI 화면은 꺼져 있습니다. VITE_AI_CHAT=true로 개발 서버를 다시 시작하세요.</p>
    <p v-if="failed" role="alert">mock 상태를 읽지 못했습니다.</p>
    <ul class="chip-list">
      <li v-for="s in scenarios" :key="s.id">
        <button type="button" class="chip" :class="{ 'is-active': s.id === current }" :aria-pressed="s.id === current" @click="pick(s.id)">
          {{ s.label }}
        </button>
      </li>
    </ul>
    <p v-if="env.aiChat"><RouterLink to="/ai">AI 도우미 화면 열기</RouterLink> (먼저 mock 계정으로 로그인)</p>
  </section>
</template>
