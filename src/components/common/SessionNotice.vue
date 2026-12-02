<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { authSession, useAuthState } from '@/auth/appSession'

/** 세션 상태 안내 (재발급 일시 장애, 재로그인 필요, 로그아웃 실패, 다른 탭 종료, 비밀번호 변경 결과). 서버 원문은 표시하지 않는다. */
const auth = useAuthState()

const REAUTH_TEXT = {
  reused: '보안을 위해 로그인이 종료되었습니다. 다시 로그인해 주세요.',
  unauthorized: '로그인이 종료되었습니다. 다시 로그인해 주세요.',
  'locks-unavailable': '이 브라우저에서는 로그인 유지를 지원하지 않습니다. 다시 로그인해 주세요.',
  'storage-unavailable': '이 브라우저 설정에서는 로그인 유지를 지원하지 않습니다. 다시 로그인해 주세요.',
  'uncertain-elsewhere': '로그인 상태를 확인하지 못해 보안을 위해 로그인 유지를 멈췄습니다. 다시 로그인해 주세요.',
  'password-changed': '비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해 주세요.',
  'password-uncertain':
    '비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 다시 시도하지 않습니다. 새 비밀번호로 로그인해 확인하고, 안 되면 기존 비밀번호로 로그인해 주세요.',
}

const LOGOUT_FAILED_TEXT = {
  uncertain: '로그아웃 처리 여부를 확인하지 못했습니다. 다시 시도해 주세요.',
  unverifiable: '로그인 상태를 확인할 수 없어 로그아웃 요청을 보내지 않았습니다. 서버의 로그인 세션은 아직 유지됩니다.',
}

const view = computed(() => {
  const notice = auth.value.notice
  if (!notice) return null
  switch (notice.kind) {
    case 'refresh-unavailable':
      return {
        tone: 'warn',
        text: '로그인 상태를 일시적으로 확인할 수 없습니다. 로그인 상태는 그대로 유지됩니다.',
        retry: '다시 시도',
      }
    case 'reauth-required':
      return {
        tone: 'error',
        text: REAUTH_TEXT[notice.cause] ?? '로그인 상태를 확인하지 못했습니다. 다시 로그인해 주세요.',
        login: true,
      }
    case 'logout-failed':
      return {
        tone: 'error',
        text:
          LOGOUT_FAILED_TEXT[notice.cause] ??
          '로그아웃하지 못했습니다. 서버의 로그인 세션은 아직 유지됩니다. 잠시 후 다시 시도해 주세요.',
        retry: '로그아웃 다시 시도',
        clearLocal: true,
      }
    case 'password-outcome-unknown':
      return {
        tone: 'error',
        text: '비밀번호 변경 결과를 확인할 수 없습니다. 자동으로 다시 시도하지 않습니다. 로그아웃한 뒤 새 비밀번호로 로그인해 확인해 주세요.',
        retry: '로그아웃',
      }
    case 'ended-elsewhere':
      return {
        tone: 'info',
        text:
          notice.cause === 'password-changed'
            ? '다른 탭에서 비밀번호를 변경해 이 탭도 로그아웃되었습니다. 새 비밀번호로 로그인해 주세요.'
            : '다른 탭에서 로그인이 종료되어 이 탭도 로그아웃되었습니다.',
        login: true,
      }
    case 'replaced-elsewhere':
      return {
        tone: 'info',
        text:
          notice.cause === 'logout-not-sent'
            ? '다른 탭에서 새로 로그인하여 이 탭의 이전 로그인을 종료했습니다. 새 로그인에 영향을 주지 않도록 로그아웃 요청은 보내지 않았으며, 이전 로그인의 서버 세션은 만료될 때까지 남아 있을 수 있습니다.'
            : '다른 탭에서 새로 로그인하여 이 탭의 이전 로그인을 종료했습니다.',
        login: true,
      }
    case 'startup-unknown':
      return { tone: 'warn', text: '로그인 상태를 확인하지 못했습니다. 필요하면 다시 로그인해 주세요.', login: true }
    case 'logged-out':
      return { tone: 'info', text: '로그아웃했습니다.' }
    case 'local-cleared':
      return {
        tone: 'info',
        text: '이 탭의 로그인 정보만 지웠습니다. 서버의 로그인 세션은 만료될 때까지 남아 있을 수 있습니다.',
        login: true,
      }
    default:
      return null
  }
})

const busy = computed(() => auth.value.busy !== null)

function onRetry() {
  // 결과는 세션 안내로 표시된다. 예기치 않은 거부가 처리되지 않은 Promise로 남지 않게 한다.
  const action = auth.value.notice?.retry === 'logout' ? authSession.logout() : authSession.refresh()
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
        <button v-if="view.clearLocal" type="button" class="button button--secondary" :disabled="busy" @click="authSession.clearLocalSession()">
          이 탭에서만 로그인 정보 지우기
        </button>
        <RouterLink v-if="view.login" to="/login" class="button button--secondary">로그인</RouterLink>
        <button type="button" class="button button--secondary" @click="authSession.dismissNotice()">닫기</button>
      </div>
    </div>
  </div>
</template>
