<script setup>
import { computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { MANAGE_PATH, withdrawalNotice } from '@/features/subscription/subscriptionContract'
import { useSubscriptionStore } from '@/stores/subscription'
import '@/styles/subscription.css'

/** 탈퇴 안내 목록 아래의 구독 문구. 스위치가 켜졌을 때만 WithdrawalView가 그린다. 탈퇴 동작에는 관여하지 않는다. */
const store = useSubscriptionStore()
onMounted(() => store.loadMine())
const text = computed(() => withdrawalNotice({ enabled: true, mineStatus: store.mineStatus, mine: store.mine }))
</script>

<template>
  <div v-if="text" class="sub-note withdrawal-plus" data-testid="withdrawal-plus">
    <p>{{ text }}</p>
    <RouterLink :to="MANAGE_PATH">구독 관리로 가기 <span aria-hidden="true">›</span></RouterLink>
  </div>
</template>
