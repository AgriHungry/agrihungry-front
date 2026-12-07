<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import { usePageList } from '@/composables/usePageList'
import {
  CATEGORY_LABELS,
  POST_CATEGORIES,
  POST_LIST_SIZE,
  POST_SORTS,
  SORT_LABELS,
  formatPostDateTime,
  parseListQuery,
  toListQuery,
} from '@/features/posts/postContract'
import { loadPostSource, takePostFlash } from '@/features/posts/postSource'
import { BOARD_SEARCH_HASH } from '@/features/posts/boardSearch'

/**
 * C 게시판 목록 (P-1). 필터·정렬·페이지는 주소 query가 기준이다 (/board?category=PEST&itemId=1&keyword=..&sort=..&page=2).
 * 주소가 바뀌면 그 값으로 다시 요청하고, 상세 링크에 같은 query를 넘겨 목록 복귀 시 필터를 유지한다.
 */
const route = useRoute()
const router = useRouter()

const source = shallowRef(null)
const sourceState = ref('loading') // loading | ready | unavailable
const flash = ref(takePostFlash())

const filters = computed(() => parseListQuery(route.query))
const listQuery = computed(() => toListQuery(filters.value))
const hasFilter = computed(() => Boolean(filters.value.category || filters.value.itemId || filters.value.keyword))

const keywordInput = ref(filters.value.keyword ?? '')
const items = ref([])
const itemsFailed = ref(false)

const pager = usePageList(
  ({ page, size, signal }) => source.value.api.list({ filters: { ...filters.value, page }, size, signal }),
  { size: POST_LIST_SIZE, immediate: false },
)
const { status, data, error, nav } = pager

function load() {
  if (sourceState.value === 'ready') pager.goTo(filters.value.page)
}

// 같은 화면에서 query만 바뀌면 다시 불러온다. 다른 화면으로 떠나는 중에는 요청하지 않는다.
watch(
  () => JSON.stringify(filters.value),
  () => {
    if (route.name !== 'board') return
    keywordInput.value = filters.value.keyword ?? ''
    load()
  },
)

// 헤더의 "글 검색"으로 온 경우(SCRUM-98): 입력이 그려진 뒤 초점을 두고 hash를 지운다. 필터(query)는 그대로다.
const searchInput = ref(null)
watch(
  [() => route.hash, searchInput],
  ([hash, input]) => {
    if (route.name !== 'board' || hash !== BOARD_SEARCH_HASH || !input) return
    input.focus()
    router.replace({ query: route.query, hash: '' })
  },
  { flush: 'post' },
)

onMounted(async () => {
  const loaded = await loadPostSource()
  if (!loaded) {
    sourceState.value = 'unavailable'
    return
  }
  source.value = loaded
  sourceState.value = 'ready'
  load()
  try {
    items.value = await loaded.api.getItems()
  } catch {
    itemsFailed.value = true // 품목 필터만 비활성. 목록은 계속 쓸 수 있다.
  }
})

function apply(patch) {
  router.push({ query: toListQuery({ ...filters.value, page: 1, ...patch }) })
}
function goPage(page) {
  router.push({ query: toListQuery({ ...filters.value, page }) })
}
// v-model(select)은 옵션이 늦게 채워져도 선택값을 다시 맞춘다 (품목 목록은 I-1 응답 뒤에 생김).
const itemFilter = computed({
  get: () => filters.value.itemId,
  set: (itemId) => apply({ itemId }),
})
const sortFilter = computed({
  get: () => filters.value.sort,
  set: (sort) => apply({ sort }),
})
// 767px 이하의 품목 칩(시안 C1): 정렬과 한 줄에 들어가는 3종까지만 칩이고, 더 많거나 목록에 없는 품목이 선택돼 있으면 select를 쓴다.
const ITEM_CHIP_MAX = 3
const useItemChips = computed(
  () =>
    items.value.length > 0 &&
    items.value.length <= ITEM_CHIP_MAX &&
    (!filters.value.itemId || items.value.some((i) => i.itemId === filters.value.itemId)),
)
function onSearch() {
  apply({ keyword: keywordInput.value })
}
function clearFilters() {
  keywordInput.value = ''
  router.push({ query: toListQuery({ sort: filters.value.sort, page: 1 }) })
}

const itemName = (itemId) => items.value.find((i) => i.itemId === itemId)?.name ?? `품목 ${itemId}`
const emptyTitle = computed(() => {
  if (nav.value.outOfRange && (data.value?.totalElements ?? 0) > 0) return '이 페이지에는 글이 없습니다'
  return hasFilter.value ? '찾으시는 게시글이 없어요' : '아직 등록된 글이 없습니다'
})
// 시안 E3: 조건에 맞는 글이 없을 때만 다음 행동을 알려 준다.
const emptyDescription = computed(() =>
  hasFilter.value && !(nav.value.outOfRange && (data.value?.totalElements ?? 0) > 0)
    ? '다른 단어로 찾아보시거나 선택한 품목·분류를 풀어 보세요.'
    : undefined,
)
const showPager = computed(
  () => (status.value === 'success' || status.value === 'empty') && (data.value?.totalPages ?? 0) > 0,
)
</script>

<template>
  <section class="board" aria-labelledby="board-title">
    <div class="board-head">
      <h1 id="board-title" class="page-title">게시판</h1>
      <RouterLink v-if="sourceState === 'ready'" class="button board-write" :to="{ name: 'post-new', query: listQuery }">
        글쓰기
      </RouterLink>
    </div>

    <p v-if="flash" class="notice" role="status">{{ flash }}</p>

    <LoadingState v-if="sourceState === 'loading'" message="게시판을 준비하는 중입니다…" />
    <EmptyState
      v-else-if="sourceState === 'unavailable'"
      title="게시판은 아직 연결되지 않았습니다"
      description="실제 게시글 API 연결은 준비 중입니다."
    >
      <RouterLink to="/" class="button button--secondary">홈으로 이동</RouterLink>
    </EmptyState>

    <template v-else>
      <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>

      <!-- 시안 C1: 모바일은 검색 → 카테고리·품목·정렬 → 글 목록 순서, 1200px 이상은 왼쪽 필터 + 오른쪽 검색·목록. -->
      <div class="board-layout">
        <form class="board-search" role="search" aria-label="게시글 검색" @submit.prevent="onSearch">
          <label class="board-search__keyword">
            <span class="visually-hidden">검색어 (제목·본문)</span>
            <input
              ref="searchInput"
              v-model="keywordInput"
              class="input"
              type="search"
              name="keyword"
              autocomplete="off"
              placeholder="제목이나 내용으로 글 찾기"
            />
          </label>
          <button type="submit" class="button board-search__submit">검색</button>
          <button v-if="hasFilter" type="button" class="button button--secondary board-search__clear" @click="clearFilters">
            조건 지우기
          </button>
        </form>

        <div class="board-side">
          <div class="board-side__block">
            <p class="board-side__title" aria-hidden="true">카테고리</p>
            <div class="chip-list board-categories" role="group" aria-label="카테고리">
              <button
                type="button"
                class="chip"
                :class="{ 'is-active': !filters.category }"
                :aria-pressed="!filters.category"
                @click="apply({ category: null })"
              >
                전체
              </button>
              <button
                v-for="c in POST_CATEGORIES"
                :key="c"
                type="button"
                class="chip"
                :class="{ 'is-active': filters.category === c }"
                :aria-pressed="filters.category === c"
                @click="apply({ category: c })"
              >
                {{ CATEGORY_LABELS[c] }}
              </button>
            </div>
          </div>
          <div class="board-side__block board-selects" :class="{ 'board-selects--chips': useItemChips }">
            <div v-if="useItemChips" class="board-items" role="group" aria-label="품목">
              <button
                type="button"
                class="chip"
                :class="{ 'is-active': !filters.itemId }"
                :aria-pressed="!filters.itemId"
                @click="apply({ itemId: null })"
              >
                품목 전체
              </button>
              <button
                v-for="i in items"
                :key="i.itemId"
                type="button"
                class="chip"
                :class="{ 'is-active': filters.itemId === i.itemId }"
                :aria-pressed="filters.itemId === i.itemId"
                @click="apply({ itemId: i.itemId })"
              >
                #{{ i.name }}
              </button>
            </div>
            <label class="board-selects__item">
              <span class="board-selects__name">품목</span>
              <select v-model="itemFilter" class="input" :disabled="itemsFailed">
                <option :value="null">전체 품목</option>
                <option
                  v-if="filters.itemId && !items.some((i) => i.itemId === filters.itemId)"
                  :value="filters.itemId"
                >
                  {{ itemName(filters.itemId) }}
                </option>
                <option v-for="i in items" :key="i.itemId" :value="i.itemId">{{ i.name }}</option>
              </select>
            </label>
            <label class="board-selects__sort">
              <span class="board-selects__name">정렬</span>
              <select v-model="sortFilter" class="input">
                <option v-for="s in POST_SORTS" :key="s" :value="s">{{ SORT_LABELS[s] }}</option>
              </select>
            </label>
            <p v-if="itemsFailed" class="field-hint">품목 목록을 불러오지 못해 품목 필터를 쓸 수 없습니다.</p>
          </div>
        </div>

        <div class="board-results">
          <p v-if="data && showPager" class="board-count" aria-live="polite">
            총 {{ data.totalElements }}건 · {{ nav.page }} / {{ nav.lastPage }}페이지
          </p>

          <AsyncContent
            :status="status"
            :data="data"
            :error="error"
            loading-message="글을 불러오는 중입니다…"
            :empty-title="emptyTitle"
            :empty-description="emptyDescription"
            :empty-search="Boolean(emptyDescription)"
            error-title="글을 불러오지 못했습니다"
            @retry="pager.retry"
          >
            <template #default="{ data: page }">
              <ul class="post-list">
                <!-- 카드 전체가 누르는 영역: 링크는 제목 하나이고, 늘려 둔 ::after가 카드를 덮는다. 읽히는 이름은 글 제목 그대로다. -->
                <li v-for="post in page.content" :key="post.postId" class="post-card">
                  <div class="post-card__top">
                    <p class="post-card__badges">
                      <span class="post-badge" :data-category="post.category">{{ CATEGORY_LABELS[post.category] }}</span>
                      <span v-if="post.item" class="post-badge post-badge--item">#{{ post.item.name }}</span>
                    </p>
                    <span v-if="post.thumbnailUrl" class="post-card__photo">사진 첨부</span>
                  </div>
                  <RouterLink
                    class="post-card__title"
                    :to="{ name: 'post-detail', params: { postId: post.postId }, query: listQuery }"
                  >
                    {{ post.title }}
                  </RouterLink>
                  <p v-if="post.excerpt" class="post-card__excerpt">{{ post.excerpt }}</p>
                  <div class="post-card__foot">
                    <p class="post-card__byline">
                      <span class="post-card__author">{{ post.author.withdrawn ? '탈퇴한 회원' : post.author.nickname }}</span>
                      <span>{{ formatPostDateTime(post.createdAt) }}</span>
                      <span v-if="post.edited">(수정됨)</span>
                    </p>
                    <p class="post-card__stats">
                      조회 {{ post.viewCount }} · 좋아요 {{ post.likeCount }} · 댓글 {{ post.commentCount }}
                    </p>
                  </div>
                </li>
              </ul>
            </template>
            <template #empty-actions>
              <button
                v-if="nav.outOfRange && (data?.totalElements ?? 0) > 0"
                type="button"
                class="button button--secondary"
                @click="goPage(nav.lastPage)"
              >
                마지막 페이지로 이동
              </button>
              <button v-else-if="hasFilter" type="button" class="button" @click="clearFilters">조건 지우기</button>
            </template>
          </AsyncContent>

          <nav v-if="showPager" class="toolbar board-pager" aria-label="페이지 이동">
            <button type="button" class="button button--secondary" :disabled="!nav.canFirst" @click="goPage(1)">처음</button>
            <button type="button" class="button button--secondary" :disabled="!nav.canPrev" @click="goPage(nav.prevPage)">
              이전
            </button>
            <span aria-current="page">{{ nav.page }} / {{ nav.lastPage }}</span>
            <button type="button" class="button button--secondary" :disabled="!nav.canNext" @click="goPage(nav.nextPage)">
              다음
            </button>
            <button type="button" class="button button--secondary" :disabled="!nav.canLast" @click="goPage(nav.lastPage)">
              마지막
            </button>
          </nav>
        </div>
      </div>
    </template>
  </section>
</template>
