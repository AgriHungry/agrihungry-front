<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { loginLocation } from '@/auth/routeGuard'
import { isLoginUnconfirmed } from '@/auth/session'
import { cardReturn } from '@/features/subscription/appSubscription'
import { cardReturnView } from '@/features/subscription/cardReturn'
import { TEST_PAYMENT_NOTICE } from '@/features/subscription/subscriptionContract'
import { useAuthStore } from '@/stores/auth'
import { useSubscriptionStore } from '@/stores/subscription'
import { useUserStore } from '@/stores/user'
import '@/styles/subscription.css'

/** 카드 등록창의 복귀 화면(성공·실패 주소 공용). 주소의 값은 읽자마자 지우고, 요청은 로그인이 확인된 뒤 한 번만 보낸다. */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const user = useUserStore()
const store = useSubscriptionStore()
const { state } = cardReturn

const cleared = ref(false)
const view = computed(() => cardReturnView(state))
const working = computed(() => !cleared.value || state.status === 'ready' || state.status === 'processing')

async function proceed() {
  if (!cleared.value || state.status !== 'ready') return
  if (auth.status === 'authenticated') {
    await cardReturn.submit()
    // 내 구독·등급은 다음 화면에서 새로 받는다.
    store.setMine(null)
    if (user.profile) user.refresh()
  } else if (auth.status !== 'initializing' && !isLoginUnconfirmed(auth)) {
    router.replace(loginLocation(route.path))
  }
}

onMounted(async () => {
  const query = { ...route.query }
  if (Object.keys(query).length) await router.replace({ path: route.path })
  cardReturn.receive(route.meta.outcome, query)
  cleared.value = true
  proceed()
})
watch(() => [auth.status, auth.loginUnconfirmed], proceed)

const heading = ref(null)
watch(
  () => [cleared.value, state.status],
  async () => {
    if (working.value) return
    await nextTick()
    heading.value?.focus()
  },
)
</script>

<template>
  <section class="page sub-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">카드 등록</h1>
    <p class="sub-note" data-testid="sub-test-payment">{{ TEST_PAYMENT_NOTICE }}</p>
    <LoginUnconfirmedState v-if="isLoginUnconfirmed(auth) && state.status === 'ready'" />
    <template v-else>
      <div role="status" aria-live="polite">
        <LoadingState v-if="working" :message="`${cardReturnView({ status: 'processing', flow: state.flow }).title}…`" />
        <div v-else class="sub-card" :data-return-status="state.status">
          <p class="sub-badge" :class="`sub-badge--${view.tone}`">{{ view.badge }}</p>
          <h2 ref="heading" tabindex="-1">{{ view.title }}</h2>
          <p>{{ view.message }}</p>
          <RouterLink v-if="view.action" :to="view.action.to" class="button button--block">{{ view.action.label }}</RouterLink>
        </div>
      </div>
      <p v-if="working" class="sub-muted">{{ cardReturnView({ status: 'processing', flow: state.flow }).message }}</p>
    </template>
  </section>
</template>
