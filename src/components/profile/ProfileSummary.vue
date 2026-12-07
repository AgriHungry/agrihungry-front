<script setup>
import { RouterLink } from 'vue-router'
import { toProfileQuery } from '@/features/profile/profileContract'

/** M-1·M-7 공통 머리 영역. 공개 응답에도 있는 필드만 표시한다(본인 전용 값은 slot으로). */
defineProps({
  profile: { type: Object, required: true },
  titleId: { type: String, required: true },
})
</script>

<template>
  <div class="panel profile-summary">
    <div class="profile-head">
      <img v-if="profile.profileImageUrl" class="avatar" :src="profile.profileImageUrl" alt="" />
      <span v-else class="avatar avatar--empty" aria-hidden="true">{{ [...profile.nickname][0] }}</span>
      <div class="profile-head__text">
        <h2 :id="titleId" class="page-title">{{ profile.nickname }}</h2>
        <p v-if="profile.bio" class="profile-bio">{{ profile.bio }}</p>
        <p v-else class="muted">자기소개가 없습니다.</p>
        <slot name="meta" />
      </div>
    </div>
    <dl class="profile-stats">
      <div>
        <dt>작성 글</dt>
        <dd><RouterLink :to="{ query: toProfileQuery('posts') }">{{ profile.postCount }}</RouterLink></dd>
      </div>
      <div>
        <dt>받은 좋아요</dt>
        <dd>{{ profile.receivedLikeCount }}</dd>
      </div>
    </dl>
    <!-- 시안 D1·D2: 팔로잉·팔로워는 숫자 칸이 아니라 목록(아래 탭)을 여는 버튼이다. -->
    <p class="profile-follows">
      <RouterLink :to="{ query: toProfileQuery('followings') }">
        팔로잉 {{ profile.followingCount }}명 <span aria-hidden="true">›</span>
      </RouterLink>
      <RouterLink :to="{ query: toProfileQuery('followers') }">
        팔로워 {{ profile.followerCount }}명 <span aria-hidden="true">›</span>
      </RouterLink>
    </p>
    <slot />
  </div>
</template>
