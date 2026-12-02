<script setup>
import { RouterLink } from 'vue-router'
import FeaturePlaceholder from '@/components/common/FeaturePlaceholder.vue'
import ProfileImageSection from '@/components/profile/ProfileImageSection.vue'
</script>

<template>
  <div>
    <FeaturePlaceholder group="D" title="프로필" description="프로필 기능군의 진입 화면입니다.">
      <p><RouterLink to="/notifications">알림으로 이동</RouterLink></p>
    </FeaturePlaceholder>
    <!-- SCRUM-35: 프로필 이미지 교체·삭제만. 프로필 화면 구성은 SCRUM-38 범위 -->
    <ProfileImageSection />
  </div>
</template>
