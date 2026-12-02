<script setup>
import { nextTick, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { authSession, takeAuthFlash, useAuthState } from '@/auth/appSession'
import { loginErrorMessage, validateEmail } from '@/auth/signup'

/** A1 로그인 (A-4). 소셜 로그인·비밀번호 재설정 화면은 W14 범위라 연결하지 않는다. */
const router = useRouter()
const auth = useAuthState()

const flash = ref(takeAuthFlash())
const email = ref('')
const password = ref('')
const submitting = ref(false)
const formError = ref('')
const emailError = ref('')
const passwordError = ref('')
const errorRef = ref(null)

async function onSubmit() {
  if (submitting.value) return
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
    await authSession.login({ email: email.value.trim(), password: password.value })
    password.value = ''
    await router.push('/') // 이동이 끝날 때까지 제출 잠금 유지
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
  <section class="page auth-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">로그인</h1>

    <p v-if="flash" class="notice" role="status">{{ flash }}</p>

    <template v-if="auth.status === 'authenticated'">
      <p>이미 로그인되어 있습니다.</p>
      <p><RouterLink to="/">홈으로 이동</RouterLink></p>
    </template>

    <form v-else class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <p v-if="formError || emailError || passwordError" id="login-error" ref="errorRef" class="form-error" role="alert" tabindex="-1">
        {{ emailError || passwordError || formError }}
      </p>

      <div class="field">
        <label for="login-email">이메일</label>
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
        <input
          id="login-password"
          v-model="password"
          class="input"
          type="password"
          name="password"
          autocomplete="current-password"
          required
          :aria-invalid="passwordError ? 'true' : undefined"
          :aria-describedby="passwordError ? 'login-error' : undefined"
          @input="passwordError = ''"
        />
      </div>

      <button class="button button--block" type="submit" :disabled="submitting">
        {{ submitting ? '로그인 중…' : '로그인' }}
      </button>
    </form>

    <p class="form-footer">계정이 없나요? <RouterLink to="/signup">회원가입으로 이동</RouterLink></p>
  </section>
</template>
