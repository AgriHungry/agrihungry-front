<script setup>
import { RouterLink } from 'vue-router'
import PricePage from '@/components/price/PricePage.vue'
import { mockEntryPath } from '@/config/env'
</script>

<template>
  <div>
    <PricePage variant="home" title="AgriHungry" description="우리 지역 농산물 소매가와 커뮤니티 소식을 확인하세요." />
    <p v-if="mockEntryPath" class="muted">
      개발 mock 켜짐: <RouterLink :to="mockEntryPath">공통 상태 화면 확인</RouterLink>
    </p>
  </div>
</template>
