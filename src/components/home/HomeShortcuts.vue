<script setup>
import { RouterLink, useRouter } from 'vue-router'
import { env } from '@/config/env'
import { AI_PATH, openAi } from '@/features/ai/aiLauncher'

/**
 * 홈 바로가기 (v5.1, SCRUM-128): 출하 지켜보기·AI 도우미. 각 스위치가 꺼져 있으면 그 칸이 없고, 둘 다 꺼지면 아무것도 그리지 않는다.
 * AI 도우미는 떠 있는 버튼과 같은 방식으로 연다(1200px 이상은 패널, 그보다 좁으면 /ai).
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
  <ul v-if="watchOn || aiOn" class="home-shortcuts">
    <li v-if="watchOn">
      <RouterLink to="/watch" class="home-shortcut home-shortcut--watch">
        <span class="home-shortcut__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" focusable="false">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span class="home-shortcut__text">
          <span class="home-shortcut__name">출하 지켜보기</span>
          <span class="home-shortcut__hint">출하할 작물의 시세 변화 보기</span>
        </span>
      </RouterLink>
    </li>
    <li v-if="aiOn">
      <a :href="AI_PATH" class="home-shortcut home-shortcut--ai" @click="onAsk">
        <span class="home-shortcut__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" focusable="false">
            <path d="M7 20h10M10 20c5.5-2.5.8-6.4 3-10M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8zM14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span class="home-shortcut__text">
          <span class="home-shortcut__name">AI 도우미</span>
          <span class="home-shortcut__hint">시세를 쉬운 말로 물어보기</span>
        </span>
      </a>
    </li>
  </ul>
</template>
