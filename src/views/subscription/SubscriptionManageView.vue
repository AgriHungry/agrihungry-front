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
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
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
// 결제 내역 상태 글자의 색(시안: 완료 초록, 실패 빨강, 환불 보조 색, 확인 중 주황).
const rowTone = (row) => ({ 'is-failed': row.failed, 'is-refunded': row.status === '환불 완료', 'is-checking': row.status === '확인 중' })
// 버튼 배치(SCRUM-140): 카드 변경·구독 해지는 나란히, 결제 실패는 카드 변경을 앞세워 위아래로 둔다(767px 이하). 환불은 그 아래 한 줄.
// 카드를 바꿀 수 있는 설정(토스 테스트 키 또는 개발 서버의 가짜 등록)
const canChangeCard = cardMethod === 'toss' || cardMethod === 'fake'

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
  <section class="page sub-page profile-screen" aria-labelledby="page-title">
    <button type="button" class="sub-back" @click="backToMyProfile(router)"><UiIcon name="back" :size="20" :stroke="2" />프로필</button>
    <AuthTopBar @back="backToMyProfile(router)">
      <h1 id="page-title" class="page-title post-topbar__title">구독 관리</h1>
    </AuthTopBar>

    <p class="sub-note" data-testid="sub-test-payment">{{ TEST_PAYMENT_NOTICE }}</p>

    <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState v-else-if="store.mineStatus === 'unavailable'" title="지금은 이용할 수 없습니다" description="구독 기능을 잠시 쓸 수 없습니다." />
    <ApiErrorState v-else-if="store.mineError" :error="store.mineError" @retry="load" />
    <SkeletonBlock v-else-if="!view" variant="sub-manage" label="구독 정보를 불러오는 중입니다…" :count="2" />

    <template v-else>
      <p class="sub-result" role="status" aria-live="polite" data-testid="sub-result">{{ message }}</p>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>

      <div class="sub-columns">
        <div class="sub-card sub-card--state" :data-sub-kind="view.kind">
          <p class="sub-badge" :class="`sub-badge--${view.tone}`">{{ view.badge }}</p>
          <h2 ref="heading" class="sub-title" tabindex="-1">{{ view.title }}</h2>
          <p class="sub-desc">{{ view.description }}</p>
          <dl v-if="view.nextPayment || view.card || view.refund?.available" class="sub-facts">
            <div v-if="view.nextPayment">
              <dt>다음 결제</dt>
              <dd>{{ view.nextPayment.at }}<template v-if="view.nextPayment.amount"> · {{ view.nextPayment.amount }}</template></dd>
            </div>
            <div v-if="view.card">
              <dt>결제 카드</dt>
              <dd data-testid="sub-card-label">{{ view.card }}</dd>
            </div>
            <div v-if="view.refund?.available">
              <dt>환불 가능 기한</dt>
              <dd>{{ view.refund.deadline }}까지</dd>
            </div>
          </dl>
          <div class="sub-actions">
            <button v-if="view.actions.resume" type="button" class="button button--block" :disabled="busy !== null" @click="ask('resume', $event)">
              해지 취소
            </button>
            <div v-if="view.actions.changeCard || view.actions.cancel" class="sub-actions__pair" :class="{ 'sub-actions__pair--stack': view.kind === 'past-due' }">
              <template v-if="view.actions.changeCard">
                <button
                  v-if="canChangeCard"
                  type="button"
                  class="button button--block"
                  :class="{ 'sub-button--plain': view.kind !== 'past-due' }"
                  :disabled="busy !== null"
                  @click="changeCard"
                >
                  {{ busy === 'card' ? '카드 등록창을 여는 중…' : '카드 변경' }}
                </button>
              </template>
              <button v-if="view.actions.cancel" type="button" class="button button--block sub-button--plain" :disabled="busy !== null" @click="ask('cancel', $event)">
                구독 해지
              </button>
            </div>
            <button v-if="view.actions.recheck" type="button" class="button button--block sub-button--plain" :disabled="busy !== null" @click="recheck">
              {{ busy === 'recheck' ? '확인 중…' : '상태 다시 확인' }}
            </button>
            <RouterLink v-if="view.actions.restart" :to="PLUS_PATH" class="button button--block">agrimate 플러스 보기</RouterLink>
            <div v-if="view.refund" class="sub-refund" data-testid="sub-refund">
              <h3 class="visually-hidden">환불</h3>
              <template v-if="view.refund.available">
                <button type="button" class="button button--block button--danger" :disabled="busy !== null" @click="ask('refund', $event)">환불 요청</button>
                <p class="sub-hint">{{ view.refund.deadline }}까지 전액 환불을 요청할 수 있습니다.</p>
              </template>
              <p v-else class="sub-hint sub-hint--reason">{{ view.refund.reason }}</p>
            </div>
            <p v-if="view.actions.changeCard && !canChangeCard" class="sub-hint sub-hint--reason">지금은 카드를 바꿀 수 없습니다.</p>
          </div>
        </div>

        <div class="sub-card sub-card--payments">
          <h2 class="sub-head">결제 내역</h2>
          <ApiErrorState v-if="paymentsError" :error="paymentsError" @retry="loadPayments" />
          <SkeletonBlock v-else-if="!payments" variant="sub-rows" label="결제 내역을 불러오는 중입니다…" :count="1" />
          <p v-else-if="!rows.length" class="sub-muted sub-empty">결제 내역이 없습니다.</p>
          <ul v-else class="sub-payments" data-testid="sub-payments">
            <li v-for="row in rows" :key="row.key">
              <strong>{{ row.title }}</strong>
              <span class="sub-payments__status" :class="rowTone(row)">{{ row.status }}</span>
              <span class="sub-payments__meta">{{ row.detail }}</span>
            </li>
          </ul>
        </div>
      </div>
    </template>

    <ConfirmDialog
      v-if="asking"
      class="sub-dialog"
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
