<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { formatListDate } from '@/features/posts/listDate'
import { CATEGORY_LABELS, formatPostDateTime } from '@/features/posts/postContract'

/**
 * 게시글 미리보기 카드 (P-1: 가격 화면 size=2, 홈 size=4 중 모바일은 2개).
 * linkDetail(실제 API 소스)이면 제목을 상세 화면(SCRUM-31)에 연결한다.
 * 가격 개발 mock의 표본 글은 게시판 mock에 없는 postId라 연결하지 않는다.
 * 분류·품목 태그, 사진 첨부, 조회 수는 응답에 있을 때만 보인다 (SCRUM-99).
 * writeLink를 주면 글이 없을 때 제목·"아직 글이 없습니다"·글쓰기 버튼을 한 카드에 둔다(SCRUM-166). 이때는 카드 밖 제목 줄과 더보기 링크를 그리지 않는다.
 */
const props = defineProps({
  /** 'home'이면 홈의 최근 글 모양(v5.1)이다 */
  layout: { type: String, default: null },
  title: { type: String, required: true },
  state: { type: Object, required: true },
  emptyTitle: { type: String, default: '아직 글이 없습니다' },
  linkDetail: { type: Boolean, default: false },
  moreLabel: { type: String, default: '게시판으로 이동' },
  /** { to, label } */
  writeLink: { type: Object, default: null },
})
const writeOnly = computed(() => props.state.status === 'empty' && props.writeLink !== null)
const categoryLabel = (category) => (Object.hasOwn(CATEGORY_LABELS, category) ? CATEGORY_LABELS[category] : null)
const emit = defineEmits(['retry'])

/** post-detail 라우트가 받는 postId(1 이상 정수, 15자리 이하)인지 */
const hasDetail = (postId) => Number.isSafeInteger(postId) && postId > 0 && postId < 1e15
</script>

<template>
  <section class="post-preview" :class="['price-section', { 'post-preview--write': writeOnly, 'post-preview--home': layout === 'home' }]" :aria-label="title">
    <div v-if="!writeOnly" class="price-section__head">
      <h2 class="section-title">{{ title }}</h2>
      <RouterLink to="/board">{{ moreLabel }}</RouterLink>
    </div>
    <!-- 글쓰기 안내만 둘 때도 같은 영역을 써서 "다시 시도" 뒤의 초점 복구가 유지되게 한다. -->
    <AsyncContent
      :status="writeOnly ? 'success' : state.status"
      :data="state.data"
      :error="state.error"
      :empty-title="emptyTitle"
      error-title="글을 불러오지 못했습니다"
      @retry="emit('retry')"
    >
      <template #loading>
        <SkeletonBlock variant="posts" :count="2" label="글을 불러오는 중입니다…" />
      </template>
      <template #default="{ data: posts }">
        <div v-if="writeOnly" class="post-empty">
          <h2 class="section-title">{{ title }}</h2>
          <p class="post-empty__text">{{ emptyTitle }}</p>
          <RouterLink :to="writeLink.to" class="post-empty__write">{{ writeLink.label }}</RouterLink>
        </div>
        <template v-else>
          <ul class="post-cards">
            <li v-for="post in posts" :key="post.postId" class="post-card">
              <div v-if="categoryLabel(post.category) || post.item || post.thumbnailUrl" class="post-card__top">
                <p class="post-card__badges">
                  <span v-if="categoryLabel(post.category)" class="post-badge" :data-category="post.category">{{ categoryLabel(post.category) }}</span>
                  <span v-if="post.item" class="post-badge post-badge--item">#{{ post.item.name }}</span>
                </p>
                <img v-if="post.thumbnailUrl" class="post-card__photo" :src="post.thumbnailUrl" alt="사진 첨부" loading="lazy" />
              </div>
              <p class="post-card__title">
                <RouterLink v-if="linkDetail && hasDetail(post.postId)" :to="{ name: 'post-detail', params: { postId: post.postId } }">
                  {{ post.title }}
                </RouterLink>
                <template v-else>{{ post.title }}</template>
              </p>
              <p v-if="post.excerpt" class="post-card__excerpt">{{ post.excerpt }}</p>
              <p class="post-card__meta">
                <span class="post-card__by"><span class="post-card__author">{{ post.author?.withdrawn ? '탈퇴한 회원' : post.author?.nickname }}</span> <time :datetime="post.createdAt" :title="formatPostDateTime(post.createdAt)">{{ formatListDate(post.createdAt) }}</time></span> <span class="post-card__stats"><span v-if="Number.isInteger(post.viewCount)">조회 {{ post.viewCount }}</span> <span>좋아요 {{ post.likeCount ?? 0 }}</span> <span>댓글 {{ post.commentCount ?? 0 }}</span></span>
              </p>
            </li>
          </ul>
          <p v-if="!linkDetail" class="muted price-note">개발용 표본 글은 상세 화면이 없습니다.</p>
        </template>
      </template>
    </AsyncContent>
  </section>
</template>
