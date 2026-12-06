<script setup>
import { onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { MY_TABS } from '@/features/profile/profileContract'
import ProfileEditForm from './ProfileEditForm.vue'
import ProfileImageSection from './ProfileImageSection.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 본인 화면(M-1). 로그인 상태일 때만 렌더링하므로 로그아웃하면 본인 전용 데이터와 함께 사라진다. */
const props = defineProps({ api: { type: Object, required: true } })

// 내 정보(M-1)는 전역 사용자 저장소에 둔다. 이미 받아 둔 값이 있으면 그대로 보이고 다시 받아 맞춘다(실패해도 값을 유지).
const auth = useAuthStore()
const user = useUserStore()
const { status, profile, error, refreshError } = storeToRefs(user)
onMounted(() => (user.status === 'success' ? user.refresh() : user.ensureLoaded()))
// 로그인 요청이 끝나 계정 데이터를 보여 줄 수 있게 되면(다른 계정으로 바뀌어 저장소가 비워진 뒤 포함) 새 계정의 정보를 받는다.
// 이게 없으면 비워진 저장소(idle)가 다시 채워지지 않아 '불러오는 중'에 머문다.
watch(
  () => auth.hasAccountSession,
  (ok) => {
    if (ok) user.ensureLoaded()
  },
)

const revision = ref(0)
function onSaved(next) {
  user.replace(next)
  revision.value += 1 // 목록의 작성자 표시를 다시 받는다
}
function onImageChanged() {
  revision.value += 1
  user.refresh()
}
</script>

<template>
  <AsyncContent
    :status="status"
    :data="profile"
    :error="error"
    loading-message="내 정보를 불러오는 중입니다…"
    @retry="user.load"
  >
    <div class="profile-page">
      <ProfileSummary :profile="profile" title-id="profile-title">
        <template #meta>
          <p class="muted">{{ profile.email }} · 가입일 {{ profile.createdAt.slice(0, 10) }}</p>
        </template>
        <p class="profile-links">
          <RouterLink :to="{ name: 'member-profile', params: { memberId: profile.memberId } }">
            공개 프로필 보기
          </RouterLink>
          <RouterLink :to="{ name: 'notifications' }">알림으로 이동</RouterLink>
          <!-- 비밀번호가 없는 소셜 전용 계정에는 보이지 않는다 (M-5 PASSWORD_NOT_SET) -->
          <RouterLink v-if="profile.hasPassword !== false" :to="{ name: 'profile-password' }">비밀번호 변경</RouterLink>
        </p>
      </ProfileSummary>
      <ApiErrorState v-if="refreshError" :error="refreshError" @retry="user.refresh" />
      <!-- 시안 D4: "프로필 수정하기"를 누르면 사진·별명·소개 수정이 열린다. 접어 두어도 안의 화면은 그대로 만들어져 요청 흐름은 같다. -->
      <details class="profile-manage">
        <summary>프로필 수정하기</summary>
        <div class="profile-manage__body">
          <ProfileEditForm :api="api" :profile="profile" @saved="onSaved" />
          <ProfileImageSection @changed="onImageChanged" />
          <!-- 시안 D4: 수정 화면 맨 아래의 눈에 띄지 않는 보조 버튼. 비밀번호가 없는 계정에는 이 화면에서 못 한다는 안내가 나온다. -->
          <RouterLink :to="{ name: 'profile-withdrawal' }" class="profile-withdrawal-link">회원 탈퇴 안내 보기</RouterLink>
        </div>
      </details>
      <ProfileTabPanel
        :api="api"
        :member-id="profile.memberId"
        :tabs="MY_TABS"
        :revision="revision"
        :authenticated="true"
        :own="true"
        @follow-changed="user.refresh"
      />
    </div>
  </AsyncContent>
</template>
