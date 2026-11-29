<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="C" title="게시판" description="게시판 기능군의 목록 진입 화면입니다.">
    <p><RouterLink to="/">홈으로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
