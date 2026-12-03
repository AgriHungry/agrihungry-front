<script setup>
import { RouterLink } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'

/**
 * 게시글 미리보기 카드 2개 (P-1 size=2).
 * linkDetail(실제 API 소스)이면 제목을 상세 화면(SCRUM-31)에 연결한다.
 * 가격 개발 mock의 표본 글은 게시판 mock에 없는 postId라 연결하지 않는다.
 */
defineProps({
  title: { type: String, required: true },
  state: { type: Object, required: true },
  emptyTitle: { type: String, default: '아직 글이 없습니다' },
  linkDetail: { type: Boolean, default: false },
})
const emit = defineEmits(['retry'])

/** post-detail 라우트가 받는 postId(1 이상 정수, 15자리 이하)인지 */
const hasDetail = (postId) => Number.isSafeInteger(postId) && postId > 0 && postId < 1e15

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
            <p class="post-card__title">
              <RouterLink v-if="linkDetail && hasDetail(post.postId)" :to="{ name: 'post-detail', params: { postId: post.postId } }">
                {{ post.title }}
              </RouterLink>
              <template v-else>{{ post.title }}</template>
            </p>
            <p v-if="post.excerpt" class="post-card__excerpt">{{ post.excerpt }}</p>
            <p class="post-card__stats">
              좋아요 {{ post.likeCount ?? 0 }} · 댓글 {{ post.commentCount ?? 0 }}
            </p>
          </li>
        </ul>
        <p v-if="!linkDetail" class="muted price-note">개발용 표본 글은 상세 화면이 없습니다.</p>
      </template>
    </AsyncContent>
  </section>
</template>
