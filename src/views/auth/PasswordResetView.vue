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
  isInputError,
  validateResetCode,
  waitText,
} from '@/auth/passwordReset'
import { PASSWORD_MIN_LENGTH } from '@/auth/signup'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import { backToLogin } from '@/router/authBack'
import { registerUnsavedInput } from '@/router/unsavedInput'

/**
 * A10~A12 비밀번호 찾기·재설정 (A-10 코드 보내기, A-11 코드 확인, A-12 새 비밀번호). VITE_PASSWORD_RESET=true일 때만 라우터에 등록된다.
 * 코드·새 비밀번호·재설정 토큰은 메모리에만 두고(토큰은 흐름 객체 안에만 있다) 화면을 떠나면 지운다. 안내 문구는 계정이 있는지 알려 주지 않는다.
 */
const router = useRouter()
const state = shallowRef(null)
// 남은 시간 표시용 시계: 시각 차이로 계산하므로 탭이 느려져도 어긋나지 않는다. 코드 단계에서만 돈다.
// 1초 간격 말고도 발급 상태가 바뀔 때마다 갱신한다: 묵은 시계로 새 만료·재전송 시각을 올림하면 최대 1초 부풀려 보인다.
const clock = ref(Date.now())
const flow = createPasswordResetFlow({
  api: createPasswordResetApi(authClient),
  onChange: (next) => {
    clock.value = Date.now()
    state.value = next
  },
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
// codeKnown이 false(받은 코드를 직접 입력·재전송 응답 유실)이면 남은 시간을 모르므로 보이지도, 막지도 않는다.
const codeKnown = computed(() => state.value.codeKnown)
const remainingSeconds = computed(() =>
  state.value.codeExpiresAt == null ? null : Math.max(0, Math.ceil((state.value.codeExpiresAt - clock.value) / 1000)),
)
const resendSeconds = computed(() => Math.max(0, Math.ceil((state.value.resendAt - clock.value) / 1000)))
// 안내 문구는 요청 중 여부와 따로 정한다: 요청 중에 비었다가 다시 채워지면 스크린 리더가 매번 다시 읽는다.
const resendReady = computed(() => resendSeconds.value === 0)
// 오류 문구와 같은 단위 변환("840초"가 아니라 "14분 뒤")
const resendWaitText = computed(() => waitText(resendSeconds.value))
const canResend = computed(() => resendReady.value && !busy.value)
// 남은 시간이 0이 되면 코드 확인을 막고 다시 보내기를 안내한다(흐름도 같은 때 요청 없이 같은 안내를 한다).
const timeUp = computed(() => step.value === 'code' && codeKnown.value && state.value.codeUsable && remainingSeconds.value === 0)
const clockText = computed(() => {
  const left = remainingSeconds.value ?? 0
  const minutes = Math.floor(left / 60)
  const seconds = String(left % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
})
// 스크린 리더에는 매초 읽히지 않게 눈에 보이는 시간은 숨기고, 1분 이하·끝남일 때 한 번씩만 알린다.
const timeAnnouncement = computed(() => {
  if (step.value !== 'code' || !state.value.codeUsable || !codeKnown.value) return ''
  // 0초일 때는 눈에 보이는 role="status" 안내(timeUp)가 읽힌다
  if (remainingSeconds.value > 0 && remainingSeconds.value <= 60) return '코드 사용 시간이 1분 이하로 남았습니다.'
  return ''
})
const resendAnnouncement = computed(() => (step.value === 'code' && resendReady.value ? '인증 코드를 다시 보낼 수 있습니다.' : ''))

const notice = computed(() => {
  switch (state.value.notice) {
    case 'sent':
      return RESET_MESSAGES.sent
    case 'resent':
      return RESET_MESSAGES.resent
    case 'returned':
      return RESET_MESSAGES.returned
    case 'received':
      return RESET_MESSAGES.received
    case 'resend-unsure':
      return RESET_MESSAGES.resendUnsure
    case 'restart':
      return RESET_MESSAGES.restart
    case 'restart-unchanged':
      return RESET_MESSAGES.restartUnchanged
    case 'outcome-unknown':
      return RESET_MESSAGES.outcomeUnknown
    default:
      return ''
  }
})
// 오류와 입력 오류는 한 곳에 보이고 입력칸이 aria-describedby로 가리킨다.
const localError = ref('')
const errorMessage = computed(() => localError.value || error.value?.message || '')
// 입력칸 값 때문에 생긴 오류일 때만 aria-invalid를 붙인다(연결·서버 장애·요청 제한·시간 만료는 입력과 무관).
const inputInvalid = computed(() => Boolean(localError.value) || isInputError(error.value))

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
// 코드를 새로 받으면(다시 보내기) 입력해 둔 이전 코드를 비우고 코드 입력칸으로 포커스를 옮긴다.
// 횟수 초과·만료로 잠겼던 칸은 같은 갱신에서 풀리고(nextTick 뒤), 눌렀던 다시 보내기 버튼은 잠겨 포커스를 잃기 때문이다.
watch(
  () => state.value.issue,
  () => {
    code.value = ''
    localError.value = ''
    focusStep('code')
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
  flow.changeEmail() // 보낸 코드를 기억한다: 같은 이메일로 다시 요청하면 요청 없이 코드 단계로 돌아온다
  email.value = state.value.email
}
function onUseReceivedCode() {
  if (busy.value) return
  localError.value = ''
  if (flow.useReceivedCode(email.value)) email.value = state.value.email
}
function onRestart() {
  clearSecrets()
  flow.restart({ keepEmail: true })
  email.value = state.value.email
}
const describedBy = computed(() => (errorMessage.value ? 'reset-error' : undefined))

// SCRUM-101 "← 뒤로": 코드 단계는 이메일 다시 입력, 새 비밀번호 단계는 처음부터 다시(아래 단추와 같은 동작, 요청 중에는 받지 않는다). 그 밖은 로그인.
function onBack() {
  const previous = { code: onChangeEmail, password: onRestart }[step.value]
  if (!previous) return backToLogin(router)
  if (!busy.value) previous()
}
</script>

<template>
  <section class="page auth-page auth-screen" aria-labelledby="page-title" data-page="password-reset">
    <AuthTopBar @back="onBack">
      <h1 id="page-title" ref="headingRef" class="page-title post-topbar__title" tabindex="-1">
        {{ step === 'password' || step === 'unknown' ? '비밀번호 재설정' : '비밀번호 찾기' }}
      </h1>
    </AuthTopBar>
    <div class="auth-card">
      <div v-if="step !== 'unknown'" class="auth-steps" aria-hidden="true">
        <span v-for="n in 3" :key="n" :class="{ 'is-done': n <= { email: 1, code: 2, password: 3, done: 3 }[step] }"></span>
      </div>
      <p v-if="step !== 'unknown'" class="auth-steps__label" data-testid="reset-steps">
        <template v-if="step === 'email'">1단계 / 3단계 · 이메일 입력</template>
        <template v-else-if="step === 'code'">2단계 / 3단계 · 인증 코드 입력</template>
        <template v-else>3단계 / 3단계 · 새 비밀번호 입력</template>
      </p>

      <!-- 단계가 바뀔 때 읽히는 안내. 시간은 매초가 아니라 정해진 때만 바뀐다. -->
      <p v-if="notice" class="notice notice--result" role="status" data-testid="reset-notice">{{ notice }}</p>
      <p class="visually-hidden" role="status" data-testid="reset-time-announcement">{{ timeAnnouncement }}</p>
      <p class="visually-hidden" role="status" data-testid="reset-resend-announcement">{{ resendAnnouncement }}</p>

      <!-- 1단계: 이메일 -->
      <form v-if="step === 'email'" class="form" novalidate :aria-busy="busy" @submit.prevent="onRequestCode">
        <div class="auth-lead">
          <p class="auth-lead__title">가입한 이메일로 인증 코드를 보내 드려요</p>
          <p>인증 코드 {{ CODE_LENGTH }}자리를 확인하면 새 비밀번호를 정합니다.</p>
        </div>
        <div class="field">
          <label for="reset-email">가입한 이메일</label>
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
            :aria-invalid="inputInvalid ? 'true' : undefined"
            :aria-describedby="describedBy"
          />
        </div>
        <p v-if="errorMessage" id="reset-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reset-error">{{ errorMessage }}</p>
        <button class="button button--block" type="submit" :disabled="busy">{{ busy ? '보내는 중…' : '인증 코드 보내기' }}</button>
        <!-- 429는 방금 보낸 코드 때문일 수 있다(메일함에 유효한 코드가 있을 수 있음): 그 코드를 입력하러 갈 수 있게 한다 -->
        <button
          v-if="state.canEnterReceivedCode"
          class="button button--secondary button--block"
          type="button"
          :disabled="busy"
          data-testid="reset-use-received"
          @click="onUseReceivedCode"
        >
          이미 받은 코드가 있으면 입력하기
        </button>
      </form>

      <!-- 2단계: 코드 -->
      <template v-else-if="step === 'code'">
        <p class="auth-lead__title only-narrow">메일로 받은 인증 코드를 입력해 주세요</p>
        <p class="muted" data-testid="reset-sent-to">
          입력한 이메일: <strong>{{ state.email }}</strong> — 잘못 입력했다면 아래 "이메일 다시 입력"을 눌러 주세요.
        </p>
        <p v-if="timeUp" class="form-error" role="status" data-testid="reset-time-up">코드 시간이 지났습니다. 아래 "인증 코드 다시 보내기"를 눌러 주세요.</p>
        <form class="form" novalidate :aria-busy="busy" @submit.prevent="onVerify">
          <div class="field">
            <label for="reset-code">인증 코드 (숫자 {{ CODE_LENGTH }}자리)</label>
            <div class="input-row input-row--time">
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
                :aria-invalid="inputInvalid ? 'true' : undefined"
                :aria-describedby="describedBy"
              />
              <strong v-if="codeKnown" class="auth-remaining" aria-hidden="true" data-testid="reset-remaining">남은 시간 {{ clockText }}</strong>
            </div>
            <p class="field-hint">코드는 받은 지 5분 동안 쓸 수 있습니다.</p>
          </div>
          <p v-if="errorMessage" id="reset-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reset-error">{{ errorMessage }}</p>
          <button class="button button--block" type="submit" :disabled="busy || !state.codeUsable || timeUp">{{ busy ? '확인 중…' : '코드 확인' }}</button>
        </form>

        <div class="form" data-testid="reset-resend">
          <button
            class="button button--secondary button--block"
            type="button"
            :disabled="!canResend"
            aria-describedby="reset-resend-hint"
            @click="onResend"
          >
            인증 코드 다시 보내기
          </button>
          <p id="reset-resend-hint" class="field-hint">
            다시 보내면 이전 코드는 쓸 수 없습니다. 코드를 받고 {{ RESEND_INTERVAL_SECONDS }}초가 지나야 다시 보낼 수 있습니다.
          </p>
          <p v-if="resendSeconds > 0" class="field-hint" aria-hidden="true" data-testid="reset-resend-wait">{{ resendWaitText }}에 다시 보낼 수 있습니다.</p>
          <button class="auth-textbutton" type="button" :disabled="busy" @click="onChangeEmail">이메일 다시 입력</button>
        </div>
      </template>

      <!-- 3단계: 새 비밀번호 -->
      <form v-else-if="step === 'password'" class="form" novalidate :aria-busy="busy" @submit.prevent="onReset">
        <div class="auth-lead">
          <p class="auth-lead__title">새로 쓸 비밀번호를 입력해 주세요</p>
          <p>인증이 끝났습니다. 10분 안에 새 비밀번호를 정해 주세요.</p>
        </div>
        <!-- 비밀번호 관리자가 어느 계정의 비밀번호인지 알 수 있게 입력한 이메일을 읽기 전용으로 둔다 -->
        <div class="field">
          <label for="reset-account-email">이메일 (입력한 주소)</label>
          <input
            id="reset-account-email"
            class="input"
            type="email"
            name="username"
            autocomplete="username"
            :value="state.email"
            readonly
            data-testid="reset-account-email"
          />
        </div>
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
            :aria-invalid="fieldErrors.newPassword || (inputInvalid && !fieldErrors.confirmPassword) ? 'true' : undefined"
            :aria-describedby="`reset-new-password-hint${fieldErrors.newPassword ? ' reset-new-password-msg' : ''}${describedBy ? ' reset-error' : ''}`"
            @input="fieldErrors = { ...fieldErrors, newPassword: '' }"
          />
          <p id="reset-new-password-hint" class="field-hint">{{ PASSWORD_MIN_LENGTH }}자 이상</p>
          <p v-if="fieldErrors.newPassword" id="reset-new-password-msg" class="field-message field-message--error">{{ fieldErrors.newPassword }}</p>
        </div>
        <div class="field">
          <label for="reset-confirm-password">새 비밀번호 다시 입력</label>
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
        <p v-if="errorMessage" id="reset-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reset-error">{{ errorMessage }}</p>
        <button class="button button--block" type="submit" :disabled="busy">{{ busy ? '바꾸는 중…' : '비밀번호 바꾸기' }}</button>
        <button class="button button--secondary button--block" type="button" :disabled="busy" @click="onRestart">처음부터 다시 하기</button>
      </form>

      <!-- 결과를 알 수 없음: 다시 보내지 않고, 새 비밀번호로 로그인해 보도록 안내한다 -->
      <div v-else-if="step === 'unknown'" class="form" data-testid="reset-unknown">
        <RouterLink class="button button--block" to="/login">새 비밀번호로 로그인해 보기</RouterLink>
        <button class="button button--secondary button--block" type="button" @click="onRestart">처음부터 다시 하기</button>
      </div>
    </div>

    <p v-if="errorMessage && (step === 'unknown' || step === 'done')" id="reset-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="reset-error">{{ errorMessage }}</p>
    <p class="form-footer auth-switch"><RouterLink to="/login">로그인으로 돌아가기</RouterLink></p>
  </section>
</template>
