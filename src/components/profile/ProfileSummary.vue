<script setup>
import { RouterLink } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import { toProfileQuery } from '@/features/profile/profileContract'

/** M-1·M-7 공통 요약 카드 (v5.1). 공개 응답에도 있는 필드만 표시한다(본인 전용 값은 slot으로).
 * 팔로잉·팔로워 수는 숫자만 보이고(SCRUM-155), 링크의 읽히는 이름에 "명"이 남는다. */
defineProps({
  profile: { type: Object, required: true },
  titleId: { type: String, required: true },
})
const tabLink = (tab) => ({ query: toProfileQuery(tab), state: { keepScroll: true } })
</script>

<template>
  <div class="panel profile-summary">
    <div class="profile-head">
      <img v-if="profile.profileImageUrl" class="avatar" :src="profile.profileImageUrl" alt="" />
      <span v-else class="avatar avatar--empty" aria-hidden="true"><UiIcon name="user" :size="36" /></span>
      <div class="profile-head__text">
        <div class="profile-head__title">
          <h2 :id="titleId" class="page-title">{{ profile.nickname }}</h2>
          <slot name="action" />
        </div>
        <slot name="badge" />
        <slot name="meta" />
      </div>
    </div>
    <p v-if="profile.bio" class="profile-bio">{{ profile.bio }}</p>
    <p v-else class="profile-bio profile-bio--empty">자기소개가 없습니다.</p>
    <!-- 숫자 칸 네 개. 작성 글·팔로잉·팔로워는 누르면 아래 목록을 연다. -->
    <dl class="profile-stats">
      <div>
        <dt>작성 글</dt>
        <dd><RouterLink :to="tabLink('posts')">{{ profile.postCount }}</RouterLink></dd>
      </div>
      <div>
        <dt>받은 좋아요</dt>
        <dd>{{ profile.receivedLikeCount }}</dd>
      </div>
      <div>
        <dt>팔로잉</dt>
        <dd><RouterLink :to="tabLink('followings')" :aria-label="`팔로잉 ${profile.followingCount}명`">{{ profile.followingCount }}</RouterLink></dd>
      </div>
      <div>
        <dt>팔로워</dt>
        <dd><RouterLink :to="tabLink('followers')" :aria-label="`팔로워 ${profile.followerCount}명`">{{ profile.followerCount }}</RouterLink></dd>
      </div>
    </dl>
    <slot />
  </div>
</template>
