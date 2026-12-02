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
        <h1 :id="titleId" class="page-title">{{ profile.nickname }}</h1>
        <p v-if="profile.bio" class="profile-bio">{{ profile.bio }}</p>
        <p v-else class="muted">자기소개가 없습니다.</p>
        <slot name="meta" />
      </div>
    </div>
    <dl class="profile-stats">
      <div>
        <dt>작성글</dt>
        <dd><RouterLink :to="{ query: toProfileQuery('posts') }">{{ profile.postCount }}</RouterLink></dd>
      </div>
      <div>
        <dt>받은 좋아요</dt>
        <dd>{{ profile.receivedLikeCount }}</dd>
      </div>
      <div>
        <dt>팔로워</dt>
        <dd><RouterLink :to="{ query: toProfileQuery('followers') }">{{ profile.followerCount }}</RouterLink></dd>
      </div>
      <div>
        <dt>팔로잉</dt>
        <dd><RouterLink :to="{ query: toProfileQuery('followings') }">{{ profile.followingCount }}</RouterLink></dd>
      </div>
    </dl>
    <slot />
  </div>
</template>
