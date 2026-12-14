<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { authSession } from '@/auth/appSession'
import { useAuthStore } from '@/stores/auth'
import { goAfterSocialLogin } from '@/auth/loginFlow'
import { clearLoginRedirect } from '@/auth/loginRedirect'
import { browserSessionStorage, isNamedStatus, parseOAuthStatus, runOAuthCallback } from '@/auth/socialLogin'
import { SOCIAL_SIGNUP_ROUTE, setSocialSignupEntry } from '@/auth/socialSignup'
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
  if (result !== view.value) {
    view.value = result
    await nextTick()
    resultRef.value?.focus()
  }
  // 가입을 이어 가야 하는 결과는 소셜 가입 화면으로 보낸다. 단계 정보는 주소가 아니라 메모리로만 넘긴다(가입 증명은 HttpOnly 쿠키).
  if (result === 'NEED_PROFILE' || result === 'NEED_EMAIL_VERIFICATION') await goToSocialSignup(result)
}

async function goToSocialSignup(result) {
  setSocialSignupEntry(result)
  try {
    // replace: 뒤로 가기가 이미 지운 콜백 주소로 돌아오지 않게 한다. 로그인한 탭이면 가드가 가입 화면을 열지 않는다.
    await router.replace({ name: SOCIAL_SIGNUP_ROUTE.name })
    // 가드가 가입 화면을 열지 않았으면(로그인한 탭·다른 곳으로 돌려짐) 읽는 화면이 없다. 표시를 10분 동안 남기지 않는다.
    // 가입 화면에 닿았으면 그 화면이 setup에서 읽어 지운다.
    if (router.currentRoute.value.name !== SOCIAL_SIGNUP_ROUTE.name) setSocialSignupEntry(null)
  } catch {
    setSocialSignupEntry(null)
    if (active) await show('FAILED')
  }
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
    <h1 id="page-title" class="page-title" :class="{ 'visually-hidden': view === 'SUCCESS' || view === 'CHECKING' }">소셜 로그인</h1>

    <LoadingState v-if="view === 'SUCCESS' || view === 'CHECKING'" message="로그인을 확인하는 중…" description="소셜 로그인 뒤 잠깐 보이는 화면이에요." />

    <div v-else ref="resultRef" :data-oauth-result="view" tabindex="-1">
      <LoginUnconfirmedState v-if="view === 'UNAVAILABLE'" />
      <template v-else-if="view === 'SIGNED_IN'">
        <p class="notice" role="status">로그인되어 있습니다.</p>
        <p><RouterLink to="/">홈으로 이동</RouterLink></p>
      </template>
      <!-- 소셜 가입 화면으로 옮기는 동안(옮기지 못하면 FAILED로 바뀐다) -->
      <p v-else-if="view === 'NEED_PROFILE' || view === 'NEED_EMAIL_VERIFICATION'" class="notice" role="status">가입 화면으로 이동하는 중…</p>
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
