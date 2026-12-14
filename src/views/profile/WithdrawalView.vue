<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AuthTopBar from '@/components/auth/AuthTopBar.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import SocialWithdrawalPanel from '@/components/profile/SocialWithdrawalPanel.vue'
import WithdrawalPanel from '@/components/profile/WithdrawalPanel.vue'
import { authSession } from '@/auth/appSession'
import { env } from '@/config/env'
import { socialWithdrawalProviders } from '@/features/profile/socialWithdrawal'
import { useAuthStore } from '@/stores/auth'
import { createGuardedWithdraw, createPendingTracker } from '@/auth/resultFlow'
import { isLoginUnconfirmed } from '@/auth/session'
import { backToMyProfile } from '@/router/profileBack'
import { registerPendingResult } from '@/router/unsavedInput'
import { storeToRefs } from 'pinia'
import { useUserStore } from '@/stores/user'
import { createWithdrawalCompletion, withdrawalAvailability, WITHDRAWAL_TEXT } from '@/features/profile/withdrawal'
import { WITHDRAWN_DONE_TEXT } from '@/auth/sessionNoticeView'

/**
 * D6 회원 탈퇴 (M-6). 본인 전용: 비로그인 상태에서는 어떤 API도 부르지 않고 로그인 안내만 보인다(비밀번호 변경 화면과 같은 보호 방식).
 * 비밀번호가 없는 소셜 전용 계정(M-1 hasPassword:false)은 비밀번호 폼 대신, VITE_SOCIAL_WITHDRAWAL=true이고 google·naver 연결이 있으면
 * 소셜 재인증 단계(M-15)를, 그 밖에는 안내만 보인다. 재인증 뒤의 화면은 WithdrawalReauthView(/auth/oauth/reauth)다.
 * 탈퇴가 끝나면 세션은 이미 정리돼 있고(session.withdraw), 홈으로 보낸다. 완료 안내는 세션 안내 영역이 한 번 알린다.
 */
// SCRUM-130: 탈퇴 안내의 구독 문구. 스위치(VITE_SUBSCRIPTION)가 꺼져 있으면 만들지 않아 요청도 늘지 않는다.
const WithdrawalSubscriptionNotice = env.subscription
  ? defineAsyncComponent(() => import('@/components/subscription/WithdrawalSubscriptionNotice.vue'))
  : null

const router = useRouter()
const auth = useAuthStore()
// 내 정보(M-1: hasPassword)는 전역 사용자 저장소에서 가져온다. 이미 받아 둔 값이 있으면 다시 요청하지 않는다.
const user = useUserStore()
const { status, profile, error } = storeToRefs(user)
const finished = shallowRef(false)
const socialProviders = computed(() => socialWithdrawalProviders(profile.value, env.socialWithdrawal))

function loadMe() {
  return user.ensureLoaded()
}
onMounted(() => {
  if (auth.status === 'authenticated') loadMe()
})
// hasAccountSession: 로그인 요청이 끝나 계정 데이터를 보여 줄 수 있게 되면(다른 계정으로 바뀌어 저장소가 비워진 뒤 포함) 다시 받는다.
// authenticated인 채 로그인이 진행 중이면 위의 호출이 요청하지 않으므로, 이 감시가 없으면 '불러오는 중'에 머문다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok && !finished.value) loadMe()
  },
)

// 탈퇴가 끝나는 순간(세션 종료 알림과 같은 때, 화면이 다시 그려지기 전) 완료 상태로 바꾸고 홈으로 보낸다.
// 그렇지 않으면 세션이 끝난 화면이 잠깐 '로그인이 필요합니다'로 바뀌고 이 폼이 사라진다. 이 화면이 보낸 요청의 결과일 때만 반응하고,
// 요청 중 세션이 바뀌었어도 204를 받았으면(session.withdraw의 결과가 withdrawn) 같은 방식으로 끝낸다. 규칙은 createWithdrawalCompletion이 가진다.
const completion = createWithdrawalCompletion({
  session: authSession,
  onFinished() {
    finished.value = true
    router.replace({ name: 'home' })
  },
})
// SCRUM-90: 요청이 진행 중인 동안 세션이 끝나도(대기 중 401 등) 라우터가 먼저 로그인 화면으로 옮기지 않는다. 결과는 아래에서 이 화면이 처리한다.
const tracker = createPendingTracker()
const unregisterPendingResult = registerPendingResult(tracker.isPending)
onBeforeUnmount(() => {
  unregisterPendingResult()
  completion.dispose()
})
// 탈퇴가 끝난 경우는 completion이 홈으로 보낸다. 세션이 다른 이유로 끝난 결과(401·세션 소실)는 결과 처리 뒤 로그인 화면으로 옮긴다(이력을 덮어쓰고 redirect를 넘긴다).
const withdraw = createGuardedWithdraw({ completion, router, getState: () => auth.currentState(), tracker })
</script>

<template>
  <section class="page auth-page withdrawal-page profile-screen" aria-labelledby="page-title">
    <AuthTopBar @back="backToMyProfile(router)">
      <h1 id="page-title" class="page-title post-topbar__title">회원 탈퇴</h1>
    </AuthTopBar>

    <p v-if="finished" class="notice" data-testid="withdrawal-finished">{{ WITHDRAWN_DONE_TEXT }}</p>
    <LoadingState v-else-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />
    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />
    <EmptyState
      v-else-if="auth.status !== 'authenticated'"
      class="state--login"
      title="로그인이 필요합니다"
      description="회원 탈퇴는 로그인한 뒤 할 수 있습니다."
    >
      <RouterLink :to="{ name: 'login' }" class="button">로그인으로 이동</RouterLink>
    </EmptyState>
    <template v-else>
      <SkeletonBlock v-if="status === 'idle' || status === 'loading'" variant="profile" label="내 정보를 불러오는 중입니다…" :count="2" />
      <ApiErrorState v-else-if="status === 'error'" :error="error" @retry="loadMe" />
      <SocialWithdrawalPanel v-else-if="socialProviders.length" :providers="socialProviders">
        <template v-if="WithdrawalSubscriptionNotice" #after-notes><WithdrawalSubscriptionNotice /></template>
      </SocialWithdrawalPanel>
      <p v-else-if="withdrawalAvailability(profile) === 'unsupported'" class="notice auth-card" data-testid="withdrawal-unsupported">
        {{ WITHDRAWAL_TEXT.unsupported }}
      </p>
      <WithdrawalPanel v-else :withdraw="withdraw">
        <template v-if="WithdrawalSubscriptionNotice" #after-notes><WithdrawalSubscriptionNotice /></template>
      </WithdrawalPanel>
    </template>

    <!-- 767px 이하에서는 위 줄의 "← 뒤로"가 대신한다. -->
    <p v-if="!finished" class="form-footer form-footer--back only-wide"><RouterLink :to="{ name: 'profile' }">프로필로 돌아가기</RouterLink></p>
  </section>
</template>
