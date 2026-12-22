<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { loginLocation } from '@/auth/routeGuard'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { useProfile } from '@/composables/useProfile'
import { PUBLIC_TABS } from '@/features/profile/profileContract'
import FollowButton from './FollowButton.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 공개 프로필(M-7). 부모가 회원·로그인 상태별로 새로 만들어 조회자 기준 값(isMe·isFollowing)이 섞이지 않는다. */
const props = defineProps({
  api: { type: Object, required: true },
  memberId: { type: Number, required: true },
  authenticated: { type: Boolean, required: true },
})
const route = useRoute()
const member = useProfile((params) => props.api.getMember(props.memberId, params))
const { status, profile, error, refreshError } = member
onMounted(member.load)
const refreshKey = ref(0)
function onHeaderFollow() {
  // 보고 있는 팔로워 목록에는 내가 들어오거나 빠지므로 다시 받는다. 보이는 줄은 그대로 두고 그 자리에서 바꾼다.
  refreshKey.value += 1
  member.refresh()
}
</script>

<template>
  <AsyncContent :status="status" :data="profile" :error="error" @retry="member.load">
    <template #loading>
      <SkeletonBlock variant="profile" label="프로필을 불러오는 중입니다…" :count="2" />
    </template>
    <div class="profile-page profile-page--member">
      <div class="profile-side">
        <ProfileSummary :profile="profile" title-id="member-title">
          <template #meta>
            <p class="profile-head__meta">가입일 {{ profile.joinedAt.slice(0, 10).replaceAll('-', '.') }}</p>
          </template>
          <p v-if="profile.isMe" class="profile-links"><RouterLink :to="{ name: 'profile' }">내 프로필 관리</RouterLink></p>
          <FollowButton
            v-else-if="authenticated"
            :api="api"
            :member-id="profile.memberId"
            :nickname="profile.nickname"
            :following="profile.isFollowing"
            following-label="팔로잉"
            steady
            @changed="onHeaderFollow"
          />
          <p v-else class="profile-links profile-links--primary"><RouterLink :to="loginLocation(route?.fullPath)">로그인하고 팔로우</RouterLink></p>
        </ProfileSummary>
        <ApiErrorState v-if="refreshError" :error="refreshError" @retry="member.refresh" />
      </div>
      <div class="profile-main">
        <ProfileTabPanel
          :api="api"
          :member-id="memberId"
          :tabs="PUBLIC_TABS"
          :counts="{ followers: profile.followerCount, followings: profile.followingCount }"
          :authenticated="authenticated"
          :own="profile.isMe"
          :refresh-key="refreshKey"
          @follow-changed="member.refresh"
        />
      </div>
    </div>
  </AsyncContent>
</template>
