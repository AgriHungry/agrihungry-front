<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useProfile } from '@/composables/useProfile'
import { MY_TABS } from '@/features/profile/profileContract'
import ProfileEditForm from './ProfileEditForm.vue'
import ProfileImageSection from './ProfileImageSection.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 본인 화면(M-1). 로그인 상태일 때만 렌더링하므로 로그아웃하면 본인 전용 데이터와 함께 사라진다. */
const props = defineProps({ api: { type: Object, required: true } })

const me = useProfile((params) => props.api.getMe(params))
const { status, profile, error, refreshError } = me
onMounted(me.load)

const revision = ref(0)
function onSaved(next) {
  me.replace(next)
  revision.value += 1 // 목록의 작성자 표시를 다시 받는다
}
function onImageChanged() {
  revision.value += 1
  me.refresh()
}
</script>

<template>
  <AsyncContent
    :status="status"
    :data="profile"
    :error="error"
    loading-message="내 정보를 불러오는 중입니다…"
    @retry="me.load"
  >
    <div class="profile-page">
      <ProfileSummary :profile="profile" title-id="profile-title">
        <template #meta>
          <p class="muted">{{ profile.email }} · 가입일 {{ profile.createdAt.slice(0, 10) }}</p>
        </template>
        <p>
          <RouterLink :to="{ name: 'member-profile', params: { memberId: profile.memberId } }">
            공개 프로필 보기
          </RouterLink>
          · <RouterLink :to="{ name: 'notifications' }">알림으로 이동</RouterLink>
          <!-- 비밀번호가 없는 소셜 전용 계정에는 보이지 않는다 (M-5 PASSWORD_NOT_SET) -->
          <template v-if="profile.hasPassword !== false">
            · <RouterLink :to="{ name: 'profile-password' }">비밀번호 변경</RouterLink>
          </template>
        </p>
      </ProfileSummary>
      <ApiErrorState v-if="refreshError" :error="refreshError" @retry="me.refresh" />
      <ProfileEditForm :api="api" :profile="profile" @saved="onSaved" />
      <ProfileImageSection @changed="onImageChanged" />
      <ProfileTabPanel
        :api="api"
        :member-id="profile.memberId"
        :tabs="MY_TABS"
        :revision="revision"
        :authenticated="true"
        :own="true"
        @follow-changed="me.refresh"
      />
    </div>
  </AsyncContent>
</template>
