<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isApiError } from '@/api/ApiError'
import { checkEmailAvailability, checkNicknameAvailability, setAuthFlash, signup } from '@/auth/appSession'
import {
  PASSWORD_MIN_LENGTH,
  SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE,
  createAvailabilityCheck,
  signupAgreements,
  signupErrorsFrom,
  validateAgreements,
  validateEmail,
  validateNickname,
  validatePassword,
} from '@/auth/signup'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { backToLogin } from '@/router/authBack'
import { REDIRECT_QUERY, redirectFromQuery } from '@/auth/routeGuard'
import { env } from '@/config/env'
import { registerUnsavedInput } from '@/router/unsavedInput'

/**
 * A2 회원가입 (A-1 이메일 확인, A-2 닉네임 확인, A-3 가입 → A1 로그인 이동).
 * 비밀번호 조합 규칙은 팀 확인 전이므로 현재 안만 표시한다.
 * 문서 링크와 버전은 빌드 설정이 모두 갖춰졌을 때만 연결한다 (SCRUM-21, docs/signup-document-consent.md).
 */
const route = useRoute()
const router = useRouter()
// SCRUM-90: 로그인 화면에서 넘어온 원래 주소(검증된 값)를 로그인으로 돌아갈 때 이어 준다.
const loginLocation = computed(() => {
  const target = redirectFromQuery(route.query)
  return target ? { path: '/login', query: { [REDIRECT_QUERY]: target } } : '/login'
})
const documents = env.signupDocuments
const documentsInvalid = documents.status === 'invalid'

const form = reactive({ email: '', nickname: '', password: '', terms: false, privacy: false })
// SCRUM-90: 입력 중인 내용이 있는 동안은, 첫 로딩의 복원이 로그인으로 끝나도 라우터가 이 화면에서 옮기지 않는다(가입 내용을 말없이 버리지 않음).
const hasInput = () => Boolean(form.email.trim() || form.nickname.trim() || form.password || form.terms || form.privacy)
const unregisterUnsavedInput = registerUnsavedInput(hasInput)
onBeforeUnmount(unregisterUnsavedInput)
// SCRUM-101: 입력이 있는 채로 이 화면을 떠나면 확인한다(문서 "내용 보기"는 새 창이라 묻지 않는다). 가입이 끝난 뒤의 이동은 묻지 않는다.
let completed = false
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(() => !completed && hasInput())
const touched = reactive({ email: false, nickname: false, password: false, agreements: false })
const serverErrors = reactive({ email: '', nickname: '', password: '', agreements: '' })
const formError = ref(documentsInvalid ? SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE : '')
const submitting = ref(false)
const showPassword = ref(false) // "글자 보기". 제출할 때는 다시 가린다.
// 서버가 이 화면의 문서 버전을 거절한 상태. 새로고침해 문서를 다시 확인하기 전에는 제출하지 않는다.
const documentsOutdated = ref(false)
const signupBlocked = computed(() => documentsInvalid || documentsOutdated.value)
const reloadPage = () => window.location.reload()
const errorSummaryRef = ref(null)

const emailState = shallowRef({ status: 'idle' })
const nicknameState = shallowRef({ status: 'idle' })
const emailCheck = createAvailabilityCheck(
  (value, signal) => checkEmailAvailability(value, signal),
  (s) => (emailState.value = s),
)
const nicknameCheck = createAvailabilityCheck(
  (value, signal) => checkNicknameAvailability(value, signal),
  (s) => (nicknameState.value = s),
)

const normalizedEmail = computed(() => form.email.trim())

// 입력이 바뀌면 이전 확인 결과와 서버 오류를 무효화한다 (늦게 온 이전 응답도 버려진다).
watch(normalizedEmail, () => {
  emailCheck.invalidate()
  serverErrors.email = ''
})
watch(
  () => form.nickname,
  () => {
    nicknameCheck.invalidate()
    serverErrors.nickname = ''
  },
)
watch(
  () => form.password,
  () => (serverErrors.password = ''),
)
watch(
  () => [form.terms, form.privacy],
  () => (serverErrors.agreements = ''),
)

const errors = computed(() => ({
  email: validateEmail(form.email),
  nickname: validateNickname(form.nickname),
  password: validatePassword(form.password),
  agreements: validateAgreements(form),
}))

function availabilityMessage(state, label) {
  switch (state.status) {
    case 'checking':
      return { tone: 'muted', text: '확인 중…' }
    case 'available':
      return { tone: 'ok', text: `사용할 수 있는 ${label}입니다.` }
    case 'unavailable':
      return { tone: 'error', text: state.reason === 'DUPLICATED' ? `이미 사용 중인 ${label}입니다.` : `사용할 수 없는 ${label}입니다.` }
    case 'error':
      return {
        tone: 'error',
        text:
          isApiError(state.error) && state.error.status === 429
            ? "요청이 너무 많습니다. 잠시 뒤 '가입하기'를 누르면 다시 확인합니다."
            : `${label}을 확인하지 못했습니다. '가입하기'를 누르면 다시 확인합니다.`,
      }
    default:
      return null
  }
}

const emailMessage = computed(() => {
  if (serverErrors.email) return { tone: 'error', text: serverErrors.email }
  if (touched.email && errors.value.email) return { tone: 'error', text: errors.value.email }
  return availabilityMessage(emailState.value, '이메일')
})
const nicknameMessage = computed(() => {
  if (serverErrors.nickname) return { tone: 'error', text: serverErrors.nickname }
  if (touched.nickname && errors.value.nickname) return { tone: 'error', text: errors.value.nickname }
  return availabilityMessage(nicknameState.value, '닉네임')
})
const passwordMessage = computed(() => {
  if (serverErrors.password) return { tone: 'error', text: serverErrors.password }
  if (touched.password && errors.value.password) return { tone: 'error', text: errors.value.password }
  return null
})
const agreementsMessage = computed(() => {
  if (serverErrors.agreements) return serverErrors.agreements
  return touched.agreements ? errors.value.agreements : null
})

function checkEmail() {
  touched.email = true
  if (!errors.value.email) emailCheck.check(normalizedEmail.value)
}
function checkNickname() {
  touched.nickname = true
  if (!errors.value.nickname) nicknameCheck.check(form.nickname)
}

async function focusFirstError() {
  await nextTick()
  const target = document.querySelector('.auth-page [aria-invalid="true"]') ?? errorSummaryRef.value
  target?.focus()
}

async function onSubmit() {
  if (submitting.value || signupBlocked.value) return // 중복 제출·가입 불가 상태 방지
  formError.value = ''
  showPassword.value = false
  Object.assign(touched, { email: true, nickname: true, password: true, agreements: true })
  if (Object.values(errors.value).some(Boolean)) {
    // 다른 항목에 오류가 있어 가입 요청은 보내지 않는다. 다만 확인 실패 안내가 약속한 재확인은 여기서도 한다.
    // 형식이 맞는 값만 확인하고(이미 확인된 값은 캐시, 진행 중이면 공유), 결과가 나온 뒤 첫 오류 항목으로 간다.
    const recheck = []
    if (!errors.value.email) recheck.push(emailCheck.check(normalizedEmail.value))
    if (!errors.value.nickname) recheck.push(nicknameCheck.check(form.nickname))
    if (recheck.length) {
      submitting.value = true // 기다리는 동안 중복 제출을 막는다
      try {
        await Promise.all(recheck)
      } finally {
        submitting.value = false // 입력칸 잠금을 풀어야 포커스를 옮길 수 있다
      }
    }
    return focusFirstError()
  }

  submitting.value = true
  const payload = {
    email: normalizedEmail.value,
    nickname: form.nickname,
    password: form.password,
    agreements: signupAgreements(form, documents),
  }
  try {
    // 확인하지 않았거나 입력이 바뀐 값은 제출 전에 다시 확인한다.
    await Promise.all([emailCheck.check(payload.email), nicknameCheck.check(payload.nickname)])
    if (!emailCheck.isAvailableFor(payload.email) || !nicknameCheck.isAvailableFor(payload.nickname)) {
      formError.value = '이메일과 닉네임 확인 결과를 확인해 주세요.'
      return focusFirstError()
    }
    await signup(payload)
    form.password = ''
    completed = true
    setAuthFlash('가입이 완료되었습니다. 로그인해 주세요.')
    await router.push(loginLocation.value) // 이동이 끝날 때까지 제출 잠금 유지
  } catch (error) {
    for (const item of signupErrorsFrom(error)) {
      if (item.field === 'email' && item.code === 'EMAIL_DUPLICATED') emailCheck.markUnavailable(payload.email)
      if (item.field === 'nickname' && item.code === 'NICKNAME_DUPLICATED') {
        nicknameCheck.markUnavailable(payload.nickname)
      }
      if (item.field) serverErrors[item.field] = item.message
      else formError.value = item.message
      if (item.code === 'TERMS_VERSION_MISMATCH') {
        // 거절된 버전에 한 동의는 남기지 않는다
        documentsOutdated.value = true
        Object.assign(form, { terms: false, privacy: false })
        touched.agreements = false
      }
    }
    focusFirstError()
  } finally {
    submitting.value = false
  }
}

const describedBy = (id, message) => (message ? id : undefined)
</script>

<template>
  <section class="page auth-page auth-screen" aria-labelledby="page-title">
    <AuthTopBar @back="backToLogin(router, loginLocation)">
      <h1 id="page-title" class="page-title post-topbar__title">회원가입</h1>
    </AuthTopBar>

    <div class="auth-card">
      <form class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
        <fieldset class="form-fields" :disabled="submitting">
          <div class="field">
            <label for="signup-email">이메일 주소</label>
            <input
              id="signup-email"
              v-model="form.email"
              class="input"
              type="email"
              name="email"
              autocomplete="email"
              inputmode="email"
              required
              :aria-invalid="emailMessage?.tone === 'error' ? 'true' : undefined"
              :aria-describedby="describedBy('signup-email-msg', emailMessage)"
              @blur="checkEmail"
            />
            <!-- 메시지 줄을 항상 남겨 blur 확인 중 레이아웃이 밀려 제출 클릭을 놓치지 않게 한다 -->
            <p
              id="signup-email-msg"
              class="field-message field-message--slot"
              :class="emailMessage ? `field-message--${emailMessage.tone}` : null"
              aria-live="polite"
            >
              {{ emailMessage?.text }}
            </p>
          </div>

          <div class="field">
            <label for="signup-nickname">별명 (닉네임)</label>
            <input
              id="signup-nickname"
              v-model="form.nickname"
              class="input"
              type="text"
              name="nickname"
              autocomplete="nickname"
              placeholder="한글·영문·숫자 2~12자"
              maxlength="12"
              required
              :aria-invalid="nicknameMessage?.tone === 'error' ? 'true' : undefined"
              :aria-describedby="`signup-nickname-hint${nicknameMessage ? ' signup-nickname-msg' : ''}`"
              @blur="checkNickname"
            />
            <p id="signup-nickname-hint" class="field-hint visually-hidden">한글·영문·숫자 2~12자</p>
            <p
              id="signup-nickname-msg"
              class="field-message field-message--slot"
              :class="nicknameMessage ? `field-message--${nicknameMessage.tone}` : null"
              aria-live="polite"
            >
              {{ nicknameMessage?.text }}
            </p>
          </div>

          <div class="field">
            <label for="signup-password">비밀번호</label>
            <div class="input-row">
              <input
                id="signup-password"
                v-model="form.password"
                class="input"
                :type="showPassword ? 'text' : 'password'"
                name="password"
                autocomplete="new-password"
                autocapitalize="off"
                spellcheck="false"
                :placeholder="`${PASSWORD_MIN_LENGTH}자 이상`"
                required
                :aria-invalid="passwordMessage ? 'true' : undefined"
                :aria-describedby="`signup-password-hint${passwordMessage ? ' signup-password-msg' : ''}`"
                @blur="touched.password = true"
              />
              <button
                type="button"
                class="password-toggle"
                aria-label="비밀번호 글자 보기"
                aria-controls="signup-password"
                :aria-pressed="showPassword"
                @click="showPassword = !showPassword"
              >
                {{ showPassword ? '글자 숨기기' : '글자 보기' }}
              </button>
            </div>
            <p id="signup-password-hint" class="field-hint visually-hidden">
              {{ PASSWORD_MIN_LENGTH }}자 이상.
            </p>
            <p id="signup-password-msg" class="field-message field-message--slot field-message--error">
              {{ passwordMessage?.text }}
            </p>
          </div>

          <fieldset class="agreements" :class="{ 'is-invalid': agreementsMessage }" :disabled="signupBlocked">
            <legend>약관 동의</legend>
            <p v-if="documents.status === 'ready'" class="field-hint">
              문서를 확인한 뒤 동의해 주세요. 문서 버전: {{ documents.version }}
            </p>
            <p v-else-if="documents.status === 'off'" class="field-hint">가입 문서는 아직 이 화면에 연결되지 않았습니다.</p>
            <div class="agreement-row">
              <label class="check">
                <input
                  v-model="form.terms"
                  type="checkbox"
                  name="terms"
                  :aria-invalid="agreementsMessage && !form.terms ? 'true' : undefined"
                  :aria-describedby="agreementsMessage ? 'signup-agreements-msg' : undefined"
                  @change="touched.agreements = true"
                />
                서비스 이용약관 (필수)
              </label>
              <a
                v-if="documents.status === 'ready'"
                class="agreement-link"
                :href="documents.termsUrl"
                target="_blank"
                rel="noopener noreferrer"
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
                  :aria-describedby="agreementsMessage ? 'signup-agreements-msg' : undefined"
                  @change="touched.agreements = true"
                />
                개인정보 수집·이용 (필수)
              </label>
              <a
                v-if="documents.status === 'ready'"
                class="agreement-link"
                :href="documents.privacyUrl"
                target="_blank"
                rel="noopener noreferrer"
                ><span class="visually-hidden">개인정보 처리방침 </span>내용 보기<span class="visually-hidden"> (새 창)</span></a
              >
            </div>
            <p v-if="agreementsMessage" id="signup-agreements-msg" class="field-message field-message--error">
              {{ agreementsMessage }}
            </p>
          </fieldset>
        </fieldset>

        <!-- 입력칸 아래(버튼 위)에 둔다: 나타날 때 입력칸 위치가 바뀌지 않는다. -->
        <p v-if="formError" ref="errorSummaryRef" class="form-error" role="alert" tabindex="-1">{{ formError }}</p>
        <button v-if="documentsOutdated" class="button button--secondary" type="button" @click="reloadPage">새로고침</button>

        <button class="button button--block" type="submit" :disabled="submitting || signupBlocked">
          {{ submitting ? '가입 중…' : '가입하기' }}
        </button>
      </form>
    </div>

    <p class="form-footer auth-switch">
      <span>이미 계정이 있나요?</span>
      <RouterLink :to="loginLocation">로그인 화면으로</RouterLink>
    </p>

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
