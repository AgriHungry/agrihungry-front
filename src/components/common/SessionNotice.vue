<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { describeSessionNotice, isStartupCheckNotice } from '@/auth/sessionNoticeView'

/** 세션 상태 안내. 문구는 sessionNoticeView.js. */
const auth = useAuthStore()

// 로그인 흔적은 안내가 바뀔 때마다 다시 읽는다(다른 탭의 로그인은 알림으로 안내가 바뀐다).
const view = computed(() => (isStartupCheckNotice(auth.notice) && !auth.hasLoginTrace() ? null : describeSessionNotice(auth.notice)))

const busy = computed(() => auth.busy !== null)

function onRetry() {
  // 결과는 세션 안내로 표시된다. 예기치 않은 거부가 처리되지 않은 Promise로 남지 않게 한다.
  const action = auth.notice?.retry === 'logout' ? auth.logout() : auth.refresh()
  action.catch(() => {})
}
</script>

<template>
  <div class="session-notice-region" role="status" aria-live="polite">
    <div v-if="view" class="session-notice" :class="`session-notice--${view.tone}`" data-testid="session-notice">
      <p class="session-notice-text">{{ view.text }}</p>
      <div class="session-notice-actions">
        <button v-if="view.retry" type="button" class="button" :disabled="busy" @click="onRetry">
          {{ view.retry }}
        </button>
        <button v-if="view.clearLocal" type="button" class="button button--secondary" :disabled="busy" @click="auth.clearLocalSession()">
          이 탭에서만 로그인 정보 지우기
        </button>
        <RouterLink v-if="view.login" to="/login" class="button button--secondary">로그인</RouterLink>
        <button type="button" class="button button--secondary" @click="auth.dismissNotice()">닫기</button>
      </div>
    </div>
  </div>
</template>
