<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="A" title="로그인" description="가입/로그인 기능군의 로그인 진입 화면입니다.">
    <p>계정이 없나요? <RouterLink to="/signup">회원가입으로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
