<script setup>
import { onMounted, shallowRef } from 'vue'
import { RouterLink } from 'vue-router'
import EmptyState from '@/components/common/EmptyState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import MyProfilePanel from '@/components/profile/MyProfilePanel.vue'
import { useAuthStore } from '@/stores/auth'
import { isLoginUnconfirmed } from '@/auth/session'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { loadProfileSource } from '@/features/profile/profileSource'

/** D 내 프로필 (SCRUM-38). 본인 전용: 비로그인 상태에서는 프로필 API를 부르지 않는다. */
const auth = useAuthStore()
const source = shallowRef(null)
onMounted(async () => {
  source.value = await loadProfileSource()
})
</script>

<template>
  <section class="profile-page" aria-label="내 프로필">
    <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
    <SkeletonBlock v-if="!source || auth.status === 'initializing'" variant="profile" label="로그인 상태를 확인하는 중입니다…" :count="2" />
    <MyProfilePanel v-else-if="auth.status === 'authenticated'" :api="source.api" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState v-else class="state--login" title="로그인이 필요합니다" description="내 프로필은 로그인한 뒤 볼 수 있습니다.">
      <RouterLink :to="{ name: 'login' }" class="button">로그인으로 이동</RouterLink>
    </EmptyState>
  </section>
</template>
