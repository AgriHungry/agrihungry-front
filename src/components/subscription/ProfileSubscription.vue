<script setup>
import { computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { subscriptionEntry } from '@/features/subscription/subscriptionContract'
import { useSubscriptionStore } from '@/stores/subscription'
import { useUserStore } from '@/stores/user'
import '@/styles/subscription.css'

/** 내 프로필의 플러스 표시와 진입점. 스위치가 켜졌을 때만 MyProfilePanel이 그린다. 요금제를 확인하지 못하면 아무것도 없다. */
const store = useSubscriptionStore()
const user = useUserStore()
onMounted(() => {
  store.ensurePlan()
  store.loadMine()
})
const entry = computed(() =>
  subscriptionEntry({
    enabled: true,
    planStatus: store.planStatus,
    status: store.mine?.status,
    tier: store.mine?.tier ?? user.profile?.tier,
  }),
)
</script>

<template>
  <div v-if="entry" class="profile-plus" data-testid="profile-plus">
    <p v-if="entry.plus" class="sub-badge sub-badge--primary">agrimate 플러스 이용 중</p>
    <RouterLink :to="entry.to" class="profile-password-link">{{ entry.label }} <span aria-hidden="true">›</span></RouterLink>
  </div>
</template>
