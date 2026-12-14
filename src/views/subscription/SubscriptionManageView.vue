<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { isApiError } from '@/api/ApiError'
import { describeApiError } from '@/api/errorPresentation'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { isLoginUnconfirmed } from '@/auth/session'
import { cardMethod, registerCard, subscriptionApi } from '@/features/subscription/appSubscription'
import { windowFailureText } from '@/features/subscription/cardRegistration'
import { PLUS_PATH, TEST_PAYMENT_NOTICE, paymentRows, subscriptionView } from '@/features/subscription/subscriptionContract'
import { backToMyProfile } from '@/router/profileBack'
import { useAuthStore } from '@/stores/auth'
import { useSubscriptionStore } from '@/stores/subscription'
import { useUserStore } from '@/stores/user'
import { isFocusLost } from '@/utils/focus'
import '@/styles/subscription.css'

/** 구독 관리: 상태·다음 결제·카드·해지와 해지 취소·환불·결제 내역. */
const router = useRouter()
const auth = useAuthStore()
const user = useUserStore()
const store = useSubscriptionStore()

const payments = shallowRef(null)
const paymentsError = shallowRef(null)
let paymentsRequest = 0
async function loadPayments() {
  const request = ++paymentsRequest
  paymentsError.value = null
  try {
    const list = await subscriptionApi.payments()
    if (request === paymentsRequest) payments.value = list
  } catch (failed) {
    if (request !== paymentsRequest) return
    payments.value = null
    paymentsError.value = failed
  }
}
function load() {
  store.loadPlan() // 금액·환불 기간 표시용. 실패해도 관리 화면은 보인다.
  if (auth.hasAccountSession) loadPayments()
  return store.loadMine()
}
onMounted(load)
// 가드가 기다리다 화면을 통과시킨 뒤에 세션이 확인될 수 있다. 그때 받지 않으면 '불러오는 중'에 머문다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok) return load()
    // 이전 계정의 내역은 남기지 않는다(내 구독은 저장소가 비운다).
    paymentsRequest += 1
    payments.value = null
    paymentsError.value = null
  },
)

const view = computed(() => (store.mine ? subscriptionView(store.mine, store.plan) : null))
const rows = computed(() => (payments.value ? paymentRows(payments.value) : []))

const busy = ref(null) // 'cancel' | 'resume' | 'refund' | 'card' | 'recheck'
const message = ref('')
const error = ref('')
const asking = ref(null) // 'cancel' | 'resume' | 'refund'
const heading = ref(null)
let opener = null

const DIALOGS = {
  cancel: { title: '구독을 해지할까요?', confirmLabel: '해지하기', busyLabel: '해지 중…', danger: true },
  resume: { title: '해지를 취소할까요?', confirmLabel: '계속 이용하기', busyLabel: '처리 중…', danger: false },
  refund: { title: '환불을 요청할까요?', confirmLabel: '환불 요청', busyLabel: '환불 중…', danger: true },
}
const dialogMessage = computed(() => {
  if (asking.value === 'cancel') return view.value?.cancelDialog ?? ''
  if (asking.value === 'resume') return '다음 결제일에 다시 자동으로 결제됩니다.'
  return '전액 환불되고 플러스가 바로 끝납니다.'
})

function ask(kind, event) {
  if (busy.value) return
  opener = event.currentTarget
  message.value = ''
  error.value = ''
  asking.value = kind
}
async function restoreFocus() {
  await nextTick()
  if (opener?.isConnected) opener.focus()
  // 누른 버튼이 사라졌으면(해지 → 해지 취소 등) 상태 제목으로 옮긴다.
  if (!opener?.isConnected || isFocusLost()) heading.value?.focus()
}
function closeDialog() {
  asking.value = null
  restoreFocus()
}

const DONE = {
  cancel: (next) => {
    if (next.status === 'EXPIRED') return '해지했습니다. 플러스가 끝났습니다.'
    // 기간이 이미 지난 구독의 해지: 예약이 아니라 더 결제되지 않는다는 뜻이다.
    return next.tier === 'PLUS' ? '해지를 예약했습니다.' : '해지했습니다. 더 결제되지 않습니다.'
  },
  resume: () => '해지를 취소했습니다. 계속 이용합니다.',
  refund: (next) => (next.status === 'REFUNDING' ? '환불을 확인하고 있습니다.' : '환불이 끝났습니다. 플러스가 종료됐습니다.'),
}

async function confirm() {
  const kind = asking.value
  if (!kind || busy.value) return
  busy.value = kind
  try {
    const next = await subscriptionApi[kind]()
    store.setMine(next)
    message.value = DONE[kind](next)
  } catch (failed) {
    const info = describeApiError(failed)
    error.value = `${info.title}. ${info.message}`
    // 응답을 못 받았거나 상태가 달라졌을 수 있다.
    await store.loadMine()
  } finally {
    busy.value = null
    asking.value = null
  }
  loadPayments()
  if (user.profile) user.refresh()
  restoreFocus()
}

async function changeCard() {
  if (busy.value) return
  busy.value = 'card'
  message.value = ''
  error.value = ''
  try {
    await registerCard({ flow: 'change', router })
  } catch (failed) {
    busy.value = null
    if (isApiError(failed)) {
      const info = describeApiError(failed)
      error.value = `${info.title}. ${info.message}`
    } else error.value = windowFailureText(failed.code)
  }
}

async function recheck() {
  if (busy.value) return
  busy.value = 'recheck'
  message.value = ''
  await load()
  busy.value = null
  message.value = view.value ? `상태를 확인했습니다. ${view.value.title}` : ''
}

const onPageShow = (event) => event.persisted && busy.value === 'card' && (busy.value = null)
onMounted(() => window.addEventListener('pageshow', onPageShow))
onBeforeUnmount(() => window.removeEventListener('pageshow', onPageShow))
</script>

<template>
  <section class="page sub-page" aria-labelledby="page-title">
    <AuthTopBar @back="backToMyProfile(router)">
      <h1 id="page-title" class="page-title post-topbar__title">구독 관리</h1>
    </AuthTopBar>

    <p class="sub-note" data-testid="sub-test-payment">{{ TEST_PAYMENT_NOTICE }}</p>

    <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState v-else-if="store.mineStatus === 'unavailable'" title="지금은 이용할 수 없습니다" description="구독 기능을 잠시 쓸 수 없습니다." />
    <ApiErrorState v-else-if="store.mineError" :error="store.mineError" @retry="load" />
    <LoadingState v-else-if="!view" message="구독 정보를 불러오는 중입니다…" />

    <template v-else>
      <p class="sub-result" role="status" aria-live="polite" data-testid="sub-result">{{ message }}</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>

      <div class="sub-card" :data-sub-kind="view.kind">
        <p class="sub-badge" :class="`sub-badge--${view.tone}`">{{ view.badge }}</p>
        <h2 ref="heading" tabindex="-1">{{ view.title }}</h2>
        <p>{{ view.description }}</p>
        <dl v-if="view.nextPayment" class="sub-facts">
          <div>
            <dt>다음 결제</dt>
            <dd>{{ view.nextPayment.at }}<template v-if="view.nextPayment.amount"> · {{ view.nextPayment.amount }}</template></dd>
          </div>
        </dl>
        <button v-if="view.actions.resume" type="button" class="button button--block" :disabled="busy !== null" @click="ask('resume', $event)">
          해지 취소
        </button>
        <button v-if="view.actions.cancel" type="button" class="button button--block sub-button--plain" :disabled="busy !== null" @click="ask('cancel', $event)">
          구독 해지
        </button>
        <button v-if="view.actions.recheck" type="button" class="button button--block sub-button--plain" :disabled="busy !== null" @click="recheck">
          {{ busy === 'recheck' ? '확인 중…' : '상태 다시 확인' }}
        </button>
        <RouterLink v-if="view.actions.restart" :to="PLUS_PATH" class="button button--block">agrimate 플러스 보기</RouterLink>
      </div>

      <div v-if="view.card || view.actions.changeCard" class="sub-card">
        <h2>결제 카드</h2>
        <p v-if="view.card" data-testid="sub-card-label">{{ view.card }}</p>
        <template v-if="view.actions.changeCard">
          <button v-if="cardMethod === 'toss' || cardMethod === 'fake'" type="button" class="button button--block button--secondary" :disabled="busy !== null" @click="changeCard">
            {{ busy === 'card' ? '카드 등록창을 여는 중…' : '카드 변경' }}
          </button>
          <p v-else class="sub-muted">지금은 카드를 바꿀 수 없습니다.</p>
        </template>
      </div>

      <div v-if="view.refund" class="sub-card" data-testid="sub-refund">
        <h2>환불</h2>
        <template v-if="view.refund.available">
          <p>{{ view.refund.deadline }}까지 전액 환불을 요청할 수 있습니다.</p>
          <button type="button" class="button button--block button--danger" :disabled="busy !== null" @click="ask('refund', $event)">환불 요청</button>
        </template>
        <p v-else>{{ view.refund.reason }}</p>
      </div>

      <div class="sub-card">
        <h2>결제 내역</h2>
        <ApiErrorState v-if="paymentsError" :error="paymentsError" @retry="loadPayments" />
        <p v-else-if="!payments" class="sub-muted" role="status">결제 내역을 불러오는 중입니다…</p>
        <p v-else-if="!rows.length" class="sub-muted">결제 내역이 없습니다.</p>
        <ul v-else class="sub-payments" data-testid="sub-payments">
          <li v-for="row in rows" :key="row.key">
            <strong>{{ row.title }}</strong>
            <span :class="{ 'is-failed': row.failed }">{{ row.status }}</span>
            <span class="sub-muted">{{ row.detail }}</span>
          </li>
        </ul>
      </div>
    </template>

    <ConfirmDialog
      v-if="asking"
      :title="DIALOGS[asking].title"
      :message="dialogMessage"
      cancel-label="닫기"
      :confirm-label="DIALOGS[asking].confirmLabel"
      :busy-label="DIALOGS[asking].busyLabel"
      :busy="busy !== null"
      :danger="DIALOGS[asking].danger"
      @cancel="closeDialog"
      @confirm="confirm"
    />
  </section>
</template>
