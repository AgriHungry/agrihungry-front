<script setup>
import { RouterLink, useRouter } from 'vue-router'
import { env } from '@/config/env'
import { AI_PATH, openAi } from '@/features/ai/aiLauncher'

/**
 * 홈 히어로 버튼 (SCRUM-161, 768px 이상): 출하 지켜보기 · AI 도우미. 알약 고스트 모양.
 * 이전 PC 머리의 바로가기 카드(HomeShortcuts)를 대신한다. 동작은 같다: 출하 지켜보기는 /watch, AI 도우미는 떠 있는 버튼과 같은 방식(1200px 이상은 패널, 그보다 좁으면 /ai).
 * 각 스위치가 꺼져 있으면 그 버튼이 없고, 둘 다 꺼지면 아무것도 그리지 않는다.
 */
const watchOn = env.shipmentWatch
const aiOn = env.aiChat
const router = useRouter()
function onAsk(event) {
  event.preventDefault()
  openAi(router)
}
</script>

<template>
  <ul v-if="watchOn || aiOn" class="home-head__actions">
    <li v-if="watchOn">
      <RouterLink to="/watch" class="hero-button hero-button--watch">
        출하 지켜보기<span class="hero-button__arrow" aria-hidden="true"></span>
      </RouterLink>
    </li>
    <li v-if="aiOn">
      <a :href="AI_PATH" class="hero-button hero-button--ai" @click="onAsk">
        AI 도우미<span class="hero-button__arrow" aria-hidden="true"></span>
      </a>
    </li>
  </ul>
</template>
