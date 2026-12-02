<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { toPageNumber } from '@/api/pagination'
import { env } from '@/config/env'
import DevNav from './DevNav.vue'
import PageListPanel from './PageListPanel.vue'

const route = useRoute()
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
const list = computed(() => pick(route.query.list, ['posts', 'comments'], 'posts'))
const scenario = computed(() => pick(route.query.scenario, ['normal', 'empty'], 'normal'))
const initialPage = computed(() => toPageNumber(route.query.page) ?? 1)
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">개발 전용 · mock API ({{ env.apiBaseUrl }})</p>
    <h1 id="page-title" class="page-title">번호 목록 (page는 1부터)</h1>
    <DevNav />
    <nav aria-label="목록·시나리오" class="scenario-nav">
      <ul class="chip-list">
        <li><RouterLink :to="{ query: { list: 'posts' } }" class="chip" :class="{ 'is-active': list === 'posts' && scenario === 'normal' }">게시글 45건</RouterLink></li>
        <li><RouterLink :to="{ query: { list: 'comments' } }" class="chip" :class="{ 'is-active': list === 'comments' && scenario === 'normal' }">댓글 7건</RouterLink></li>
        <li><RouterLink :to="{ query: { list: 'posts', scenario: 'empty' } }" class="chip" :class="{ 'is-active': scenario === 'empty' }">빈 목록</RouterLink></li>
        <li><RouterLink :to="{ query: { list: 'posts', page: 99 } }" class="chip" :class="{ 'is-active': initialPage === 99 }">범위 밖 (page=99)</RouterLink></li>
      </ul>
    </nav>
    <PageListPanel
      :key="`${list}:${scenario}:${initialPage}`"
      :list="list"
      :scenario="scenario"
      :initial-page="initialPage"
    />
  </section>
</template>
