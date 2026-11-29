<script setup>
import { RouterLink } from 'vue-router'
import { mockEntryPath } from '@/config/env'

const entries = [
  { group: 'A', label: '가입/로그인', links: [{ to: '/login', text: '로그인' }, { to: '/signup', text: '회원가입' }] },
  { group: 'B', label: '홈/가격', links: [{ to: '/prices', text: '가격' }] },
  { group: 'C', label: '게시판', links: [{ to: '/board', text: '게시판' }] },
  { group: 'D', label: '프로필', links: [{ to: '/profile', text: '프로필' }] },
  { group: 'E', label: '알림', links: [{ to: '/notifications', text: '알림' }] },
]
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">기능군 B</p>
    <h1 id="page-title" class="page-title">AgriHungry</h1>
    <p class="page-description">기능군별 대표 진입 화면으로 이동할 수 있습니다.</p>
    <p class="notice" role="note">임시 화면입니다. 실제 기능은 후속 작업에서 연결됩니다.</p>

    <ul class="entry-list">
      <li v-for="entry in entries" :key="entry.group" class="entry">
        <span class="entry-group">{{ entry.group }}</span>
        <span class="entry-label">{{ entry.label }}</span>
        <span class="entry-links">
          <RouterLink v-for="link in entry.links" :key="link.to" :to="link.to">{{ link.text }}</RouterLink>
        </span>
      </li>
    </ul>

    <p v-if="mockEntryPath">
      개발 mock 켜짐: <RouterLink :to="mockEntryPath">공통 상태 화면 확인</RouterLink>
    </p>
  </section>
</template>
