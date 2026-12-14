<script setup>
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { apiClient } from '@/api/client'
import { env } from '@/config/env'
import { useAuthStore } from '@/stores/auth'
import { createSocialWithdrawalApi, createSocialWithdrawalStart, SOCIAL_TEXT } from '@/features/profile/socialWithdrawal'
import { WITHDRAWAL_NOTES, WITHDRAWAL_TEXT } from '@/features/profile/withdrawal'

/**
 * 소셜 전용 계정의 탈퇴 시작 (SCRUM-28): 안내 → 동의 → 연결된 소셜 계정으로 본인 확인(M-15) → 제공자 화면으로 최상위 이동.
 * 마지막 확인과 M-6은 돌아온 화면(WithdrawalReauthView)이 맡는다. 규칙은 features/profile/socialWithdrawal.js가 가진다.
 */
defineProps({
  /** socialWithdrawalProviders()의 결과 [{ id, label }] */
  providers: { type: Array, required: true },
})

const auth = useAuthStore()
const flow = createSocialWithdrawalStart({
  api: createSocialWithdrawalApi(apiClient),
  navigate: (url) => window.location.assign(url),
  devOrigin: env.isDevServer && typeof window !== 'undefined' ? window.location?.origin : null,
  state: reactive({}),
})
const state = flow.state
const messageRef = ref(null)
const agreeRef = ref(null)

// 제공자 화면에서 뒤로 가기로 이 화면이 bfcache에서 복원되면 버튼을 다시 누를 수 있게 한다.
const onPageShow = (event) => {
  if (event.persisted) flow.restore()
}
onMounted(() => window.addEventListener('pageshow', onPageShow))
onBeforeUnmount(() => {
  window.removeEventListener?.('pageshow', onPageShow)
  flow.reset()
})
watch(
  () => auth.status,
  (status) => {
    if (status !== 'authenticated') flow.reset()
  },
)

async function onStart(provider) {
  const result = await flow.start(provider)
  if (result !== 'invalid' && result !== 'error') return
  await nextTick()
  const target = result === 'invalid' ? agreeRef : messageRef
  target.value?.focus()
}
</script>

<template>
  <div class="withdrawal auth-card" data-testid="social-withdrawal-panel">
    <section class="withdrawal-notes" aria-labelledby="withdrawal-notes-title">
      <h2 id="withdrawal-notes-title" class="withdrawal-notes__title">{{ WITHDRAWAL_TEXT.notesTitle }}</h2>
      <ul class="withdrawal-notes__list">
        <li v-for="note in WITHDRAWAL_NOTES" :key="note">{{ note }}</li>
      </ul>
    </section>

    <slot name="after-notes" />

    <form class="form" novalidate :aria-busy="Boolean(state.busy)" @submit.prevent>
      <p v-if="state.message" ref="messageRef" class="form-error" role="alert" tabindex="-1" data-testid="social-withdrawal-error">
        {{ state.message }}
      </p>

      <div class="field">
        <label class="check withdrawal-agree" :class="{ 'is-invalid': state.agreeError }">
          <input
            ref="agreeRef"
            type="checkbox"
            name="agreed"
            :checked="state.agreed"
            :disabled="Boolean(state.busy)"
            :aria-invalid="state.agreeError ? 'true' : undefined"
            aria-describedby="withdrawal-agree-msg"
            @change="flow.setAgreed($event.target.checked)"
          />
          {{ WITHDRAWAL_TEXT.agreeLabel }}
        </label>
        <p id="withdrawal-agree-msg" class="field-message field-message--error" role="status">{{ state.agreeError }}</p>
      </div>

      <section class="withdrawal-social" aria-labelledby="withdrawal-social-title">
        <h2 id="withdrawal-social-title" class="withdrawal-notes__title">{{ SOCIAL_TEXT.stepTitle }}</h2>
        <p id="withdrawal-social-hint" class="field-hint">{{ SOCIAL_TEXT.stepHint }}</p>
        <!-- disabled 대신 aria-disabled: 요청 중에도 초점을 잃지 않는다. 다시 눌러도 flow가 무시한다. -->
        <button
          v-for="provider in providers"
          :key="provider.id"
          type="button"
          class="button button--block button--danger-solid"
          :data-provider="provider.id"
          :aria-disabled="state.busy ? 'true' : undefined"
          aria-describedby="withdrawal-social-hint"
          @click="onStart(provider.id)"
        >
          {{ state.busy === provider.id ? SOCIAL_TEXT.moving : SOCIAL_TEXT.verifyButton(provider.label) }}
        </button>
        <RouterLink :to="{ name: 'profile' }" class="button button--block button--secondary">{{ WITHDRAWAL_TEXT.cancel }}</RouterLink>
      </section>
    </form>
  </div>
</template>
