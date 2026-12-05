<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { authSession } from '@/auth/appSession'
import { browserSessionStorage, parseOAuthStatus, runOAuthCallback } from '@/auth/socialLogin'
import LoadingState from '@/components/common/LoadingState.vue'

/**
 * 소셜 로그인 콜백 (A-8의 FE 도착 화면, SCRUM-28). 주소에서는 status만 읽고 바로 query를 지운다.
 * 제공자 이름은 주소에 없으므로 표시하지 않는다.
 */
const route = useRoute()
const router = useRouter()
const rawStatus = route.query.status
const initial = parseOAuthStatus(rawStatus)
/** 'SUCCESS'(확인 중) | 'NEED_PROFILE' | 'NEED_EMAIL_VERIFICATION' | 'EMAIL_CONFLICT' | 'FAILED' */
const view = ref(initial)
const resultRef = ref(null)
let active = true
onBeforeUnmount(() => {
  active = false
})

onMounted(async () => {
  const result = await runOAuthCallback({
    status: rawStatus,
    storage: browserSessionStorage(),
    session: authSession,
    clearAddress: () => router.replace({ path: route.path, query: {}, hash: '' }),
  })
  if (!active) return // 확인 중에 다른 화면으로 옮겼으면 끌고 오지 않는다
  if (result === 'SIGNED_IN') {
    await router.replace('/') // 이메일 로그인 성공 뒤와 같은 곳
    return
  }
  if (result !== view.value) {
    view.value = result
    await nextTick()
    resultRef.value?.focus()
  }
})
</script>

<template>
  <section class="page auth-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">소셜 로그인</h1>

    <LoadingState v-if="view === 'SUCCESS'" message="로그인을 확인하는 중…" />

    <div v-else ref="resultRef" :data-oauth-result="view" tabindex="-1">
      <template v-if="view === 'NEED_PROFILE'">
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
