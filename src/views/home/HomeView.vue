<script setup>
import { RouterLink } from 'vue-router'
import PricePage from '@/components/price/PricePage.vue'
import { mockEntryPath } from '@/config/env'
</script>

<template>
  <div>
    <PricePage
      variant="home"
      title="오늘 우리 지역 소매가격을 큰 글씨로 편하게 확인하세요"
      description="우리 지역 양파·사과 소매가격과 이웃 게시판"
    />
    <p v-if="mockEntryPath" class="muted">
      개발 mock 켜짐: <RouterLink :to="mockEntryPath">공통 상태 화면 확인</RouterLink>
    </p>
  </div>
</template>
