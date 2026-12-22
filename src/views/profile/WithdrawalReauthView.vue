<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { apiClient } from '@/api/client'
import { authSession } from '@/auth/appSession'
import { CODE_LENGTH, validateResetCode, waitText } from '@/auth/passwordReset'
import { WITHDRAWN_DONE_TEXT } from '@/auth/sessionNoticeView'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import {
  createReauthReturnFlow,
  createSocialWithdrawalApi,
  parseReauthStatus,
  SOCIAL_TEXT,
} from '@/features/profile/socialWithdrawal'
import { createWithdrawalCompletion, WITHDRAWAL_TEXT } from '@/features/profile/withdrawal'
import { backToMyProfile } from '@/router/profileBack'
import { useAuthStore } from '@/stores/auth'

/**
 * 소셜 탈퇴 재인증의 복귀 화면 (M-16 → /auth/oauth/reauth, SCRUM-28). 주소에서는 status만 읽고 바로 query를 지운다.
 * 세션은 앱 첫 로딩의 A-5가 복구하기를 기다린다. 로그인 상태가 아니면 요청 없이 안내만 하고 로그인 화면으로 보내지 않는다.
 * 증명(reauthToken)은 흐름 객체 안에만, 코드는 이 화면의 입력 값에만 둔다. 규칙은 features/profile/socialWithdrawal.js가 가진다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const status = parseReauthStatus(route.query.status)
const finished = shallowRef(false)

// 완료 처리는 비밀번호 경로와 같다: 세션이 끝나는 순간 홈으로 보내고, 완료 안내는 세션 안내 영역이 한 번 알린다.
const completion = createWithdrawalCompletion({
  session: authSession,
  onFinished() {
    finished.value = true
    router.replace({ name: 'home' })
  },
})

const clock = ref(Date.now())
const state = shallowRef(null)
const flow = createReauthReturnFlow({
  status,
  api: createSocialWithdrawalApi(apiClient),
  withdraw: (input) => completion.withdraw(input),
  isSignedIn: () => {
    const now = auth.currentState()
    return now.status === 'authenticated' && now.busy !== 'logging-in'
  },
  onChange: (next) => {
    clock.value = Date.now()
    state.value = next
  },
})
state.value = flow.getState()
const step = computed(() => state.value.step)
const busy = computed(() => state.value.busy)
const error = computed(() => state.value.error)

const code = ref('')
const headingRef = ref(null)
const errorRef = ref(null)
const codeRef = ref(null)
const confirmRef = ref(null)

const resendSeconds = computed(() => Math.max(0, Math.ceil((state.value.resendAt - clock.value) / 1000)))
const canResend = computed(() => resendSeconds.value === 0 && !busy.value)
const remainingSeconds = computed(() =>
  state.value.codeExpiresAt === null ? null : Math.max(0, Math.ceil((state.value.codeExpiresAt - clock.value) / 1000)),
)
const clockText = computed(() => {
  const left = remainingSeconds.value ?? 0
  return `${Math.floor(left / 60)}분 ${String(left % 60).padStart(2, '0')}초`
})
const timeUp = computed(() => step.value === 'code' && state.value.codeUsable && remainingSeconds.value === 0)
const notice = computed(
  () => ({ sent: SOCIAL_TEXT.codeSent, resent: SOCIAL_TEXT.codeResent, unsure: SOCIAL_TEXT.codeUnsure })[state.value.notice] ?? '',
)
const resendAnnouncement = computed(() => (step.value === 'code' && resendSeconds.value === 0 ? '코드를 다시 받을 수 있습니다.' : ''))
const describedBy = computed(() => (error.value ? 'reauth-code-hint reauth-error' : 'reauth-code-hint'))
const title = computed(() => {
  if (step.value === 'failed') return SOCIAL_TEXT.failedTitle
  if (step.value === 'signed-out') return SOCIAL_TEXT.signedOutTitle
  if (step.value === 'stopped') return state.value.uncertain ? SOCIAL_TEXT.uncertainTitle : SOCIAL_TEXT.stoppedTitle
  if (step.value === 'email') return SOCIAL_TEXT.emailTitle
  if (step.value === 'code') return SOCIAL_TEXT.codeTitle
  return ''
})
const loginTarget = { name: 'login', query: { redirect: '/profile/withdrawal' } }

// 남은 시간·재전송 대기·증명 만료를 보는 시계
let timer = null
onMounted(() => {
  timer = setInterval(() => {
    clock.value = Date.now()
    flow.checkExpiry()
  }, 1000)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  flow.dispose() // 진행 중 요청 취소, 증명 폐기
  completion.dispose()
  code.value = ''
})

// 세션 복구(A-5)가 끝나기를 기다렸다가 시작하고, 진행 중 세션이 끝나면 증명을 버린다.
let addressCleared = false
function followSession() {
  if (!addressCleared || finished.value) return
  if (auth.hasAccountSession) {
    if (step.value === 'waiting') flow.start()
  } else if (auth.status === 'anonymous' && !auth.loginUnconfirmed) {
    flow.signedOut()
  }
}
watch(() => [auth.status, auth.hasAccountSession, auth.loginUnconfirmed], followSession)

onMounted(async () => {
  try {
    await router.replace({ path: route.path, query: {}, hash: '' })
  } catch {
    return // 주소를 지우지 못하면 요청을 보내지 않는다
  }
  addressCleared = true
  if (step.value === 'failed') focusHeading()
  followSession()
})

async function focusHeading() {
  await nextTick()
  headingRef.value?.focus()
}
// 단계가 바뀌면 그 단계의 첫 입력(코드), 확인 구역, 또는 제목으로 초점을 옮긴다.
watch(step, async (value) => {
  if (value !== 'code') code.value = ''
  if (value === 'done' || value === 'waiting' || value === 'verifying') return
  await nextTick()
  const target = { code: codeRef, confirm: confirmRef }[value] ?? headingRef
  // 전송 결과를 모르는 채 코드 단계로 온 경우는 오류 안내가 먼저다
  ;(value === 'code' && error.value ? errorRef : target).value?.focus()
})
// 새 코드를 받으면 이전 입력을 비우고 코드 칸으로 간다.
watch(
  () => state.value.issue,
  async () => {
    code.value = ''
    await nextTick()
    codeRef.value?.focus()
  },
)
watch(error, async (value) => {
  if (!value) return
  await nextTick()
  errorRef.value?.focus()
})

async function onRequestCode() {
  if (!canResend.value) return
  await flow.requestCode()
}
async function onSubmitCode() {
  const entered = code.value
  const before = state.value
  await flow.submitCode(entered)
  // 서버가 이 코드를 판정했으면(틀림·만료·횟수 초과) 지운다. 형식 오류(보내지 않음)와 연결 실패 등은 고치거나 다시 누를 수 있게 둔다.
  if (state.value !== before && state.value.error?.input && !validateResetCode(entered)) code.value = ''
}
function restart() {
  router.replace({ name: 'profile-withdrawal' })
}
</script>

<template>
  <section class="page auth-page withdrawal-page profile-screen" aria-labelledby="page-title">
    <AuthTopBar @back="backToMyProfile(router)">
      <h1 id="page-title" class="page-title post-topbar__title">{{ SOCIAL_TEXT.pageTitle }}</h1>
    </AuthTopBar>

    <div class="withdrawal auth-card" data-testid="reauth-return" :data-step="step">
      <p v-if="finished" class="notice" data-testid="withdrawal-finished">{{ WITHDRAWN_DONE_TEXT }}</p>
      <template v-else-if="step === 'waiting'">
        <LoginUnconfirmedState v-if="auth.loginUnconfirmed" />
        <LoadingState v-else :message="SOCIAL_TEXT.waiting" />
      </template>
      <LoadingState v-else-if="step === 'verifying'" :message="SOCIAL_TEXT.verifying" />
      <template v-else>
        <h2 v-if="title" ref="headingRef" class="withdrawal-notes__title" tabindex="-1" data-testid="reauth-title">{{ title }}</h2>
        <p v-if="notice && step === 'code'" class="notice notice--result" role="status" data-testid="reauth-notice">{{ notice }}</p>
        <p class="visually-hidden" role="status">{{ resendAnnouncement }}</p>
        <p v-if="error" id="reauth-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reauth-error">
          {{ error.message }}
        </p>

        <div v-if="step === 'email'" class="form">
          <p id="reauth-email-lead">{{ SOCIAL_TEXT.emailLead }}</p>
          <button
            type="button"
            class="button button--block"
            :aria-disabled="canResend ? undefined : 'true'"
            aria-describedby="reauth-email-lead"
            data-testid="reauth-request-code"
            @click="onRequestCode"
          >
            {{ busy ? SOCIAL_TEXT.sending : SOCIAL_TEXT.requestCode }}
          </button>
          <p v-if="resendSeconds > 0" class="field-hint" aria-hidden="true" data-testid="reauth-resend-wait">
            {{ waitText(resendSeconds) }}에 다시 받을 수 있습니다.
          </p>
          <button type="button" class="button button--block button--secondary" @click="restart">{{ SOCIAL_TEXT.restart }}</button>
        </div>

        <template v-else-if="step === 'code'">
          <p v-if="remainingSeconds !== null && state.codeUsable" class="muted">
            <strong class="auth-remaining" aria-hidden="true" data-testid="reauth-remaining">남은 시간 {{ clockText }}</strong>
          </p>
          <p v-if="timeUp" class="form-error" role="status" data-testid="reauth-time-up">코드 사용 시간이 지났습니다. 코드를 다시 받아 주세요.</p>
          <form class="form" novalidate :aria-busy="busy" @submit.prevent="onSubmitCode">
            <div class="field">
              <label for="reauth-code">{{ SOCIAL_TEXT.codeLabel }}</label>
              <input
                id="reauth-code"
                ref="codeRef"
                v-model="code"
                class="input"
                type="text"
                name="one-time-code"
                inputmode="numeric"
                autocomplete="one-time-code"
                pattern="[0-9]*"
                :maxlength="CODE_LENGTH + 3"
                required
                :readonly="busy"
                :disabled="!state.codeUsable"
                :aria-invalid="error?.input ? 'true' : undefined"
                :aria-describedby="describedBy"
              />
              <p id="reauth-code-hint" class="field-hint">{{ SOCIAL_TEXT.codeHint }}</p>
            </div>
            <button class="button button--block" type="submit" :disabled="!state.codeUsable || timeUp" :aria-disabled="busy ? 'true' : undefined">
              {{ busy ? SOCIAL_TEXT.checking : SOCIAL_TEXT.submitCode }}
            </button>
          </form>
          <div class="form">
            <button
              type="button"
              class="button button--block button--secondary"
              :disabled="resendSeconds > 0"
              :aria-disabled="busy ? 'true' : undefined"
              data-testid="reauth-resend"
              @click="onRequestCode"
            >
              {{ SOCIAL_TEXT.resendCode }}
            </button>
            <p v-if="resendSeconds > 0" class="field-hint" aria-hidden="true" data-testid="reauth-resend-wait">
              {{ waitText(resendSeconds) }}에 다시 받을 수 있습니다.
            </p>
            <button type="button" class="button button--block button--secondary" @click="restart">{{ SOCIAL_TEXT.restart }}</button>
          </div>
        </template>

        <template v-else-if="step === 'confirm'">
          <p data-testid="reauth-confirm-lead">{{ SOCIAL_TEXT.confirmLead }}</p>
          <section
            ref="confirmRef"
            class="withdrawal-confirm"
            role="alertdialog"
            tabindex="-1"
            aria-labelledby="withdrawal-confirm-title"
            aria-describedby="withdrawal-confirm-desc"
            data-testid="withdrawal-confirm"
            @keydown.esc.stop.prevent="!busy && restart()"
          >
            <h2 id="withdrawal-confirm-title" class="withdrawal-confirm__title">{{ WITHDRAWAL_TEXT.confirmTitle }}</h2>
            <p id="withdrawal-confirm-desc">{{ WITHDRAWAL_TEXT.confirmDescription }}</p>
            <div class="withdrawal-actions">
              <button type="button" class="button button--secondary" :aria-disabled="busy ? 'true' : undefined" @click="!busy && restart()">
                {{ WITHDRAWAL_TEXT.cancel }}
              </button>
              <button type="button" class="button button--danger-solid" :aria-disabled="busy ? 'true' : undefined" @click="flow.confirm()">
                {{ busy ? WITHDRAWAL_TEXT.submitting : WITHDRAWAL_TEXT.confirmSubmit }}
              </button>
            </div>
          </section>
        </template>

        <div v-else-if="step === 'signed-out'" class="form">
          <p data-testid="reauth-signed-out">{{ SOCIAL_TEXT.signedOut }}</p>
          <RouterLink :to="loginTarget" class="button button--block">{{ SOCIAL_TEXT.loginLink }}</RouterLink>
        </div>

        <div v-else-if="step === 'failed' || step === 'stopped'" class="form">
          <p :class="step === 'stopped' ? 'form-error' : 'notice'" data-testid="reauth-message">
            {{ step === 'failed' ? SOCIAL_TEXT.failed : state.message }}
          </p>
          <button type="button" class="button button--block" data-testid="reauth-restart" @click="restart">{{ SOCIAL_TEXT.restart }}</button>
        </div>
      </template>
    </div>
  </section>
</template>
