<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { authClient, setAuthFlash } from '@/auth/appSession'
import {
  CODE_LENGTH,
  PASSWORD_RESET_DONE_FLASH,
  RESET_MESSAGES,
  RESEND_INTERVAL_SECONDS,
  createPasswordResetApi,
  createPasswordResetFlow,
  validateResetCode,
} from '@/auth/passwordReset'
import { PASSWORD_MIN_LENGTH } from '@/auth/signup'
import { registerUnsavedInput } from '@/router/unsavedInput'

/**
 * A10~A12 비밀번호 찾기·재설정 (A-10 코드 보내기, A-11 코드 확인, A-12 새 비밀번호). VITE_PASSWORD_RESET=true일 때만 라우터에 등록된다.
 * 코드·새 비밀번호·재설정 토큰은 메모리에만 두고(토큰은 흐름 객체 안에만 있다) 화면을 떠나면 지운다. 안내 문구는 계정이 있는지 알려 주지 않는다.
 */
const router = useRouter()
const state = shallowRef(null)
const flow = createPasswordResetFlow({
  api: createPasswordResetApi(authClient),
  onChange: (next) => (state.value = next),
})
state.value = flow.getState()

const email = ref('')
const code = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const fieldErrors = ref({})
const headingRef = ref(null)
const errorRef = ref(null)
const emailRef = ref(null)
const codeRef = ref(null)
const newPasswordRef = ref(null)

const step = computed(() => state.value.step)
const busy = computed(() => state.value.busy)
const error = computed(() => state.value.error)

// 남은 시간 표시용 시계: 시각 차이로 계산하므로 탭이 느려져도 어긋나지 않는다. 코드 단계에서만 돈다.
const clock = ref(Date.now())
let timer = null
function stopClock() {
  if (timer) clearInterval(timer)
  timer = null
}
watch(
  step,
  (value) => {
    stopClock()
    if (value === 'code') {
      clock.value = Date.now()
      timer = setInterval(() => (clock.value = Date.now()), 1000)
    }
  },
  { immediate: true },
)
const remainingSeconds = computed(() => Math.max(0, Math.ceil((state.value.codeExpiresAt - clock.value) / 1000)))
const resendSeconds = computed(() => Math.max(0, Math.ceil((state.value.resendAt - clock.value) / 1000)))
const canResend = computed(() => resendSeconds.value === 0 && !busy.value)
const clockText = computed(() => {
  const minutes = Math.floor(remainingSeconds.value / 60)
  const seconds = String(remainingSeconds.value % 60).padStart(2, '0')
  return `${minutes}분 ${seconds}초`
})
// 스크린 리더에는 매초 읽히지 않게 눈에 보이는 시간은 숨기고, 1분 이하·끝남일 때 한 번씩만 알린다.
const timeAnnouncement = computed(() => {
  if (step.value !== 'code' || !state.value.codeUsable) return ''
  if (remainingSeconds.value === 0) return '코드 사용 시간이 끝났습니다. 인증 코드를 다시 보내 주세요.'
  if (remainingSeconds.value <= 60) return '코드 사용 시간이 1분 이하로 남았습니다.'
  return ''
})
const resendAnnouncement = computed(() => (step.value === 'code' && canResend.value ? '인증 코드를 다시 보낼 수 있습니다.' : ''))

const notice = computed(() => {
  switch (state.value.notice) {
    case 'sent':
      return RESET_MESSAGES.sent
    case 'resent':
      return RESET_MESSAGES.resent
    case 'restart':
      return RESET_MESSAGES.restart
    case 'outcome-unknown':
      return RESET_MESSAGES.outcomeUnknown
    default:
      return ''
  }
})
// 오류와 입력 오류는 한 곳에 보이고 입력칸이 aria-describedby로 가리킨다.
const localError = ref('')
const errorMessage = computed(() => localError.value || error.value?.message || '')

const hasInput = () =>
  Boolean(email.value.trim() || code.value || newPassword.value || confirmPassword.value) ||
  step.value === 'code' ||
  step.value === 'password'
// 입력 중이거나 인증이 진행 중인 동안은 첫 로딩의 복원이 로그인으로 끝나도 라우터가 이 화면에서 옮기지 않는다.
const unregisterUnsavedInput = registerUnsavedInput(hasInput)

function clearSecrets() {
  code.value = ''
  newPassword.value = ''
  confirmPassword.value = ''
  fieldErrors.value = {}
}
onBeforeUnmount(() => {
  stopClock()
  unregisterUnsavedInput()
  flow.dispose() // 진행 중 요청 취소, 토큰 폐기
  clearSecrets()
})

async function focusError() {
  await nextTick()
  errorRef.value?.focus()
}
async function focusStep(value) {
  await nextTick()
  const target = { email: emailRef, code: codeRef, password: newPasswordRef }[value]?.value ?? headingRef.value
  target?.focus()
}

// 단계가 바뀌면 그 단계의 첫 입력(없으면 제목)으로 포커스를 옮긴다. 안내는 role=status 줄이 읽는다.
watch(step, (value, previous) => {
  localError.value = ''
  if (previous === 'password' && value !== 'password') clearSecrets()
  if (value === 'done') return
  focusStep(value)
})
// 코드를 새로 받으면(다시 보내기) 입력해 둔 이전 코드를 비운다.
watch(
  () => state.value.issue,
  () => {
    code.value = ''
    localError.value = ''
  },
)
watch(
  () => state.value.error,
  (value) => {
    if (value) focusError()
  },
)

async function onRequestCode() {
  if (busy.value) return
  localError.value = ''
  const ok = await flow.requestCode(email.value)
  if (ok) email.value = state.value.email
}
async function onResend() {
  if (!canResend.value) return
  localError.value = ''
  await flow.requestCode(state.value.email)
}
async function onVerify() {
  if (busy.value) return
  localError.value = validateResetCode(code.value) ?? ''
  if (localError.value) return focusError()
  const ok = await flow.verifyCode(code.value)
  if (ok) code.value = ''
}
async function onReset() {
  if (busy.value) return
  localError.value = ''
  fieldErrors.value = {}
  const result = await flow.resetPassword(newPassword.value, confirmPassword.value)
  if (result && typeof result === 'object') {
    fieldErrors.value = result.fields
    await nextTick()
    document.querySelector('.auth-page [aria-invalid="true"]')?.focus()
    return
  }
  if (result === true) {
    clearSecrets()
    setAuthFlash(PASSWORD_RESET_DONE_FLASH) // 가입 완료 안내와 같은 방식: 메모리에만 두고 로그인 화면이 한 번 읽는다
    await router.push('/login')
    return
  }
  // 실패: 이유에 따라 새 비밀번호를 지울지 정한다(결과 불명·토큰 무효는 화면이 바뀌며 지운다)
  if (state.value.step !== 'password') clearSecrets()
}
function onChangeEmail() {
  clearSecrets()
  flow.restart({ keepEmail: true })
  email.value = state.value.email
}
function onRestart() {
  clearSecrets()
  flow.restart({ keepEmail: true })
  email.value = state.value.email
}
const describedBy = computed(() => (errorMessage.value ? 'reset-error' : undefined))
</script>

<template>
  <section class="page auth-page" aria-labelledby="page-title" data-page="password-reset">
    <h1 id="page-title" ref="headingRef" class="page-title" tabindex="-1">비밀번호 찾기</h1>
    <p v-if="step !== 'unknown'" class="muted" data-testid="reset-steps">
      <template v-if="step === 'email'">1단계 / 3단계 · 이메일 입력</template>
      <template v-else-if="step === 'code'">2단계 / 3단계 · 인증 코드 입력</template>
      <template v-else>3단계 / 3단계 · 새 비밀번호 입력</template>
    </p>

    <!-- 단계가 바뀔 때 읽히는 안내. 시간은 매초가 아니라 정해진 때만 바뀐다. -->
    <p v-if="notice" class="notice" role="status" data-testid="reset-notice">{{ notice }}</p>
    <p class="visually-hidden" role="status" data-testid="reset-time-announcement">{{ timeAnnouncement }}</p>
    <p class="visually-hidden" role="status" data-testid="reset-resend-announcement">{{ resendAnnouncement }}</p>

    <p v-if="errorMessage" id="reset-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reset-error">
      {{ errorMessage }}
    </p>

    <!-- 1단계: 이메일 -->
    <form v-if="step === 'email'" class="form" novalidate :aria-busy="busy" @submit.prevent="onRequestCode">
      <p class="muted">가입한 이메일을 입력하면 인증 코드를 보내 드립니다.</p>
      <div class="field">
        <label for="reset-email">이메일</label>
        <input
          id="reset-email"
          ref="emailRef"
          v-model="email"
          class="input"
          type="email"
          name="email"
          autocomplete="email"
          inputmode="email"
          required
          :readonly="busy"
          :aria-invalid="errorMessage ? 'true' : undefined"
          :aria-describedby="describedBy"
        />
      </div>
      <button class="button button--block" type="submit" :disabled="busy">{{ busy ? '보내는 중…' : '인증 코드 보내기' }}</button>
    </form>

    <!-- 2단계: 코드 -->
    <template v-else-if="step === 'code'">
      <p class="muted">
        보낸 곳: 입력하신 이메일 · 코드는 5분 동안 쓸 수 있습니다.
        <strong aria-hidden="true" data-testid="reset-remaining">남은 시간 {{ clockText }}</strong>
      </p>
      <form class="form" novalidate :aria-busy="busy" @submit.prevent="onVerify">
        <div class="field">
          <label for="reset-code">인증 코드 (숫자 {{ CODE_LENGTH }}자리)</label>
          <input
            id="reset-code"
            ref="codeRef"
            v-model="code"
            class="input"
            type="text"
            name="one-time-code"
            inputmode="numeric"
            autocomplete="one-time-code"
            pattern="[0-9]*"
            required
            :readonly="busy"
            :disabled="!state.codeUsable"
            :aria-invalid="errorMessage ? 'true' : undefined"
            :aria-describedby="describedBy"
          />
        </div>
        <button class="button button--block" type="submit" :disabled="busy || !state.codeUsable">{{ busy ? '확인 중…' : '코드 확인' }}</button>
      </form>

      <div class="form" data-testid="reset-resend">
        <p id="reset-resend-hint" class="field-hint">
          다시 보내면 이전 코드는 쓸 수 없습니다. 코드를 받고 {{ RESEND_INTERVAL_SECONDS }}초가 지나야 다시 보낼 수 있습니다.
        </p>
        <button
          class="button button--secondary button--block"
          type="button"
          :disabled="!canResend"
          aria-describedby="reset-resend-hint"
          @click="onResend"
        >
          인증 코드 다시 보내기
        </button>
        <p v-if="resendSeconds > 0" class="field-hint" aria-hidden="true" data-testid="reset-resend-wait">{{ resendSeconds }}초 뒤에 다시 보낼 수 있습니다.</p>
        <button class="button button--secondary button--block" type="button" :disabled="busy" @click="onChangeEmail">이메일 다시 입력</button>
      </div>
    </template>

    <!-- 3단계: 새 비밀번호 -->
    <form v-else-if="step === 'password'" class="form" novalidate :aria-busy="busy" @submit.prevent="onReset">
      <p class="muted">인증이 끝났습니다. 10분 안에 새 비밀번호를 정해 주세요.</p>
      <div class="field">
        <label for="reset-new-password">새 비밀번호</label>
        <input
          id="reset-new-password"
          ref="newPasswordRef"
          v-model="newPassword"
          class="input"
          type="password"
          name="new-password"
          autocomplete="new-password"
          required
          :readonly="busy"
          :aria-invalid="fieldErrors.newPassword || (errorMessage && !fieldErrors.confirmPassword) ? 'true' : undefined"
          :aria-describedby="`reset-new-password-hint${fieldErrors.newPassword ? ' reset-new-password-msg' : ''}${describedBy ? ' reset-error' : ''}`"
          @input="fieldErrors = { ...fieldErrors, newPassword: '' }"
        />
        <p id="reset-new-password-hint" class="field-hint">{{ PASSWORD_MIN_LENGTH }}자 이상</p>
        <p v-if="fieldErrors.newPassword" id="reset-new-password-msg" class="field-message field-message--error">{{ fieldErrors.newPassword }}</p>
      </div>
      <div class="field">
        <label for="reset-confirm-password">새 비밀번호 확인</label>
        <input
          id="reset-confirm-password"
          v-model="confirmPassword"
          class="input"
          type="password"
          name="confirm-password"
          autocomplete="new-password"
          required
          :readonly="busy"
          :aria-invalid="fieldErrors.confirmPassword ? 'true' : undefined"
          :aria-describedby="fieldErrors.confirmPassword ? 'reset-confirm-password-msg' : undefined"
          @input="fieldErrors = { ...fieldErrors, confirmPassword: '' }"
        />
        <p v-if="fieldErrors.confirmPassword" id="reset-confirm-password-msg" class="field-message field-message--error">{{ fieldErrors.confirmPassword }}</p>
      </div>
      <button class="button button--block" type="submit" :disabled="busy">{{ busy ? '바꾸는 중…' : '비밀번호 바꾸기' }}</button>
    </form>

    <!-- 결과를 알 수 없음: 다시 보내지 않고, 새 비밀번호로 로그인해 보도록 안내한다 -->
    <div v-else-if="step === 'unknown'" class="form" data-testid="reset-unknown">
      <RouterLink class="button button--block" to="/login">새 비밀번호로 로그인해 보기</RouterLink>
      <button class="button button--secondary button--block" type="button" @click="onRestart">처음부터 다시 하기</button>
    </div>

    <p class="form-footer"><RouterLink to="/login">로그인으로 돌아가기</RouterLink></p>
  </section>
</template>
