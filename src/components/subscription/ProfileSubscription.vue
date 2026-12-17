<script setup>
import { computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import { subscriptionEntry } from '@/features/subscription/subscriptionContract'
import { useSubscriptionStore } from '@/stores/subscription'
import { useUserStore } from '@/stores/user'
import '@/styles/subscription.css'

/**
 * 내 프로필의 플러스 표시와 진입점. 스위치가 켜졌을 때만 MyProfilePanel이 그린다. 요금제를 확인하지 못하면 아무것도 없다.
 * v5.1: 표시(part="badge")는 요약 카드의 별명 아래, 진입점(part="row")은 계정 메뉴의 한 줄이다. 요청은 늘 있는 row가 한 번만 보낸다.
 */
const props = defineProps({ part: { type: String, required: true } })
const store = useSubscriptionStore()
const user = useUserStore()
onMounted(() => {
  if (props.part !== 'row') return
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
  <template v-if="entry">
    <p v-if="part === 'badge' && entry.plus" class="sub-badge sub-badge--primary profile-plus-badge">Agrimate 플러스 이용 중</p>
    <li v-else-if="part === 'row'" data-testid="profile-plus">
      <RouterLink :to="entry.to" class="profile-menu__row">{{ entry.label }}<UiIcon name="chev" :size="16" :stroke="2" /></RouterLink>
    </li>
  </template>
</template>
