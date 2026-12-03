<script setup>
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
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
import { env } from '@/config/env'
import { SIGNUP_DOCUMENT_BUNDLE, isDraftBundle } from '@/legal/signupDocumentBundle'

/**
 * A2 회원가입 (A-1 이메일 확인, A-2 닉네임 확인, A-3 가입 → A1 로그인 이동).
 * 비밀번호 조합 규칙은 팀 확인 전이므로 현재 안만 표시한다.
 * 문서 버전 연결(링크·documentVersion)은 빌드 설정이 모두 갖춰졌을 때만 한다. 설정이 없으면 저장소의 문서를 연결하되
 * 버전은 보내지 않는다 (SCRUM-21, docs/signup-document-consent.md).
 */
const router = useRouter()
const documents = env.signupDocuments
const documentsInvalid = documents.status === 'invalid'
const bundledDraft = isDraftBundle(SIGNUP_DOCUMENT_BUNDLE)
// 'off'는 저장소 문서를, 'ready'는 설정한 공개 주소를 연결한다. 'invalid'는 링크를 보여 주지 않는다.
const documentLinks =
  documents.status === 'ready'
    ? { terms: documents.termsUrl, privacy: documents.privacyUrl, suffix: '' }
    : documents.status === 'off'
      ? {
          terms: router.resolve(SIGNUP_DOCUMENT_BUNDLE.paths.terms).href,
          privacy: router.resolve(SIGNUP_DOCUMENT_BUNDLE.paths.privacy).href,
          suffix: bundledDraft ? ' 초안' : '',
        }
      : null

const form = reactive({ email: '', nickname: '', password: '', terms: false, privacy: false })
const touched = reactive({ email: false, nickname: false, password: false, agreements: false })
const serverErrors = reactive({ email: '', nickname: '', password: '', agreements: '' })
const formError = ref(documentsInvalid ? SIGNUP_DOCUMENTS_UNAVAILABLE_MESSAGE : '')
const submitting = ref(false)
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
            ? '요청이 너무 많습니다. 잠시 후 다시 확인해 주세요.'
            : `${label}을(를) 확인하지 못했습니다. 다시 확인해 주세요.`,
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
  Object.assign(touched, { email: true, nickname: true, password: true, agreements: true })
  if (Object.values(errors.value).some(Boolean)) return focusFirstError()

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
    setAuthFlash('가입이 완료되었습니다. 로그인해 주세요.')
    await router.push('/login') // 이동이 끝날 때까지 제출 잠금 유지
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
  <section class="page auth-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">회원가입</h1>

    <form class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <p v-if="formError" ref="errorSummaryRef" class="form-error" role="alert" tabindex="-1">{{ formError }}</p>
      <button v-if="documentsOutdated" class="button button--secondary" type="button" @click="reloadPage">새로고침</button>

      <fieldset class="form-fields" :disabled="submitting">
        <div class="field">
          <label for="signup-email">이메일</label>
          <div class="field-row">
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
            <button class="button button--secondary" type="button" @click="checkEmail">중복 확인</button>
          </div>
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
          <label for="signup-nickname">닉네임</label>
          <div class="field-row">
            <input
              id="signup-nickname"
              v-model="form.nickname"
              class="input"
              type="text"
              name="nickname"
              autocomplete="nickname"
              maxlength="12"
              required
              :aria-invalid="nicknameMessage?.tone === 'error' ? 'true' : undefined"
              :aria-describedby="`signup-nickname-hint${nicknameMessage ? ' signup-nickname-msg' : ''}`"
              @blur="checkNickname"
            />
            <button class="button button--secondary" type="button" @click="checkNickname">중복 확인</button>
          </div>
          <p id="signup-nickname-hint" class="field-hint">한글·영문·숫자 2~12자</p>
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
          <input
            id="signup-password"
            v-model="form.password"
            class="input"
            type="password"
            name="password"
            autocomplete="new-password"
            required
            :aria-invalid="passwordMessage ? 'true' : undefined"
            :aria-describedby="`signup-password-hint${passwordMessage ? ' signup-password-msg' : ''}`"
            @blur="touched.password = true"
          />
          <p id="signup-password-hint" class="field-hint">
            {{ PASSWORD_MIN_LENGTH }}자 이상. 영문·한글·기호 조합 기준은 팀 확인 중입니다.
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
          <p v-else-if="documents.status === 'off'" class="field-hint">
            {{ bundledDraft ? '아래 문서는 시행 전 초안입니다.' : '아래 문서를 확인한 뒤 동의해 주세요.' }}
            가입 기록에 문서 버전은 남지 않습니다.
          </p>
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
            v-if="documentLinks"
            class="agreement-link"
            :href="documentLinks.terms"
            target="_blank"
            rel="noopener noreferrer"
            >서비스 이용약관{{ documentLinks.suffix }} 보기 (새 창)</a
          >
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
            v-if="documentLinks"
            class="agreement-link"
            :href="documentLinks.privacy"
            target="_blank"
            rel="noopener noreferrer"
            >개인정보 처리방침{{ documentLinks.suffix }} 보기 (새 창)</a
          >
          <p v-if="agreementsMessage" id="signup-agreements-msg" class="field-message field-message--error">
            {{ agreementsMessage }}
          </p>
        </fieldset>
      </fieldset>

      <button class="button button--block" type="submit" :disabled="submitting || signupBlocked">
        {{ submitting ? '가입 중…' : '가입하기' }}
      </button>
    </form>

    <p class="form-footer">이미 계정이 있나요? <RouterLink to="/login">로그인으로 이동</RouterLink></p>
  </section>
</template>
