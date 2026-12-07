<script setup>
import { onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useProfile } from '@/composables/useProfile'
import { PUBLIC_TABS, parseProfileQuery } from '@/features/profile/profileContract'
import FollowButton from './FollowButton.vue'
import ProfileSummary from './ProfileSummary.vue'
import ProfileTabPanel from './ProfileTabPanel.vue'

/** 공개 프로필(M-7). 부모가 회원·로그인 상태별로 새로 만들어 조회자 기준 값(isMe·isFollowing)이 섞이지 않는다. */
const props = defineProps({
  api: { type: Object, required: true },
  memberId: { type: Number, required: true },
  authenticated: { type: Boolean, required: true },
})
/** viewer: 보고 있는 프로필이 본인인지 (조회 전·실패는 null). 화면의 제목이 쓴다. */
const emit = defineEmits(['viewer'])

const route = useRoute()
const member = useProfile((params) => props.api.getMember(props.memberId, params))
const { status, profile, error, refreshError } = member
onMounted(member.load)
watch(profile, (next) => emit('viewer', next ? next.isMe : null))

const revision = ref(0)
function onHeaderFollow() {
  // 보고 있는 팔로워 목록에는 내가 들어오거나 빠지므로 다시 받는다.
  if (parseProfileQuery(route.query).tab === 'followers') revision.value += 1
  member.refresh()
}
</script>

<template>
  <AsyncContent
    :status="status"
    :data="profile"
    :error="error"
    loading-message="프로필을 불러오는 중입니다…"
    @retry="member.load"
  >
    <div class="profile-page">
      <ProfileSummary :profile="profile" title-id="member-title">
        <template #meta>
          <p class="muted">가입일 {{ profile.joinedAt }}</p>
        </template>
        <p v-if="profile.isMe" class="profile-links"><RouterLink :to="{ name: 'profile' }">내 프로필 관리</RouterLink></p>
        <FollowButton
          v-else-if="authenticated"
          :api="api"
          :member-id="profile.memberId"
          :nickname="profile.nickname"
          :following="profile.isFollowing"
          @changed="onHeaderFollow"
        />
        <p v-else class="profile-links profile-links--primary"><RouterLink :to="{ name: 'login' }">로그인하고 팔로우</RouterLink></p>
      </ProfileSummary>
      <ApiErrorState v-if="refreshError" :error="refreshError" @retry="member.refresh" />
      <ProfileTabPanel
        :api="api"
        :member-id="memberId"
        :tabs="PUBLIC_TABS"
        :counts="{ followers: profile.followerCount, followings: profile.followingCount }"
        :authenticated="authenticated"
        :own="profile.isMe"
        :revision="revision"
        @follow-changed="member.refresh"
      />
    </div>
  </AsyncContent>
</template>
