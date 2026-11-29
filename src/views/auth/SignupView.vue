<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="A" title="회원가입" description="가입/로그인 기능군의 회원가입 진입 화면입니다.">
    <p>이미 계정이 있나요? <RouterLink to="/login">로그인으로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
