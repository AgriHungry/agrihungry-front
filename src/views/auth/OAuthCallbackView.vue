<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { authSession } from '@/auth/appSession'
import { useAuthStore } from '@/stores/auth'
import { goAfterSocialLogin } from '@/auth/loginFlow'
import { clearLoginRedirect } from '@/auth/loginRedirect'
import { browserSessionStorage, isNamedStatus, parseOAuthStatus, runOAuthCallback } from '@/auth/socialLogin'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'

/**
 * 소셜 로그인 콜백 (A-8의 FE 도착 화면, SCRUM-28). 주소에서는 status만 읽고 바로 query를 지운다.
 * 제공자 이름은 주소에 없으므로 표시하지 않는다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const rawStatus = route.query.status
const initial = parseOAuthStatus(rawStatus)
/**
 * 'SUCCESS'·'CHECKING'(확인 중) | 'UNAVAILABLE'(503, 다시 시도) | 'SIGNED_IN'(홈으로 옮기지 못함)
 * | 'NEED_PROFILE' | 'NEED_EMAIL_VERIFICATION' | 'EMAIL_CONFLICT' | 'FAILED'
 */
const view = ref(isNamedStatus(rawStatus) ? initial : 'CHECKING')
const resultRef = ref(null)
let active = true
onBeforeUnmount(() => {
  active = false
})

// 로그인으로 끝나지 않은 결과(다시 시도할 수 있는 UNAVAILABLE 제외)면 저장해 둔 복귀 주소는 쓸 일이 없다. 남기면 다음 로그인에 묵은 주소가 쓰인다.
const ENDED_WITHOUT_LOGIN = new Set(['NEED_PROFILE', 'NEED_EMAIL_VERIFICATION', 'EMAIL_CONFLICT', 'FAILED'])

async function show(result) {
  if (ENDED_WITHOUT_LOGIN.has(result)) clearLoginRedirect(browserSessionStorage())
  if (result === view.value) return
  view.value = result
  await nextTick()
  resultRef.value?.focus()
}

async function goHome() {
  try {
    // 로그인 화면에서 소셜 로그인을 시작할 때 저장한 원래 가려던 곳(검증·일회용·10분 수명). 없으면 이메일 로그인 성공 뒤와 같은 홈.
    await goAfterSocialLogin(router, browserSessionStorage())
  } catch {
    if (active) await show('SIGNED_IN')
  }
}

// 503 뒤의 다시 시도(이 화면 또는 위쪽 안내의 버튼)가 끝나면 화면을 맞춘다.
watch(
  () => [auth.status, auth.busy, auth.notice],
  async () => {
    if (view.value !== 'UNAVAILABLE' || auth.busy !== null) return
    if (auth.status === 'authenticated') await goHome()
    else if (!auth.isExternalLoginPending()) await show('FAILED')
  },
)

onMounted(async () => {
  let result
  try {
    result = await runOAuthCallback({
      status: rawStatus,
      storage: browserSessionStorage(),
      session: authSession,
      clearAddress: () => router.replace({ path: route.path, query: {}, hash: '' }),
    })
  } catch {
    result = initial === 'SUCCESS' ? 'FAILED' : initial
  }
  if (!active) return // 확인 중에 다른 화면으로 옮겼으면 끌고 오지 않는다
  if (result === 'SIGNED_IN') await goHome()
  else await show(result)
})
</script>

<template>
  <section class="page auth-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">소셜 로그인</h1>

    <LoadingState v-if="view === 'SUCCESS' || view === 'CHECKING'" message="로그인을 확인하는 중…" />

    <div v-else ref="resultRef" :data-oauth-result="view" tabindex="-1">
      <LoginUnconfirmedState v-if="view === 'UNAVAILABLE'" />
      <template v-else-if="view === 'SIGNED_IN'">
        <p class="notice" role="status">로그인되어 있습니다.</p>
        <p><RouterLink to="/">홈으로 이동</RouterLink></p>
      </template>
      <template v-else-if="view === 'NEED_PROFILE'">
        <p class="notice" role="status">소셜 계정 확인은 끝났지만 추가 정보 입력 가입은 아직 준비 중입니다.</p>
        <p><RouterLink to="/login">로그인으로 이동</RouterLink></p>
        <p><RouterLink to="/signup">이메일로 회원가입</RouterLink></p>
      </template>
      <template v-else-if="view === 'NEED_EMAIL_VERIFICATION'">
        <p class="notice" role="status">소셜 로그인을 이어 가려면 이메일 확인이 필요하지만, 이메일 확인은 아직 준비 중입니다.</p>
        <p><RouterLink to="/login">로그인으로 이동</RouterLink></p>
      </template>
      <template v-else-if="view === 'EMAIL_CONFLICT'">
        <p class="notice" role="status">같은 이메일로 가입한 계정이 있어 소셜 로그인으로는 들어올 수 없습니다.</p>
        <p><RouterLink to="/login">이메일로 로그인</RouterLink></p>
      </template>
      <template v-else>
        <p class="form-error" role="alert">소셜 로그인을 완료하지 못했습니다.</p>
        <p><RouterLink to="/login">로그인 화면에서 다시 시도</RouterLink></p>
      </template>
    </div>
  </section>
</template>
