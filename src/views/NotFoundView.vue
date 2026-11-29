<script setup>
import { RouterLink, useRoute } from 'vue-router'
import ErrorState from '@/components/common/ErrorState.vue'

const route = useRoute()
</script>

<template>
  <section class="page" aria-labelledby="page-title" data-page="not-found">
    <h1 id="page-title" class="page-title">페이지를 찾을 수 없습니다</h1>
    <ErrorState
      title="404 · 요청한 주소가 없습니다"
      :message="`'${route.fullPath}' 경로는 존재하지 않거나 이동되었습니다.`"
      :retryable="false"
      :alert="false"
    >
      <RouterLink to="/" class="button">홈으로 이동</RouterLink>
    </ErrorState>
  </section>
</template>
