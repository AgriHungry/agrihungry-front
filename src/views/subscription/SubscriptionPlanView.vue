<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { describeApiError } from '@/api/errorPresentation'
import { isApiError } from '@/api/ApiError'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { isLoginUnconfirmed } from '@/auth/session'
import { cardMethod, registerCard } from '@/features/subscription/appSubscription'
import { windowFailureText } from '@/features/subscription/cardRegistration'
import { MANAGE_PATH, PLUS_PATH, formatWon, TEST_PAYMENT_NOTICE, isLiveStatus, planRows, termsSummary } from '@/features/subscription/subscriptionContract'
import { loginLocation } from '@/auth/routeGuard'
import { backToMyProfile, leaveMemberProfile } from '@/router/profileBack'
import { useAuthStore } from '@/stores/auth'
import { useSubscriptionStore } from '@/stores/subscription'
import '@/styles/subscription.css'

/** agrimate 플러스 안내와 구독 시작. */
const router = useRouter()
const auth = useAuthStore()
const store = useSubscriptionStore()

// SCRUM-153: 요금제는 공개다. 내 구독은 로그인했을 때만 받는다(loadMine이 비로그인이면 요청하지 않는다).
const load = () => Promise.all([store.loadPlan(), store.loadMine()])
const signedIn = computed(() => auth.hasAccountSession)
const loginTo = loginLocation(PLUS_PATH)
// 비로그인이 프로필로 가면 로그인 화면이 되므로, 직전 화면(없으면 게시판)으로 돌아간다.
const goBack = () => (signedIn.value ? backToMyProfile(router) : leaveMemberProfile(router, { signedIn: false }))
onMounted(load)
// 가드가 기다리다 화면을 통과시킨 뒤에 세션이 확인될 수 있다. 그때 받지 않으면 '불러오는 중'에 머문다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok) store.loadMine()
  },
)

const plan = computed(() => store.plan)
const mine = computed(() => store.mine)
const loading = computed(() => (!plan.value && !store.planError) || (signedIn.value && !mine.value && !store.mineError))
const unavailable = computed(() => store.planStatus === 'unavailable' || (signedIn.value && store.mineStatus === 'unavailable'))
const failure = computed(() => store.planError ?? (signedIn.value ? store.mineError : null))

const agreed = ref(false)
const busy = ref(false)
const error = ref('')

async function start() {
  if (busy.value || !agreed.value) return
  busy.value = true
  error.value = ''
  try {
    await registerCard({ flow: 'start', termsVersion: plan.value.termsVersion, router })
    // 성공하면 화면이 등록창으로 넘어간다. 그동안 버튼은 잠긴 채 둔다.
  } catch (failed) {
    busy.value = false
    if (isApiError(failed)) {
      error.value = `${describeApiError(failed).title}. ${describeApiError(failed).message}`
      if (failed.code === 'SUBSCRIPTION_ALREADY_EXISTS') await store.loadMine()
    } else {
      error.value = windowFailureText(failed.code)
    }
  }
}

// 등록창에서 뒤로 가기로 돌아와 화면이 복원되면(bfcache) 버튼을 다시 연다.
const onPageShow = (event) => event.persisted && (busy.value = false)
onMounted(() => window.addEventListener('pageshow', onPageShow))
onBeforeUnmount(() => window.removeEventListener('pageshow', onPageShow))
</script>

<template>
  <section class="page sub-page profile-screen" aria-labelledby="page-title">
    <button type="button" class="sub-back" @click="goBack"><UiIcon name="back" :size="20" :stroke="2" />{{ signedIn ? '프로필' : '뒤로' }}</button>
    <AuthTopBar @back="goBack">
      <h1 id="page-title" class="page-title post-topbar__title">agrimate 플러스</h1>
    </AuthTopBar>

    <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <SkeletonBlock v-else-if="loading" variant="sub-plan" label="요금제를 불러오는 중입니다…" :count="3" />
    <EmptyState v-else-if="unavailable" title="지금은 이용할 수 없습니다" description="구독 기능을 잠시 쓸 수 없습니다." />
    <ApiErrorState v-else-if="failure" :error="failure" @retry="load" />

    <div v-else-if="signedIn && mine?.status === 'PENDING'" class="sub-card sub-card--narrow" role="status" data-testid="sub-pending">
      <p class="sub-badge sub-badge--accent">확인 중</p>
      <h2 class="sub-title">결제를 확인하고 있습니다</h2>
      <p class="sub-desc">확인이 끝나기 전에는 다시 결제하지 않아도 됩니다.</p>
      <button type="button" class="button button--block sub-button--plain sub-card__action" @click="store.loadMine()">상태 다시 확인</button>
    </div>

    <template v-else>
      <p class="sub-note" data-testid="sub-test-payment">{{ TEST_PAYMENT_NOTICE }}</p>

      <div class="sub-columns">
        <div class="sub-card sub-card--price">
          <p class="sub-price">월 {{ formatWon(plan.amount) }}</p>
          <p class="sub-desc">AI 농사 도우미를 하루에 더 많이 쓸 수 있습니다.</p>
          <table class="sub-compare">
            <caption class="visually-hidden">무료와 agrimate 플러스 비교</caption>
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">항목</span></th>
                <th scope="col">무료</th>
                <th scope="col" class="sub-compare__plus">플러스</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in planRows(plan)" :key="row.label">
                <th scope="row">{{ row.label }}</th>
                <td>{{ row.free }}</td>
                <td class="sub-compare__plus">{{ row.plus }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- PC에서는 이용 조건과 시작을 한 카드로 보인다(시안 pc_plan). -->
        <div class="sub-side">
          <div class="sub-card sub-card--terms">
            <h2 class="sub-head">이용 조건</h2>
            <ul class="sub-terms">
              <li v-for="line in termsSummary(plan)" :key="line">{{ line }}</li>
            </ul>
          </div>

          <div v-if="!signedIn" class="sub-card sub-card--start" data-testid="sub-login">
            <p class="sub-desc">구독은 로그인한 뒤에 시작할 수 있습니다.</p>
            <RouterLink :to="loginTo" class="button button--block sub-card__action">로그인하고 시작하기</RouterLink>
          </div>
          <div v-else-if="isLiveStatus(mine?.status)" class="sub-card sub-card--start" data-testid="sub-already">
            <h2 class="sub-head">이미 구독 중입니다</h2>
            <RouterLink :to="MANAGE_PATH" class="button button--block sub-card__action">구독 관리로 가기</RouterLink>
          </div>
          <div v-else-if="cardMethod === 'not-ready'" class="sub-card sub-card--start">
            <p class="sub-note" role="status">구독 결제를 준비하고 있습니다.</p>
          </div>
          <div v-else-if="cardMethod === 'invalid-key'" class="sub-card sub-card--start">
            <p class="form-error" role="alert">
              카드 등록 설정이 올바르지 않아 구독을 시작할 수 없습니다. 테스트용 클라이언트 키(test_ck_)만 사용할 수 있습니다.
            </p>
          </div>
          <form v-else class="sub-card sub-card--start" :aria-busy="busy" @submit.prevent="start">
            <label class="check">
              <input v-model="agreed" type="checkbox" :disabled="busy" />
              <span>위 이용 조건과 매달 {{ formatWon(plan.amount) }} 자동 결제에 동의합니다.</span>
            </label>
            <p v-if="error" class="form-error" role="alert">{{ error }}</p>
            <button type="submit" class="button button--block" :disabled="!agreed || busy">
              {{ busy ? '카드 등록창을 여는 중…' : '카드 등록하고 구독 시작' }}
            </button>
          </form>
        </div>
      </div>
    </template>
  </section>
</template>
