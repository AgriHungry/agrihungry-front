<script setup>
import { defineAsyncComponent } from 'vue'
import { RouterLink } from 'vue-router'
import { useWide } from '@/composables/useWide'
import PricePage from '@/components/price/PricePage.vue'
import { env, mockEntryPath } from '@/config/env'

// SCRUM-114: 진행 중인 내 챌린지 카드. 스위치(VITE_CHALLENGE)가 꺼져 있으면 컴포넌트도 요청도 없다. 로그인하지 않았거나 해당 챌린지가 없으면 카드가 스스로 아무것도 그리지 않는다.
const HomeChallengeCard = env.challenge ? defineAsyncComponent(() => import('@/components/challenges/HomeChallengeCard.vue')) : null
// 수정 시안(SCRUM-156): 모바일 "출하 전에 시세부터 확인하세요", PC는 끝에 마침표가 있다.
const wide = useWide()
</script>

<template>
  <div>
    <PricePage
      variant="home"
      title="농산물 가격을 한눈에"
      :description="wide ? '출하 전에 시세부터 확인하세요.' : '출하 전에 시세부터 확인하세요'"
    >
      <template #home-between>
        <component :is="HomeChallengeCard" v-if="HomeChallengeCard" />
      </template>
    </PricePage>
    <p v-if="mockEntryPath" class="muted">
      개발 mock 켜짐: <RouterLink :to="mockEntryPath">공통 상태 화면 확인</RouterLink>
    </p>
  </div>
</template>
