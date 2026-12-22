<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { authClient, checkNicknameAvailability, setAuthFlash } from '@/auth/appSession'
import { CODE_LENGTH, validateResetCode, waitText } from '@/auth/passwordReset'
import {
  SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE,
  createAvailabilityCheck,
  signupAgreements,
  validateAgreements,
  validateNickname,
} from '@/auth/signup'
import {
  RESEND_INTERVAL_SECONDS,
  SOCIAL_MESSAGES,
  SOCIAL_SIGNUP_DONE_FLASH,
  TERMINAL_STEPS,
  createSocialSignupApi,
  createSocialSignupFlow,
  takeSocialSignupEntry,
} from '@/auth/socialSignup'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { backToLogin } from '@/router/authBack'
import { env } from '@/config/env'
import { registerUnsavedInput } from '@/router/unsavedInput'

/**
 * A5 소셜 가입 (A-13 이메일 확인 코드, A-14 코드 확인, A-9 가입 → A1 로그인 이동). 콜백 화면이 NEED_PROFILE·NEED_EMAIL_VERIFICATION일 때 온다.
 * 단계·이메일·코드는 메모리에만 둔다. 가입 증명은 HttpOnly 쿠키이므로 이 화면은 읽지 못한다.
 * 닉네임·약관·문서 버전 규칙은 이메일 가입 화면과 같은 함수를 쓴다(docs/scrum28-social-signup.md).
 */
const router = useRouter()
const documents = env.signupDocuments
const documentsInvalid = documents.status === 'invalid'

// 콜백이 넘긴 첫 단계. 없으면(새로고침·직접 접근) 닉네임·약관 단계에서 시작하고, 이메일 확인이 필요하면 A-9의 응답이 알려 준다.
const state = shallowRef(null)
const clock = ref(Date.now())
const flow = createSocialSignupFlow({
  api: createSocialSignupApi(authClient),
  start: takeSocialSignupEntry() ?? 'profile',
  onChange: (next) => {
    clock.value = Date.now()
    state.value = next
  },
})
state.value = flow.getState()

const email = ref('')
const code = ref('')
const form = reactive({ nickname: '', terms: false, privacy: false })
const touched = reactive({ nickname: false, agreements: false })
const serverErrors = reactive({ nickname: '', agreements: '' })
const localError = ref('')
// 서버가 이 화면의 문서 버전을 거절한 상태. 새로고침해 문서를 다시 확인하기 전에는 제출하지 않는다(이메일 가입과 같다).
const documentsOutdated = ref(false)
const signupBlocked = computed(() => documentsInvalid || documentsOutdated.value)
const reloadPage = () => window.location.reload()
const headingRef = ref(null)
const errorRef = ref(null)
const emailRef = ref(null)
const codeRef = ref(null)
const profileFormRef = ref(null)

const step = computed(() => state.value.step)
const busy = computed(() => state.value.busy)
const error = computed(() => state.value.error)
const terminal = computed(() => TERMINAL_STEPS.includes(step.value))

const nicknameState = shallowRef({ status: 'idle' })
const nicknameCheck = createAvailabilityCheck(
  (value, signal) => checkNicknameAvailability(value, signal),
  (s) => (nicknameState.value = s),
)
watch(
  () => form.nickname,
  () => {
    nicknameCheck.invalidate()
    serverErrors.nickname = ''
  },
)
watch(
  () => [form.terms, form.privacy],
  () => (serverErrors.agreements = ''),
)
const errors = computed(() => ({ nickname: validateNickname(form.nickname), agreements: validateAgreements(form) }))
const nicknameMessage = computed(() => {
  if (serverErrors.nickname) return { tone: 'error', text: serverErrors.nickname }
  if (touched.nickname && errors.value.nickname) return { tone: 'error', text: errors.value.nickname }
  const s = nicknameState.value
  if (s.status === 'checking') return { tone: 'muted', text: '확인 중…' }
  if (s.status === 'available') return { tone: 'ok', text: '사용할 수 있는 닉네임입니다.' }
  if (s.status === 'unavailable') return { tone: 'error', text: s.reason === 'DUPLICATED' ? '이미 사용 중인 닉네임입니다.' : '사용할 수 없는 닉네임입니다.' }
  if (s.status === 'error') return { tone: 'error', text: "닉네임을 확인하지 못했습니다. '가입하기'를 누르면 다시 확인합니다." }
  return null
})
const agreementsMessage = computed(() => serverErrors.agreements || (touched.agreements ? errors.value.agreements : null))

// 남은 시간 표시용 시계: 시각 차이로 계산한다. 코드 단계에서만 돈다.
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
const codeKnown = computed(() => state.value.codeKnown)
const remainingSeconds = computed(() =>
  state.value.codeExpiresAt == null ? null : Math.max(0, Math.ceil((state.value.codeExpiresAt - clock.value) / 1000)),
)
const resendSeconds = computed(() => Math.max(0, Math.ceil((state.value.resendAt - clock.value) / 1000)))
const resendReady = computed(() => resendSeconds.value === 0)
const canResend = computed(() => resendReady.value && !busy.value)
const timeUp = computed(() => step.value === 'code' && codeKnown.value && state.value.codeUsable && remainingSeconds.value === 0)
const clockText = computed(() => {
  const left = remainingSeconds.value ?? 0
  return `${Math.floor(left / 60)}분 ${String(left % 60).padStart(2, '0')}초`
})
const timeAnnouncement = computed(() => {
  if (step.value !== 'code' || !state.value.codeUsable || !codeKnown.value) return ''
  return remainingSeconds.value > 0 && remainingSeconds.value <= 60 ? '코드 사용 시간이 1분 이하로 남았습니다.' : ''
})
const resendAnnouncement = computed(() => (step.value === 'code' && resendReady.value ? '인증 코드를 다시 보낼 수 있습니다.' : ''))

const NOTICES = {
  'code-requested': SOCIAL_MESSAGES.codeRequested,
  'verification-required': SOCIAL_MESSAGES.verificationRequired,
  verified: SOCIAL_MESSAGES.verified,
  received: SOCIAL_MESSAGES.received,
  'resend-unsure': SOCIAL_MESSAGES.resendUnsure,
  'verify-continue': SOCIAL_MESSAGES.verifyContinue,
}
const notice = computed(() => NOTICES[state.value.notice] ?? '')
// 이메일·코드 단계의 오류는 한 곳에 보이고 입력칸이 aria-describedby로 가리킨다. 닉네임·약관 오류는 필드 옆에 보인다.
const errorMessage = computed(() => {
  if (localError.value) return localError.value
  // 닉네임·약관 단계의 오류는 필드 옆과 아래 profileFormError에 보인다.
  return step.value === 'profile' ? '' : (error.value?.message ?? '')
})
const inputInvalid = computed(() => Boolean(localError.value) || ['invalid-input', 'code-invalid'].includes(error.value?.kind))
const describedBy = computed(() => (errorMessage.value ? 'social-error' : undefined))

const hasInput = () => Boolean(email.value.trim() || code.value || form.nickname.trim() || form.terms || form.privacy) || step.value === 'code'
const unregisterUnsavedInput = registerUnsavedInput(hasInput)
// SCRUM-101: 입력이나 진행 중인 인증이 있는 채로 이 화면을 떠나면 확인한다. 가입이 끝났거나 이어 갈 수 없는 단계는 묻지 않는다.
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => step.value !== 'done' && !terminal.value && hasInput())
onBeforeUnmount(() => {
  stopClock()
  unregisterUnsavedInput()
  flow.dispose() // 진행 중 요청 취소
  nicknameCheck.invalidate()
  code.value = ''
})

async function focusError() {
  await nextTick()
  errorRef.value?.focus()
}
async function focusStep(value) {
  await nextTick()
  const target = { email: emailRef, code: codeRef }[value]?.value ?? headingRef.value
  target?.focus()
}
// 단계가 바뀌면 그 단계의 첫 입력(없으면 제목)으로 포커스를 옮긴다. 끝 단계는 안내(role=alert)가 읽힌다.
watch(step, (value) => {
  localError.value = ''
  if (value === 'done') return
  if (TERMINAL_STEPS.includes(value)) return focusError()
  focusStep(value)
})
// 코드를 새로 받으면 이전 입력을 비우고 코드 입력칸으로 간다.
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
    if (value && step.value !== 'profile') focusError()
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
  const ok = await flow.verifyCode(code.value.replace(/[\s-]/g, ''))
  if (ok) code.value = ''
}
function onContinue() {
  if (busy.value) return
  code.value = ''
  flow.continueToProfile()
}
function onChangeEmail() {
  code.value = ''
  flow.changeEmail()
}
function onUseReceivedCode() {
  if (busy.value) return
  localError.value = ''
  // 단추가 가리키는 이메일(state.receivedEmail)의 코드 입력으로 간다. 입력칸 값과 무관하다.
  if (flow.useReceivedCode()) email.value = state.value.email
}

// SCRUM-101 "← 뒤로": 코드 단계는 이메일 다시 입력(아래 단추와 같은 동작), 그 밖은 로그인.
function onBack() {
  if (step.value !== 'code') return backToLogin(router)
  if (!busy.value) onChangeEmail()
}

function checkNickname() {
  touched.nickname = true
  if (!errors.value.nickname) nicknameCheck.check(form.nickname)
}
async function focusFirstInvalid() {
  await nextTick()
  profileFormRef.value?.querySelector('[aria-invalid="true"]')?.focus()
}
async function onSubmit() {
  if (busy.value || signupBlocked.value) return // 중복 제출·가입 불가 상태 방지
  Object.assign(touched, { nickname: true, agreements: true })
  if (Object.values(errors.value).some(Boolean)) {
    if (!errors.value.nickname) nicknameCheck.check(form.nickname)
    return focusFirstInvalid()
  }
  const nickname = form.nickname
  // 이메일 가입과 같이 제출 전에 닉네임을 확인한다(A-2). 확인하지 못했거나 사용할 수 없으면 가입 요청을 보내지 않는다.
  await nicknameCheck.check(nickname)
  if (!nicknameCheck.isAvailableFor(nickname)) return focusFirstInvalid()
  const ok = await flow.submitProfile({ nickname, agreements: signupAgreements(form, documents) })
  if (ok) {
    setAuthFlash(SOCIAL_SIGNUP_DONE_FLASH) // 메모리에만 두고 로그인 화면이 한 번 읽는다. 자동 로그인은 하지 않는다.
    try {
      // replace: 뒤로 가기가 소비된 증명의 빈 가입 폼으로 돌아오지 않게 한다. 이동하지 못하면 done 단계의 안내와 링크가 남는다.
      await router.replace('/login')
    } catch {
      // 화면(done 단계)이 완료 안내와 로그인 링크를 보인다
    }
    return
  }
  const current = state.value.error
  if (step.value !== 'profile' || !current) return
  if (current.field) serverErrors[current.field] = current.message
  if (current.code === 'NICKNAME_DUPLICATED') nicknameCheck.markUnavailable(nickname)
  if (current.code === 'TERMS_VERSION_MISMATCH') {
    // 거절된 버전에 한 동의는 남기지 않는다
    documentsOutdated.value = true
    Object.assign(form, { terms: false, privacy: false })
    touched.agreements = false
  }
  await focusFirstInvalid()
  if (!current.field) focusError()
}
// 닉네임·약관 단계로 돌아오면(A-9가 이메일 확인을 요구했다가 확인을 마친 뒤) 입력한 값은 그대로다.
const profileFormError = computed(() => (step.value === 'profile' && error.value && !error.value.field ? error.value.message : documentsInvalid ? SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE : ''))
</script>

<template>
  <section class="page auth-page auth-screen" aria-labelledby="page-title" data-page="social-signup">
    <AuthTopBar @back="onBack">
      <h1 id="page-title" ref="headingRef" class="page-title post-topbar__title" tabindex="-1">{{ step === 'profile' ? '별명 설정' : '소셜 계정으로 가입' }}</h1>
    </AuthTopBar>
    <div class="auth-card">
      <p v-if="step === 'email' || step === 'code'" class="muted" data-testid="social-steps">
        <template v-if="step === 'email'">이메일 확인 · 이메일 입력</template>
        <template v-else>이메일 확인 · 인증 코드 입력</template>
      </p>
      <!-- 시안 A5의 안내 카드. 콜백은 제공자 이름을 주지 않으므로 "소셜 계정"이라고만 말한다. -->
      <div v-else-if="step === 'profile'" class="auth-welcome" data-testid="social-steps">
        <p class="auth-welcome__title">소셜 계정으로 처음 오셨네요!</p>
        <p>Agrimate에서 쓸 별명을 정하고 약관에 동의해 주세요.</p>
        <!-- 제공자 이름은 쓰지 않는다. 이메일 확인을 거쳐 주소를 아는 경우에만 "소셜 계정  주소" 줄을 보인다. -->
        <p v-if="state.sentEmail" class="auth-welcome__account" data-testid="social-account">
          <span>소셜 계정</span><strong>{{ state.sentEmail }}</strong>
        </p>
      </div>

      <p v-if="notice" class="notice notice--result" role="status" data-testid="social-notice">{{ notice }}</p>
      <p class="visually-hidden" role="status" data-testid="social-time-announcement">{{ timeAnnouncement }}</p>
      <p class="visually-hidden" role="status" data-testid="social-resend-announcement">{{ resendAnnouncement }}</p>

      <!-- 가입을 이어 갈 수 없는 끝 단계: 계정 존재 여부는 추측하게 하지 않고 정해진 문구만 보인다 -->
      <div v-if="terminal" class="form" :data-social-end="step" data-testid="social-end">
        <p id="social-error" ref="errorRef" class="form-error" role="alert" tabindex="-1">{{ error?.message }}</p>
        <RouterLink v-if="step === 'conflict'" class="button button--block" to="/login">이메일로 로그인</RouterLink>
        <template v-else-if="step === 'unavailable'">
          <RouterLink class="button button--block" to="/signup" data-testid="social-end-signup">이메일로 회원가입</RouterLink>
          <RouterLink class="button button--secondary button--block" to="/login" data-testid="social-end-login">로그인</RouterLink>
        </template>
        <RouterLink v-else class="button button--block" to="/login">로그인 화면에서 소셜 로그인 다시 시작</RouterLink>
      </div>

      <!-- A-9 성공 뒤 로그인 화면으로 옮기는 중이거나 옮기지 못했을 때: 빈 화면으로 두지 않는다 -->
      <div v-else-if="step === 'done'" class="form" data-testid="social-done">
        <p class="notice notice--result" role="status">{{ SOCIAL_SIGNUP_DONE_FLASH }}</p>
        <RouterLink class="button button--block" to="/login" data-testid="social-done-login">로그인 화면으로</RouterLink>
      </div>

      <template v-else>
        <!-- 이메일 확인: 이메일 입력 -->
        <form v-if="step === 'email'" class="form" novalidate :aria-busy="busy" @submit.prevent="onRequestCode">
          <p class="muted">소셜 계정에서 이메일을 확인할 수 없어 이메일 확인이 필요합니다. 사용할 이메일을 입력하면 인증 코드를 보내 드립니다.</p>
          <div class="field">
            <label for="social-email">이메일</label>
            <input
              id="social-email"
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
          <p v-if="errorMessage" id="social-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="social-error">{{ errorMessage }}</p>
          <button class="button button--block" type="submit" :disabled="busy">{{ busy ? '보내는 중…' : '인증 코드 보내기' }}</button>
          <button
            v-if="state.canEnterReceivedCode"
            class="button button--secondary button--block"
            type="button"
            :disabled="busy"
            data-testid="social-use-received"
            @click="onUseReceivedCode"
          >
            {{ state.receivedEmail }}(으)로 받은 코드가 있으면 입력하기
          </button>
          <!-- A-14 결과 불명: 이메일 단계로 돌아와도 넘어가는 길이 남는다 -->
          <button v-if="state.canContinue" class="button button--secondary button--block" type="button" :disabled="busy" data-testid="social-continue" @click="onContinue">
            닉네임·약관 입력으로 넘어가기
          </button>
        </form>

        <!-- 이메일 확인: 코드 입력 -->
        <template v-else-if="step === 'code'">
          <!-- 코드가 간 이메일은 사실대로만 보인다: 발송이 확인된 이메일과 보냈을 수 있는(결과를 못 받은) 이메일을 구분한다 -->
          <p v-if="state.sentEmail && !state.maybeEmails.length" class="muted" data-testid="social-sent-to">입력한 이메일: <strong>{{ state.sentEmail }}</strong></p>
          <div v-else-if="state.sentEmail || state.maybeEmails.length" class="muted" data-testid="social-sent-to">
            <p v-if="state.sentEmail">발송이 확인된 이메일: <strong>{{ state.sentEmail }}</strong></p>
            <p v-for="maybe in state.maybeEmails" :key="maybe">보냈을 수 있는 이메일(발송 결과를 확인하지 못함): <strong>{{ maybe }}</strong></p>
            <p>어느 이메일로 간 코드인지 확실하지 않을 수 있습니다. 메일함에서 받은 코드를 입력해 주세요.</p>
          </div>
          <!-- 남은 시간을 알면 그 값만 보인다(증명의 남은 수명으로 5분보다 짧을 수 있다). 모르면 "최대"만 말한다. -->
          <p class="muted" data-testid="social-lifetime">
            <!-- 스크린 리더에는 초 단위 시간 대신 시간 제한이 있다는 정적 문장만 읽힌다(재설정 화면과 같은 방식) -->
            <template v-if="codeKnown">
              코드에는 사용 시간 제한이 있습니다.
              <strong class="auth-remaining" aria-hidden="true" data-testid="social-remaining">코드 남은 시간 {{ clockText }}</strong>
            </template>
            <template v-else>코드는 보낸 때부터 최대 5분 동안 쓸 수 있고, 남은 시간은 알 수 없습니다.</template>
          </p>
          <p v-if="timeUp" class="form-error" role="status" data-testid="social-time-up">코드 시간이 지났습니다. 아래 "인증 코드 다시 보내기"를 눌러 주세요.</p>
          <form class="form" novalidate :aria-busy="busy" @submit.prevent="onVerify">
            <div class="field">
              <label for="social-code">인증 코드 (숫자 {{ CODE_LENGTH }}자리)</label>
              <input
                id="social-code"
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
            </div>
            <p v-if="errorMessage" id="social-error" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="social-error">{{ errorMessage }}</p>
            <button class="button button--block" type="submit" :disabled="busy || !state.codeUsable || timeUp" data-testid="social-verify">{{ busy ? '확인 중…' : '코드 확인' }}</button>
            <!-- A-14 결과 불명: 이메일 확인이 이미 끝났을 수 있다. 자동으로 넘기지 않고 사용자가 고른다. -->
            <button v-if="state.canContinue" class="button button--secondary button--block" type="button" :disabled="busy" data-testid="social-continue" @click="onContinue">
              닉네임·약관 입력으로 넘어가기
            </button>
          </form>

          <div class="form" data-testid="social-resend">
            <button
              class="button button--secondary button--block"
              type="button"
              :disabled="!canResend"
              aria-describedby="social-resend-hint"
              data-testid="social-resend-button"
              @click="onResend"
            >
              인증 코드 다시 보내기
            </button>
            <p id="social-resend-hint" class="field-hint">
              다시 보내면 이전 코드는 쓸 수 없습니다. {{ RESEND_INTERVAL_SECONDS }}초가 지나야 다시 보낼 수 있습니다.
            </p>
            <p v-if="resendSeconds > 0" class="field-hint" aria-hidden="true" data-testid="social-resend-wait">{{ waitText(resendSeconds) }}에 다시 보낼 수 있습니다.</p>
            <button class="auth-textbutton" type="button" :disabled="busy" data-testid="social-change-email" @click="onChangeEmail">이메일 다시 입력</button>
          </div>
        </template>

        <!-- 닉네임·약관 동의 -->
        <form v-else-if="step === 'profile'" ref="profileFormRef" class="form" novalidate :aria-busy="busy" @submit.prevent="onSubmit">
          <fieldset class="form-fields" :disabled="busy">
            <div class="field">
              <label for="social-nickname">별명 (닉네임)</label>
              <input
                id="social-nickname"
                v-model="form.nickname"
                class="input"
                type="text"
                name="nickname"
                autocomplete="nickname"
                placeholder="한글·영문·숫자 2~12자"
                maxlength="12"
                required
                :aria-invalid="nicknameMessage?.tone === 'error' ? 'true' : undefined"
                :aria-describedby="`social-nickname-hint${nicknameMessage ? ' social-nickname-msg' : ''}`"
                @blur="checkNickname"
              />
              <p id="social-nickname-hint" class="field-hint visually-hidden">한글·영문·숫자 2~12자</p>
              <p
                id="social-nickname-msg"
                class="field-message field-message--slot"
                :class="nicknameMessage ? `field-message--${nicknameMessage.tone}` : null"
                aria-live="polite"
              >
                {{ nicknameMessage?.text }}
              </p>
            </div>

            <fieldset class="agreements" :class="{ 'is-invalid': agreementsMessage }" :disabled="signupBlocked">
              <legend>약관 동의</legend>
              <p v-if="documents.status === 'ready'" class="field-hint">문서를 확인한 뒤 동의해 주세요. 문서 버전: {{ documents.version }}</p>
              <p v-else-if="documents.status === 'off'" class="field-hint">가입 문서는 아직 이 화면에 연결되지 않았습니다.</p>
              <div class="agreement-row">
                <label class="check">
                  <input
                    v-model="form.terms"
                    type="checkbox"
                    name="terms"
                    :aria-invalid="agreementsMessage && !form.terms ? 'true' : undefined"
                    :aria-describedby="agreementsMessage ? 'social-agreements-msg' : undefined"
                    @change="touched.agreements = true"
                  />
                  서비스 이용약관 (필수)
                </label>
                <a v-if="documents.status === 'ready'" class="agreement-link" :href="documents.termsUrl" target="_blank" rel="noopener noreferrer"
                  ><span class="visually-hidden">서비스 이용약관 </span>내용 보기<span class="visually-hidden"> (새 창)</span></a
                >
              </div>
              <div class="agreement-row">
                <label class="check">
                  <input
                    v-model="form.privacy"
                    type="checkbox"
                    name="privacy"
                    :aria-invalid="agreementsMessage && !form.privacy ? 'true' : undefined"
                    :aria-describedby="agreementsMessage ? 'social-agreements-msg' : undefined"
                    @change="touched.agreements = true"
                  />
                  개인정보 수집·이용 (필수)
                </label>
                <a v-if="documents.status === 'ready'" class="agreement-link" :href="documents.privacyUrl" target="_blank" rel="noopener noreferrer"
                  ><span class="visually-hidden">개인정보 처리방침 </span>내용 보기<span class="visually-hidden"> (새 창)</span></a
                >
              </div>
              <p v-if="agreementsMessage" id="social-agreements-msg" class="field-message field-message--error">{{ agreementsMessage }}</p>
            </fieldset>
          </fieldset>

          <p v-if="profileFormError" ref="errorRef" class="form-error" role="alert" tabindex="-1" data-testid="social-profile-error">{{ profileFormError }}</p>
          <button v-if="documentsOutdated" class="button button--secondary" type="button" @click="reloadPage">새로고침</button>
          <button class="button button--block" type="submit" :disabled="busy || signupBlocked">{{ busy ? '가입 중…' : '가입하기' }}</button>
        </form>
      </template>
    </div>

    <p class="form-footer auth-switch"><RouterLink to="/login">로그인으로 돌아가기</RouterLink></p>

    <ConfirmDialog
      v-if="leaveAsking"
      title="가입을 그만둘까요?"
      message="이 화면을 나가면 입력한 내용이 사라집니다."
      cancel-label="계속 입력"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
