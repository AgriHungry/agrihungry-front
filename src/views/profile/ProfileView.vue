<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
</script>

<template>
  <FeaturePlaceholder group="D" title="프로필" description="프로필 기능군의 진입 화면입니다.">
    <p><RouterLink to="/notifications">알림으로 이동</RouterLink></p>
  </FeaturePlaceholder>
</template>
