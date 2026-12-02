<script setup>
import { RouterLink } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'

/**
 * 게시글 미리보기 카드 2개 (P-1 size=2).
 * 게시글 상세 화면은 아직 없으므로(SCRUM-31) 카드 자체는 링크가 아니고, 있는 화면(/board)으로만 연결한다.
 */
defineProps({
  title: { type: String, required: true },
  state: { type: Object, required: true },
  emptyTitle: { type: String, default: '아직 글이 없습니다' },
})
const emit = defineEmits(['retry'])

const formatDate = (value) => {
  const ms = Date.parse(value ?? '')
  return Number.isNaN(ms)
    ? ''
    : new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }).format(ms)
}
</script>

<template>
  <section class="price-section" :aria-label="title">
    <div class="price-section__head">
      <h2 class="section-title">{{ title }}</h2>
      <RouterLink to="/board">게시판으로 이동</RouterLink>
    </div>
    <AsyncContent
      :status="state.status"
      :data="state.data"
      :error="state.error"
      loading-message="글을 불러오는 중입니다…"
      :empty-title="emptyTitle"
      error-title="글을 불러오지 못했습니다"
      @retry="emit('retry')"
    >
      <template #default="{ data: posts }">
        <ul class="post-cards">
          <li v-for="post in posts" :key="post.postId" class="post-card">
            <p class="post-card__meta">
              <span v-if="post.item">#{{ post.item.name }}</span>
              <span>{{ post.author?.withdrawn ? '탈퇴한 회원' : post.author?.nickname }}</span>
              <span>{{ formatDate(post.createdAt) }}</span>
            </p>
            <p class="post-card__title">{{ post.title }}</p>
            <p v-if="post.excerpt" class="post-card__excerpt">{{ post.excerpt }}</p>
            <p class="post-card__stats">
              좋아요 {{ post.likeCount ?? 0 }} · 댓글 {{ post.commentCount ?? 0 }}
            </p>
          </li>
        </ul>
        <p class="muted price-note">글 상세 화면은 준비 중입니다.</p>
      </template>
    </AsyncContent>
  </section>
</template>
