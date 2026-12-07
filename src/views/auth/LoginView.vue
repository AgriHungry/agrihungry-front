<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { takeAuthFlash } from '@/auth/appSession'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import { leaveLogin } from '@/router/authBack'
import { useAuthStore } from '@/stores/auth'
import { goAfterEmailLogin } from '@/auth/loginFlow'
import { saveLoginRedirect } from '@/auth/loginRedirect'
import { REDIRECT_QUERY, redirectFromQuery } from '@/auth/routeGuard'
import { loginErrorMessage, validateEmail } from '@/auth/signup'
import { browserSessionStorage, clearOAuthStarted, clearOAuthStartedOnRestore, startSocialLogin } from '@/auth/socialLogin'
import { env } from '@/config/env'

/** A1 로그인 (A-4)·소셜 로그인 시작 (A-7, 설정한 제공자만)·비밀번호 찾기 링크(VITE_PASSWORD_RESET=true일 때만). */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

// SCRUM-90: 가드가 보낸 경우 원래 가려던 곳(검증된 앱 내부 경로). 없으면 기존 목적지(홈).
const redirectTarget = computed(() => redirectFromQuery(route.query))
const signupLocation = computed(() => (redirectTarget.value ? { path: '/signup', query: { [REDIRECT_QUERY]: redirectTarget.value } } : '/signup'))

const flash = ref(takeAuthFlash())
const email = ref('')
const password = ref('')
const showPassword = ref(false) // "글자 보기". 제출할 때는 다시 가린다.
const submitting = ref(false)
const formError = ref('')
const emailError = ref('')
const passwordError = ref('')
const errorRef = ref(null)

// 첫 로딩·재발급·로그인 중에 페이지를 떠나면 진행 중인 A-5가 끊겨 요청 중 표식이 남는다.
const socialDisabled = computed(() => submitting.value || auth.status === 'initializing' || auth.busy !== null)

let stopWatchingRestore = null
onMounted(() => {
  stopWatchingRestore = clearOAuthStartedOnRestore(window, browserSessionStorage())
})
onBeforeUnmount(() => stopWatchingRestore?.())

function onSocialLogin(provider) {
  if (socialDisabled.value) return
  // 제공자를 다녀오면 이 화면의 주소가 사라지므로 원래 가려던 곳을 잠깐 저장한다(없으면 이전 값을 지운다).
  saveLoginRedirect(browserSessionStorage(), redirectTarget.value)
  startSocialLogin(provider, {
    apiBaseUrl: env.apiBaseUrl,
    storage: browserSessionStorage(),
    navigate: (url) => window.location.assign(url), // fetch가 아니라 전체 페이지 이동
  })
}

async function onSubmit() {
  if (submitting.value) return
  showPassword.value = false
  formError.value = ''
  emailError.value = validateEmail(email.value) ?? ''
  passwordError.value = password.value ? '' : '비밀번호를 입력해 주세요.'
  if (emailError.value || passwordError.value) {
    await nextTick()
    errorRef.value?.focus()
    return
  }
  submitting.value = true
  try {
    await auth.login({ email: email.value.trim(), password: password.value })
    clearOAuthStarted(browserSessionStorage()) // 끝내지 않은 소셜 로그인 시도는 이 로그인으로 대체됐다
    password.value = ''
    // 원래 가려던 곳이 있으면 로그인 화면 자리를 그곳으로 바꾼다(뒤로 가기가 로그인 폼으로 돌아오지 않음). 없으면 기존대로 홈.
    // 소셜 로그인용으로 저장해 둔 복귀 주소는 이 로그인으로 대체됐으므로 함께 지운다.
    await goAfterEmailLogin(router, route.query, browserSessionStorage()) // 이동이 끝날 때까지 제출 잠금 유지
    submitting.value = false // 이동이 막힌 경우를 위해 해제 (이동했다면 화면은 이미 바뀜)
  } catch (error) {
    formError.value = loginErrorMessage(error)
    submitting.value = false
    await nextTick()
    errorRef.value?.focus()
  }
}
</script>

<template>
  <section class="page auth-page auth-screen" aria-labelledby="page-title">
    <AuthTopBar @back="leaveLogin(router)">
      <h1 id="page-title" class="page-title post-topbar__title">로그인</h1>
    </AuthTopBar>

    <!-- 시안 A1의 브랜드 영역 (767px 이하) -->
    <div class="auth-brand only-narrow">
      <span class="brand-mark" aria-hidden="true"></span>
      <p class="auth-brand__name">agrimate</p>
      <p class="auth-brand__intro">들녘 · 우리 지역 농산물 소매가격과 게시판</p>
    </div>

    <p v-if="flash" class="notice auth-flash" role="status">{{ flash }}</p>
    <p v-if="redirectTarget && auth.status !== 'authenticated'" class="notice" role="status" data-testid="login-required-notice">
      로그인 후 이용할 수 있습니다. 로그인하면 보시던 화면으로 돌아갑니다.
    </p>

    <template v-if="auth.status === 'authenticated'">
      <p>이미 로그인되어 있습니다.</p>
      <p v-if="redirectTarget"><RouterLink :to="redirectTarget">원래 보시던 화면으로 이동</RouterLink></p>
      <p v-else><RouterLink to="/">홈으로 이동</RouterLink></p>
    </template>

    <form v-else class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <p v-if="formError || emailError || passwordError" id="login-error" ref="errorRef" class="form-error" role="alert" tabindex="-1">
        {{ emailError || passwordError || formError }}
      </p>

      <div class="field">
        <label for="login-email">이메일 주소</label>
        <input
          id="login-email"
          v-model="email"
          class="input"
          type="email"
          name="email"
          autocomplete="username"
          inputmode="email"
          required
          :aria-invalid="emailError ? 'true' : undefined"
          :aria-describedby="emailError ? 'login-error' : undefined"
          @input="emailError = ''"
        />
      </div>

      <div class="field">
        <label for="login-password">비밀번호</label>
        <div class="input-row">
          <input
            id="login-password"
            v-model="password"
            class="input"
            :type="showPassword ? 'text' : 'password'"
            name="password"
            autocomplete="current-password"
            autocapitalize="off"
            spellcheck="false"
            required
            :aria-invalid="passwordError ? 'true' : undefined"
            :aria-describedby="passwordError ? 'login-error' : undefined"
            @input="passwordError = ''"
          />
          <button
            type="button"
            class="password-toggle"
            aria-label="비밀번호 글자 보기"
            aria-controls="login-password"
            :aria-pressed="showPassword"
            @click="showPassword = !showPassword"
          >
            글자 보기
          </button>
        </div>
      </div>

      <!-- 767px 이하의 비밀번호 찾기 자리(시안 A1). 768px 이상은 아래 이동 줄이 같은 곳으로 간다. -->
      <p v-if="env.passwordReset" class="auth-aside only-narrow">
        <RouterLink class="auth-aside-link" :to="{ name: 'password-reset' }">비밀번호 찾기</RouterLink>
      </p>

      <button class="button button--block" type="submit" :disabled="submitting">
        {{ submitting ? '로그인 중…' : '로그인 하기' }}
      </button>
    </form>

    <div v-if="auth.status !== 'authenticated' && env.oauthProviders.length" class="social-login" role="group" aria-label="소셜 로그인">
      <p class="social-login__title" aria-hidden="true">간편 로그인</p>
      <button
        v-for="provider in env.oauthProviders"
        :key="provider.id"
        type="button"
        class="button button--secondary button--block"
        :data-provider="provider.id"
        :disabled="socialDisabled"
        @click="onSocialLogin(provider.id)"
      >
        <span aria-hidden="true">{{ provider.id === 'google' ? 'G' : 'N' }} ·&nbsp;</span>{{ provider.label }}
      </button>
    </div>

    <!-- 가입 줄과 같은 "글 + 링크" 줄(.form-footer a). 두 줄은 구분선을 한 번만 긋는다(base.css .form-footer + .form-footer). -->
    <p v-if="auth.status !== 'authenticated' && env.passwordReset" class="form-footer only-wide">
      로그인이 안 되나요?
      <RouterLink :to="{ name: 'password-reset' }" data-testid="password-reset-link">비밀번호를 잊으셨나요?</RouterLink>
    </p>

    <p class="form-footer auth-join">처음 오셨나요? <RouterLink :to="signupLocation">회원가입 하기</RouterLink></p>
  </section>
</template>
