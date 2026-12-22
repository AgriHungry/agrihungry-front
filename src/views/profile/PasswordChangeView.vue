<script setup>
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import { useAuthStore } from '@/stores/auth'
import { navigateAfterPasswordResult } from '@/auth/resultFlow'
import { isLoginUnconfirmed } from '@/auth/session'
import { backToMyProfile } from '@/router/profileBack'
import { registerPendingResult } from '@/router/unsavedInput'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import { describePasswordResult, PASSWORD_MAX_BYTES, validatePasswordChange } from '@/auth/passwordChange'
import { PASSWORD_MIN_LENGTH } from '@/auth/signup'

/** D5 비밀번호 변경 (M-5). 비밀번호는 이 화면의 입력 상태에만 두고, 결과가 정해지거나 화면을 벗어나면 지운다. */
const FIELDS = [
  { name: 'currentPassword', id: 'password-current', label: '현재 비밀번호', peek: true, autocomplete: 'current-password', placeholder: '현재 비밀번호 입력' },
  {
    name: 'newPassword',
    id: 'password-new',
    label: '새 비밀번호',
    peek: true,
    autocomplete: 'new-password',
    placeholder: `${PASSWORD_MIN_LENGTH}자 이상 입력`,
    hint: `${PASSWORD_MIN_LENGTH}자 이상, ${PASSWORD_MAX_BYTES}바이트 이하 (한글은 한 글자에 3바이트)`,
  },
  { name: 'confirmPassword', id: 'password-confirm', label: '새 비밀번호 확인', autocomplete: 'new-password', placeholder: '한 번 더 똑같이 입력' },
]

const router = useRouter()
const auth = useAuthStore()
const form = reactive({ currentPassword: '', newPassword: '', confirmPassword: '' })
const shown = reactive({ currentPassword: false, newPassword: false }) // "글자 보기". 제출할 때는 다시 가린다.
const errors = ref({})
const formError = ref('')
const message = ref('')
const submitting = ref(false)
const errorRef = ref(null)
let unmounted = false

function clear(names = FIELDS.map((f) => f.name)) {
  for (const name of names) {
    form[name] = ''
    if (name in shown) shown[name] = false
  }
}
// SCRUM-90: 요청을 보낸 뒤 결과를 이 화면이 처리하는 동안은 세션이 끝나도(결과가 곧 세션 종료일 수 있다) 라우터가 먼저 로그인 화면으로 옮기지 않는다.
// 결과 처리 뒤의 이동은 아래 onSubmit이 한 번만 한다(이력을 덮어쓰고, 원래 주소를 redirect로 넘긴다. 비밀번호를 바꾼 뒤의 재로그인만 redirect 없이).
const unregisterPendingResult = registerPendingResult(() => submitting.value)
onBeforeUnmount(() => {
  unmounted = true
  unregisterPendingResult()
  clear()
})
// 세션이 끝나면(다른 탭의 로그아웃 등) 입력을 남기지 않는다.
watch(
  () => auth.status,
  (status) => {
    if (status !== 'authenticated') {
      clear()
      errors.value = {}
      formError.value = ''
      message.value = ''
    }
  },
)

async function focusFirstError() {
  await nextTick()
  const first = FIELDS.find((f) => errors.value[f.name])
  if (first) document.getElementById(first.id)?.focus()
  else errorRef.value?.focus()
}

async function onSubmit() {
  if (submitting.value) return
  message.value = ''
  formError.value = ''
  for (const name in shown) shown[name] = false
  errors.value = validatePasswordChange(form)
  if (Object.keys(errors.value).length) return focusFirstError()
  submitting.value = true
  try {
    const result = await auth.changePassword({
      currentPassword: form.currentPassword,
      newPassword: form.newPassword,
    })
    const view = describePasswordResult(result)
    clear(view.clear)
    // 재로그인이 필요한 결과는 화면이 이미 바뀌었어도(비로그인 상태 표시) 로그인으로 보낸다. 세션이 끝난 그 밖의 결과도 같다(이력 항목을 바꾸고 원래 주소를 넘긴다).
    if (view.kind === 'login' || view.kind === 'session') {
      if (!unmounted) await navigateAfterPasswordResult(router, result, view, auth.currentState())
      if (view.kind === 'login') return
    }
    if (view.kind === 'done') message.value = view.message
    if (view.kind === 'error') {
      errors.value = view.fields ?? {}
      formError.value = view.message ?? ''
      await focusFirstError()
    }
  } catch {
    clear()
    formError.value = '비밀번호를 변경하지 못했습니다. 로그인 상태를 확인해 주세요.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page auth-page profile-screen" aria-labelledby="page-title">
    <AuthTopBar @back="backToMyProfile(router)">
      <h1 id="page-title" class="page-title post-topbar__title">비밀번호 변경</h1>
    </AuthTopBar>

    <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState
      v-else-if="auth.status !== 'authenticated'"
      class="state--login"
      title="로그인이 필요합니다"
      description="비밀번호는 로그인한 뒤 변경할 수 있습니다."
    >
      <RouterLink :to="{ name: 'login' }" class="button">로그인으로 이동</RouterLink>
    </EmptyState>
    <div v-else class="auth-card">
      <p v-if="message" class="notice notice--result" role="status" data-testid="password-done">{{ message }}</p>
      <form class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
        <div v-for="field in FIELDS" :key="field.name" class="field">
          <label :for="field.id">{{ field.label }}</label>
          <div class="input-row">
            <input
              :id="field.id"
              v-model="form[field.name]"
              class="input"
              :type="shown[field.name] ? 'text' : 'password'"
              :name="field.name"
              :autocomplete="field.autocomplete"
              autocapitalize="off"
              spellcheck="false"
              :placeholder="field.placeholder"
              :readonly="submitting"
              required
              :aria-invalid="errors[field.name] ? 'true' : undefined"
              :aria-describedby="`${field.id}-msg`"
              @input="errors[field.name] = ''"
            />
            <button
              v-if="field.peek"
              type="button"
              class="password-toggle"
              :aria-label="`${field.label} 글자 보기`"
              :aria-controls="field.id"
              :aria-pressed="shown[field.name]"
              @click="shown[field.name] = !shown[field.name]"
            >
              {{ shown[field.name] ? '글자 숨기기' : '글자 보기' }}
            </button>
          </div>
          <p v-if="field.hint" class="field-hint">{{ field.hint }}</p>
          <p :id="`${field.id}-msg`" class="field-message field-message--slot field-message--error" role="status">{{ errors[field.name] }}</p>
        </div>
        <p class="auth-note">변경하면 이 기기는 로그인이 유지되고 다른 기기에서는 로그아웃돼요.</p>
        <p v-if="formError" ref="errorRef" class="form-error" role="alert" tabindex="-1">{{ formError }}</p>
        <button class="button button--block" type="submit" :disabled="submitting || auth.busy === 'logging-out'">
          {{ submitting ? '변경 중…' : '비밀번호 변경' }}
        </button>
      </form>
    </div>

    <!-- 767px 이하에서는 위 줄의 "← 뒤로"가 대신한다. -->
    <p class="form-footer form-footer--back only-wide"><RouterLink :to="{ name: 'profile' }">프로필로 돌아가기</RouterLink></p>
  </section>
</template>
