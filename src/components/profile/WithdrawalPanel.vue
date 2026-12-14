<script setup>
import { nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { createWithdrawalFlow, WITHDRAWAL_NOTES, WITHDRAWAL_TEXT } from '@/features/profile/withdrawal'

/**
 * D6 탈퇴 폼 (M-6): 안내 → 동의 → 현재 비밀번호 → "탈퇴하기" → 화면 안 확인 단계 → 요청.
 * 규칙(검사·결과 안내·이중 제출 방지)은 features/profile/withdrawal.js가 가진다. 이 컴포넌트는 그리고 초점을 옮기기만 한다.
 * 비밀번호는 이 입력 상태에만 두고, 결과가 정해지거나 화면을 벗어나거나 세션이 끝나면 지운다.
 */
const props = defineProps({
  /** M-6 요청 함수 ({ password }) → session.withdraw 결과. 성공 뒤의 화면 이동은 부모가 맡는다(세션이 끝나면 이 컴포넌트는 사라진다). */
  withdraw: { type: Function, required: true },
})

const auth = useAuthStore()
const flow = createWithdrawalFlow({ withdraw: (input) => props.withdraw(input), state: reactive({}) })
const state = flow.state
const messageRef = ref(null)
const agreeRef = ref(null)
const passwordRef = ref(null)
const submitRef = ref(null)
const confirmRef = ref(null)
const cancelRef = ref(null)

onBeforeUnmount(() => flow.reset())
// 세션이 끝나면(다른 탭의 로그아웃·탈퇴, 이 탭의 탈퇴 성공 포함) 동의와 비밀번호를 남기지 않는다.
// 성공 중에도 실행되지만 무해하다: 부모가 곧 이 패널을 내리고, 요청 중 reset된 흐름은 늦은 결과로 상태를 바꾸지 않는다(flow의 epoch).
watch(
  () => auth.status,
  (status) => {
    if (status !== 'authenticated') flow.reset()
  },
)

async function focusOn(target) {
  await nextTick()
  const el = { agreed: agreeRef, password: passwordRef, submit: submitRef, confirm: confirmRef, cancel: cancelRef, message: messageRef }[target]?.value
  el?.focus()
}
async function focusFirstFieldError() {
  await focusOn(state.errors.agreed ? 'agreed' : 'password')
}

async function onAsk() {
  const result = flow.askConfirm()
  if (result.focus) await focusOn(result.focus)
}
async function onCancelConfirm() {
  const result = flow.cancelConfirm()
  if (result.focus) await focusOn(result.focus)
}
async function onConfirm() {
  const view = await flow.submit()
  if (view.kind === 'invalid') return focusOn(view.focus)
  if (view.kind === 'error') {
    if (view.focus === 'fields') return focusFirstFieldError()
    return focusOn(view.focus ?? 'message')
  }
  // done: 부모가 홈으로 보낸다. session: 세션 안내(401 등)가 알리고 폼은 비로그인 화면으로 바뀐다.
}
</script>

<template>
  <div class="withdrawal auth-card" data-testid="withdrawal-panel">
    <section class="withdrawal-notes" aria-labelledby="withdrawal-notes-title">
      <h2 id="withdrawal-notes-title" class="withdrawal-notes__title">{{ WITHDRAWAL_TEXT.notesTitle }}</h2>
      <ul class="withdrawal-notes__list">
        <li v-for="note in WITHDRAWAL_NOTES" :key="note">{{ note }}</li>
      </ul>
    </section>

    <slot name="after-notes" />

    <form class="form" novalidate :aria-busy="state.submitting" @submit.prevent="onAsk">
      <p v-if="state.message" ref="messageRef" class="form-error" role="alert" tabindex="-1" data-testid="withdrawal-error">
        {{ state.message }}
      </p>

      <div class="field">
        <label for="withdrawal-password">{{ WITHDRAWAL_TEXT.passwordLabel }}</label>
        <input
          id="withdrawal-password"
          ref="passwordRef"
          placeholder="현재 비밀번호 입력"
          class="input"
          type="password"
          name="password"
          autocomplete="current-password"
          required
          :value="state.password"
          :readonly="state.submitting || state.step === 'confirm'"
          :aria-invalid="state.errors.password ? 'true' : undefined"
          aria-describedby="withdrawal-password-hint withdrawal-password-msg"
          @input="flow.setPassword($event.target.value)"
        />
        <p id="withdrawal-password-hint" class="field-hint">{{ WITHDRAWAL_TEXT.passwordHint }}</p>
        <p id="withdrawal-password-msg" class="field-message field-message--error" role="status">{{ state.errors.password }}</p>
      </div>

      <div class="field">
        <label class="check withdrawal-agree" :class="{ 'is-invalid': state.errors.agreed }">
          <input
            ref="agreeRef"
            type="checkbox"
            name="agreed"
            :checked="state.agreed"
            :disabled="state.submitting || state.step === 'confirm'"
            :aria-invalid="state.errors.agreed ? 'true' : undefined"
            aria-describedby="withdrawal-agree-msg"
            @change="flow.setAgreed($event.target.checked)"
          />
          {{ WITHDRAWAL_TEXT.agreeLabel }}
        </label>
        <p id="withdrawal-agree-msg" class="field-message field-message--error" role="status">{{ state.errors.agreed }}</p>
      </div>

      <!-- 화면 안에 끼워진 비모달 확인 구역: 글·댓글 삭제 확인(post-confirm)과 같이 role=alertdialog + tabindex=-1에 초점을 두고
           초점을 가두거나 모달 표시를 하지 않는다. Esc는 초점이 이 구역 안에 있을 때만 취소한다. -->
      <section
        v-if="state.step === 'confirm'"
        ref="confirmRef"
        class="withdrawal-confirm"
        role="alertdialog"
        tabindex="-1"
        aria-labelledby="withdrawal-confirm-title"
        aria-describedby="withdrawal-confirm-desc"
        data-testid="withdrawal-confirm"
        @keydown.esc.stop.prevent="onCancelConfirm"
      >
        <h2 id="withdrawal-confirm-title" class="withdrawal-confirm__title">{{ WITHDRAWAL_TEXT.confirmTitle }}</h2>
        <p id="withdrawal-confirm-desc">{{ WITHDRAWAL_TEXT.confirmDescription }}</p>
        <div class="withdrawal-actions">
          <!-- disabled 대신 aria-disabled: 제출 중에도 초점을 잃지 않는다. 다시 눌러도 flow가 무시한다. -->
          <button
            ref="cancelRef"
            type="button"
            class="button button--secondary"
            :aria-disabled="state.submitting ? 'true' : undefined"
            @click="onCancelConfirm"
          >
            {{ WITHDRAWAL_TEXT.cancel }}
          </button>
          <button
            type="button"
            class="button button--danger-solid"
            :aria-disabled="state.submitting ? 'true' : undefined"
            @click="onConfirm"
          >
            {{ state.submitting ? WITHDRAWAL_TEXT.submitting : WITHDRAWAL_TEXT.confirmSubmit }}
          </button>
        </div>
      </section>
      <div v-else class="withdrawal-actions">
        <button ref="submitRef" type="submit" class="button button--danger-solid" :disabled="state.submitting">
          {{ WITHDRAWAL_TEXT.submit }}
        </button>
        <RouterLink :to="{ name: 'profile' }" class="button button--secondary">{{ WITHDRAWAL_TEXT.cancel }}</RouterLink>
      </div>
    </form>
  </div>
</template>
