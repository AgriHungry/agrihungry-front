<script setup>
import { reactive } from 'vue'
import { RouterLink } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import { formatListDate } from '@/features/posts/listDate'
import { CATEGORY_LABELS, formatPostDateTime } from '@/features/posts/postContract'

/**
 * 글 목록의 줄 (v5.1 게시판·검색 결과가 함께 쓴다, SCRUM-132). 값은 P-1 응답에 있는 것만 보인다.
 * 사진은 thumbnailUrl이 있을 때만 그린다. P-1에는 장수가 없어 시안의 장수 표시는 두지 않는다.
 * 카드 전체가 누르는 영역이다: 링크는 제목 하나이고, 늘려 둔 ::after가 줄을 덮는다. 읽히는 이름은 글 제목 그대로다.
 */
defineProps({
  posts: { type: Array, required: true },
  /** 상세 주소에 넘길 목록 query (돌아올 때 조건 유지) */
  query: { type: Object, default: () => ({}) },
})

const broken = reactive(new Set()) // 불러오지 못한 사진은 빈 사진 자리로 둔다
</script>

<template>
  <ul class="post-list post-rows">
    <li v-for="post in posts" :key="post.postId" class="post-card" :class="{ 'has-photo': post.thumbnailUrl }">
      <p class="post-card__badges">
        <span class="post-badge" :data-category="post.category">{{ CATEGORY_LABELS[post.category] }}</span>
        <span v-if="post.item" class="post-badge post-badge--item">#{{ post.item.name }}</span>
      </p>
      <RouterLink class="post-card__title" :to="{ name: 'post-detail', params: { postId: post.postId }, query }">
        {{ post.title }}
      </RouterLink>
      <p class="post-card__excerpt">{{ post.excerpt }}</p>
      <template v-if="post.thumbnailUrl">
        <span v-if="broken.has(post.thumbnailUrl)" class="post-card__photo post-card__photo--broken">
          <UiIcon name="image" :size="20" />
          <span class="visually-hidden">사진 첨부</span>
        </span>
        <img
          v-else
          class="post-card__photo"
          :src="post.thumbnailUrl"
          alt="사진 첨부"
          loading="lazy"
          @error="broken.add(post.thumbnailUrl)"
        />
      </template>
      <!-- 글 정보 줄 (SCRUM-155): 왼쪽 "이름 시간"(8px), 오른쪽 끝 "조회 좋아요 댓글"(서로 12px). 간격은 글자가 아니라 CSS 여백이다. -->
      <p class="post-card__foot">
        <span class="post-card__by"><span class="post-card__author">{{ post.author.withdrawn ? '탈퇴한 회원' : post.author.nickname }}</span> <time :datetime="post.createdAt" :title="formatPostDateTime(post.createdAt)">{{ formatListDate(post.createdAt) }}</time><span v-if="post.edited"> (수정됨)</span></span> <span class="post-card__stats"><span>조회 {{ post.viewCount }}</span> <span>좋아요 {{ post.likeCount }}</span> <span>댓글 {{ post.commentCount }}</span></span>
      </p>
    </li>
  </ul>
</template>
