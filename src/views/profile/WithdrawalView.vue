<script setup>
import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import WithdrawalPanel from '@/components/profile/WithdrawalPanel.vue'
import { authSession, useAuthState } from '@/auth/appSession'
import { isLoginUnconfirmed } from '@/auth/session'
import { useProfile } from '@/composables/useProfile'
import { loadProfileSource } from '@/features/profile/profileSource'
import { withdrawalAvailability, WITHDRAWAL_TEXT } from '@/features/profile/withdrawal'
import { WITHDRAWN_DONE_TEXT } from '@/auth/sessionNoticeView'

/**
 * D6 회원 탈퇴 (M-6). 본인 전용: 비로그인 상태에서는 어떤 API도 부르지 않고 로그인 안내만 보인다(비밀번호 변경 화면과 같은 보호 방식).
 * 비밀번호가 없는 소셜 전용 계정(M-1 hasPassword:false)은 BE에 재인증 탈퇴(M-15~M-18)가 없으므로 폼 대신 안내만 보인다.
 * 탈퇴가 끝나면 세션은 이미 정리돼 있고(session.withdraw), 홈으로 보낸다. 완료 안내는 세션 안내 영역이 한 번 알린다.
 */
const router = useRouter()
const auth = useAuthState()
const source = shallowRef(null)
const me = useProfile((params) => source.value.api.getMe(params))
const { status, profile, error } = me
const finished = shallowRef(false)

async function loadMe() {
  source.value ??= await loadProfileSource()
  await me.load()
}
onMounted(() => {
  if (auth.value.status === 'authenticated') loadMe()
})
watch(
  () => auth.value.status,
  (next) => {
    if (next === 'authenticated' && !finished.value) loadMe()
  },
)

// 탈퇴가 끝나는 순간(세션 종료 알림과 같은 때, 화면이 다시 그려지기 전) 완료 상태로 바꾸고 홈으로 보낸다.
// 그렇지 않으면 세션이 끝난 화면이 잠깐 '로그인이 필요합니다'로 바뀌고 이 폼이 사라진다. 이 화면이 보낸 요청의 결과일 때만 반응한다.
let withdrawing = false
const stopWatching = authSession.subscribe((next) => {
  if (!withdrawing || finished.value || next.notice?.kind !== 'withdrawn') return
  finished.value = true
  router.replace({ name: 'home' })
})
onBeforeUnmount(stopWatching)

async function withdraw(input) {
  withdrawing = true
  try {
    return await authSession.withdraw(input)
  } finally {
    withdrawing = false
  }
}
</script>

<template>
  <section class="page auth-page withdrawal-page" aria-labelledby="page-title">
    <h1 id="page-title" class="page-title">회원 탈퇴</h1>

    <p v-if="finished" class="notice" data-testid="withdrawal-finished">{{ WITHDRAWN_DONE_TEXT }}</p>
    <LoadingState v-else-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState
      v-else-if="auth.status !== 'authenticated'"
      title="로그인이 필요합니다"
      description="회원 탈퇴는 로그인한 뒤 할 수 있습니다."
    >
      <RouterLink :to="{ name: 'login' }" class="button">로그인으로 이동</RouterLink>
    </EmptyState>
    <template v-else>
      <LoadingState v-if="status === 'idle' || status === 'loading'" message="내 정보를 불러오는 중입니다…" />
      <ApiErrorState v-else-if="status === 'error'" :error="error" @retry="loadMe" />
      <p v-else-if="withdrawalAvailability(profile) === 'unsupported'" class="notice" data-testid="withdrawal-unsupported">
        {{ WITHDRAWAL_TEXT.unsupported }}
      </p>
      <WithdrawalPanel v-else :withdraw="withdraw" />
    </template>

    <p v-if="!finished" class="form-footer form-footer--back"><RouterLink :to="{ name: 'profile' }">프로필로 돌아가기</RouterLink></p>
  </section>
</template>
