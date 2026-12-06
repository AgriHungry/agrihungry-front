<script setup>
import { computed, watch } from 'vue'
import { RouterLink } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { usePageList } from '@/composables/usePageList'
import { CATEGORY_LABELS, formatPostDateTime } from '@/features/posts/postContract'
import { PROFILE_POSTS_SIZE } from '@/features/profile/profileContract'

/** 작성글(M-8)·좋아요한 글(M-9) 페이지 번호 목록. 페이지는 주소 query가 기준이라 부모가 넘기고 이동을 요청받는다. */
const props = defineProps({
  fetchPage: { type: Function, required: true },
  page: { type: Number, required: true },
  emptyTitle: { type: String, required: true },
  showAuthor: { type: Boolean, default: false },
})
const emit = defineEmits(['navigate'])

const pager = usePageList((params) => props.fetchPage(params), {
  size: PROFILE_POSTS_SIZE,
  initialPage: props.page,
})
const { status, data, error, nav } = pager
watch(
  () => props.page,
  (next) => pager.goTo(next),
)

const beyond = computed(() => nav.value.outOfRange && (data.value?.totalElements ?? 0) > 0)
const showPager = computed(
  () => (status.value === 'success' || status.value === 'empty') && (data.value?.totalPages ?? 0) > 0,
)
</script>

<template>
  <div>
    <p v-if="data && showPager" class="muted" aria-live="polite">
      총 {{ data.totalElements }}건 · {{ nav.page }} / {{ nav.lastPage }}페이지
    </p>
    <AsyncContent
      :status="status"
      :data="data"
      :error="error"
      loading-message="글을 불러오는 중입니다…"
      :empty-title="beyond ? '이 페이지에는 글이 없습니다' : emptyTitle"
      @retry="pager.retry"
    >
      <template #default="{ data: result }">
        <ul class="post-list">
          <!-- 게시판 목록과 같은 카드: 카드 전체가 누르는 영역이고 링크는 제목 하나다(작성자 이름은 글자로만 보인다). -->
          <li v-for="post in result.content" :key="post.postId" class="post-card">
            <p class="post-card__badges">
              <span class="post-badge" :data-category="post.category">{{ CATEGORY_LABELS[post.category] }}</span>
              <span v-if="post.item" class="post-badge post-badge--item">#{{ post.item.name }}</span>
            </p>
            <RouterLink class="post-card__title" :to="{ name: 'post-detail', params: { postId: post.postId } }">
              {{ post.title }}
            </RouterLink>
            <p v-if="post.excerpt" class="post-card__excerpt">{{ post.excerpt }}</p>
            <div class="post-card__foot">
              <p class="post-card__byline">
                <span v-if="showAuthor" class="post-card__author">
                  {{ post.author.withdrawn || !post.author.memberId ? '탈퇴한 회원' : post.author.nickname }}
                </span>
                <span>{{ formatPostDateTime(post.createdAt) }}</span>
              </p>
              <p class="post-card__stats">
                조회 {{ post.viewCount }} · 좋아요 {{ post.likeCount }} · 댓글 {{ post.commentCount }}
              </p>
            </div>
          </li>
        </ul>
      </template>
      <template #empty-actions>
        <button v-if="beyond" type="button" class="button button--secondary" @click="emit('navigate', nav.lastPage)">
          마지막 페이지로 이동
        </button>
      </template>
    </AsyncContent>
    <nav v-if="showPager" class="toolbar board-pager" aria-label="페이지 이동">
      <button type="button" class="button button--secondary" :disabled="!nav.canFirst" @click="emit('navigate', 1)">
        처음
      </button>
      <button
        type="button"
        class="button button--secondary"
        :disabled="!nav.canPrev"
        @click="emit('navigate', nav.prevPage)"
      >
        이전
      </button>
      <span aria-current="page">{{ nav.page }} / {{ nav.lastPage }}</span>
      <button
        type="button"
        class="button button--secondary"
        :disabled="!nav.canNext"
        @click="emit('navigate', nav.nextPage)"
      >
        다음
      </button>
      <button
        type="button"
        class="button button--secondary"
        :disabled="!nav.canLast"
        @click="emit('navigate', nav.lastPage)"
      >
        마지막
      </button>
    </nav>
  </div>
</template>
