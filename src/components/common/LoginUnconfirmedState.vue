<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { authSession, useAuthState } from '@/auth/appSession'

/**
 * 로그인이 필요한 화면에서, 토큰이 없는 탭의 재발급이 일시 장애(503)로 끝나 로그인 여부를 확인하지 못한 경우(isLoginUnconfirmed).
 * '로그인이 필요합니다'로 단정하지 않고, 인증된 것처럼 내용을 보이지도 않는다. 다시 시도는 공통 재발급(잠금·표식 확인 포함)이다.
 */
const auth = useAuthState()
const busy = computed(() => auth.value.busy !== null)

function onRetry() {
  authSession.refresh().catch(() => {})
}
</script>

<template>
  <div class="state" role="status" data-state="login-unconfirmed">
    <p class="state-title">로그인 상태를 확인하지 못했습니다</p>
    <p class="state-message">서버 문제로 확인이 늦어지고 있습니다. 로그인해 두었다면 잠시 후 다시 시도해 주세요.</p>
    <div class="state-actions">
      <button type="button" class="button" :disabled="busy" @click="onRetry">다시 시도</button>
      <RouterLink :to="{ name: 'login' }" class="button button--secondary">로그인으로 이동</RouterLink>
    </div>
  </div>
</template>
