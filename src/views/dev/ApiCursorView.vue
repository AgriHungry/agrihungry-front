<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { env } from '@/config/env'
import CursorListPanel from './CursorListPanel.vue'
import DevNav from './DevNav.vue'

const route = useRoute()
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
const list = computed(() => pick(route.query.list, ['notifications', 'followers'], 'notifications'))
const scenario = computed(() => pick(route.query.scenario, ['normal', 'single', 'empty'], 'normal'))
const tabs = [
  { list: 'notifications', scenario: 'normal', label: '알림 23건' },
  { list: 'followers', scenario: 'normal', label: '팔로워 12건' },
  { list: 'followers', scenario: 'single', label: '한 페이지 (3건)' },
  { list: 'notifications', scenario: 'empty', label: '빈 목록' },
]
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">개발 전용 · mock API ({{ env.apiBaseUrl }})</p>
    <h1 id="page-title" class="page-title">커서 목록 (nextCursor 그대로 전달)</h1>
    <DevNav />
    <nav aria-label="목록·시나리오" class="scenario-nav">
      <ul class="chip-list">
        <li v-for="tab in tabs" :key="`${tab.list}:${tab.scenario}`">
          <RouterLink
            :to="{ query: { list: tab.list, scenario: tab.scenario } }"
            class="chip"
            :class="{ 'is-active': tab.list === list && tab.scenario === scenario }"
            :aria-current="tab.list === list && tab.scenario === scenario ? 'true' : undefined"
          >
            {{ tab.label }}
          </RouterLink>
        </li>
      </ul>
    </nav>
    <!-- key가 바뀌면 이전 목록의 진행 중 요청은 취소되고 그 응답은 새 목록에 합쳐지지 않는다 -->
    <CursorListPanel :key="`${list}:${scenario}`" :list="list" :scenario="scenario" />
  </section>
</template>
