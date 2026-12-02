<script setup>
import { RouterLink } from 'vue-router'

const links = [
  { to: '/dev/mock-states', label: '공통 상태' },
  { to: '/dev/api-pages', label: '번호 목록' },
  { to: '/dev/api-cursor', label: '커서 목록' },
  { to: '/dev/api-errors', label: 'API 오류' },
  { to: '/dev/auth', label: '인증 세션' },
]
</script>

<template>
  <nav aria-label="개발 화면" class="dev-nav">
    <ul class="chip-list">
      <li v-for="link in links" :key="link.to">
        <RouterLink :to="link.to" class="chip" active-class="is-active">{{ link.label }}</RouterLink>
      </li>
    </ul>
  </nav>
</template>
