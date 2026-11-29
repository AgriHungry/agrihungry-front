<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="E" title="알림" description="알림 기능군의 목록 진입 화면입니다.">
    <p><RouterLink to="/profile">프로필로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
