<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="B" title="가격" description="홈/가격 기능군의 가격 조회 진입 화면입니다.">
    <p><RouterLink to="/">홈으로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
