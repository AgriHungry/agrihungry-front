<script setup>
import { RouterLink, useRouter } from 'vue-router'
import { browserSessionStorage } from '@/auth/socialLogin'
import { readPendingCard } from '@/features/subscription/cardRegistration'
import { CARD_FAIL_PATH, CARD_SUCCESS_PATH, MANAGE_PATH } from '@/features/subscription/subscriptionContract'
import '@/styles/subscription.css'

/**
 * 개발 서버 전용: 토스 클라이언트 키가 없을 때 카드 등록창 자리를 대신한다.
 * 고른 결과를 authKey 접두어(BE 가짜 결제사, 계약 문서 5장)로 만들어 실제와 같은 복귀 주소로 간다.
 */
const router = useRouter()
const pending = readPendingCard(browserSessionStorage())

const CHOICES = [
  { prefix: 'fake-ok', label: '성공' },
  { prefix: 'fake-issue-decline', label: '카드 등록 거절' },
  { prefix: 'fake-issue-unknown', label: '카드 등록 결과 불명' },
  { prefix: 'fake-pay-decline', label: '결제 거절' },
  { prefix: 'fake-pay-unknown', label: '결제 결과 불명 (확인 중)' },
  { prefix: 'fake-refund-decline', label: '성공, 환불은 거절' },
  { prefix: 'fake-refund-unknown', label: '성공, 환불은 결과 불명' },
  { prefix: 'fake-delete-fail', label: '성공, 빌링키 삭제만 실패' },
]

const go = (path, query) => window.location.assign(router.resolve({ path, query }).href)
const succeed = (prefix) => go(CARD_SUCCESS_PATH, { customerKey: pending.customerKey, authKey: `${prefix}-${Date.now().toString(36)}` })
const cancel = () => go(CARD_FAIL_PATH, { code: 'PAY_PROCESS_CANCELED', message: 'canceled' })
</script>

<template>
  <section class="page sub-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">가짜 카드 등록</h1>
    <p class="sub-note">개발 서버 전용입니다. 카드 정보를 받지 않고, 고른 결과로 돌아갑니다.</p>
    <div v-if="pending" class="sub-card">
      <button v-for="choice in CHOICES" :key="choice.prefix" type="button" class="button sub-button--plain" @click="succeed(choice.prefix)">
        {{ choice.label }}
      </button>
      <button type="button" class="button button--secondary" @click="cancel">등록창에서 취소</button>
    </div>
    <p v-else>시작한 카드 등록이 없습니다. <RouterLink :to="MANAGE_PATH">구독 관리</RouterLink></p>
  </section>
</template>
