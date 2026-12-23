<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import PostPager from '@/components/board/PostPager.vue'
import PostRows from '@/components/board/PostRows.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useListResults } from '@/composables/useListResults'
import { useWriteButtonStop } from '@/composables/useWriteButtonStop'
import {
  CATEGORY_LABELS,
  POST_CATEGORIES,
  POST_SORTS,
  SORT_LABELS,
  parseListQuery,
  toListQuery,
} from '@/features/posts/postContract'
import { loadPostSource, takePostFlash } from '@/features/posts/postSource'
import { vSegSlider } from '@/features/ui/segmentSlider'

/**
 * C 게시판 목록 (P-1). 필터·정렬·페이지는 주소 query가 기준이다 (/board?category=PEST&itemId=1&sort=..&page=2).
 * 주소가 바뀌면 그 값으로 다시 요청하고, 상세 링크에 같은 query를 넘겨 목록 복귀 시 필터를 유지한다.
 * 검색은 검색 화면(/search)이 맡는다. 예전 `?keyword=` 주소는 라우터가 넘긴다(features/search/searchRoutes.js).
 * 다시 불러오는 동안에는 이전 목록을 두고, 첫 진입만 스켈레톤을 쓴다 (SCRUM-132, composables/useListResults.js).
 */
const route = useRoute()
const router = useRouter()

const source = shallowRef(null)
const sourceState = ref('loading') // loading | ready | unavailable
const flash = ref(takePostFlash())

const filters = computed(() => ({ ...parseListQuery(route.query), keyword: null }))
const listQuery = computed(() => toListQuery(filters.value))
const hasFilter = computed(() => Boolean(filters.value.category || filters.value.itemId))

const items = ref([])
const itemsFailed = ref(false)

const { view, held, refreshing, nav, load, retry } = useListResults({ scope: 'board', source, filters })

// 같은 화면에서 query만 바뀌면 다시 불러온다. 다른 화면으로 떠나는 중에는 요청하지 않는다.
watch(
  () => JSON.stringify(filters.value),
  () => {
    if (route.name !== 'board') return
    flash.value = null // 삭제 안내는 도착한 그 목록의 것이다
    load()
  },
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

// 주소에 선택을 쓸 때는 맨 위로 튀지 않는다(keepScroll). 쪽을 넘기면 새 목록이 온 뒤에 위로 올린다.
let toTop = false
function go(patch) {
  router.push({ query: toListQuery({ ...filters.value, page: 1, ...patch }), state: { keepScroll: true } })
}
function goPage(page) {
  toTop = true
  go({ page })
}
watch(held, (waiting) => {
  if (waiting || !toTop) return
  toTop = false
  globalThis.window?.scrollTo?.(0, 0)
})

// 767px 이하: 글쓰기 버튼이 쪽 이동 줄 위에서 멈춘다(SCRUM-171).
const board = ref(null)
const writeStop = useWriteButtonStop(board)

// v-model(select)은 옵션이 늦게 채워져도 선택값을 다시 맞춘다 (품목 목록은 I-1 응답 뒤에 생김).
const itemFilter = computed({ get: () => filters.value.itemId, set: (itemId) => go({ itemId }) })
const sortFilter = computed({ get: () => filters.value.sort, set: (sort) => go({ sort }) })
function clearFilters() {
  router.push({ query: toListQuery({ sort: filters.value.sort, page: 1 }) })
}

const itemName = (itemId) => items.value.find((i) => i.itemId === itemId)?.name ?? `품목 ${itemId}`
const outOfRange = computed(() => nav.value.outOfRange && (view.value.data?.totalElements ?? 0) > 0)
const emptyTitle = computed(() => {
  if (outOfRange.value) return '이 페이지에는 글이 없습니다'
  return hasFilter.value ? '찾으시는 게시글이 없어요' : '아직 등록된 글이 없습니다'
})
// 시안 E3: 조건에 맞는 글이 없을 때만 다음 행동을 알려 준다.
const emptyDescription = computed(() =>
  hasFilter.value && !outOfRange.value ? '선택한 품목·분류를 풀어 보세요.' : undefined,
)
const showPager = computed(
  () => (view.value.status === 'success' || view.value.status === 'empty') && (view.value.data?.totalPages ?? 0) > 0,
)
</script>

<template>
  <section
    ref="board"
    class="board"
    :class="{ 'board--write-stop': writeStop !== null }"
    :style="writeStop === null ? undefined : { '--write-stop': `${writeStop}px` }"
    aria-labelledby="board-title"
  >
    <div class="board-head">
      <h1 id="board-title" class="page-title">게시판</h1>
      <RouterLink v-if="sourceState !== 'unavailable'" class="button board-write" :to="{ name: 'post-new', query: listQuery }">
        <UiIcon name="pen" :size="18" :stroke="2" />
        <span>글쓰기</span>
      </RouterLink>
    </div>

    <p v-if="flash" class="notice notice--result" role="status">{{ flash }}</p>

    <EmptyState
      v-if="sourceState === 'unavailable'"
      title="게시판은 아직 연결되지 않았습니다"
      description="실제 게시글 API 연결은 준비 중입니다."
    >
      <RouterLink to="/" class="button button--secondary">홈으로 이동</RouterLink>
    </EmptyState>

    <template v-else>
      <div class="list-card board-filter">
        <div v-seg-slider class="seg board-categories" role="group" aria-label="카테고리">
          <button
            type="button"
            class="seg__item"
            :class="{ 'is-active': !filters.category }"
            :aria-pressed="!filters.category"
            @click="go({ category: null })"
          >
            전체
          </button>
          <button
            v-for="c in POST_CATEGORIES"
            :key="c"
            type="button"
            class="seg__item"
            :class="{ 'is-active': filters.category === c }"
            :aria-pressed="filters.category === c"
            @click="go({ category: c })"
          >
            {{ CATEGORY_LABELS[c] }}
          </button>
        </div>
        <label class="pick pick--item">
          <span class="visually-hidden">품목</span>
          <select v-model="itemFilter" :disabled="itemsFailed">
            <option :value="null">전체 품목</option>
            <option v-if="filters.itemId && !items.some((i) => i.itemId === filters.itemId)" :value="filters.itemId">
              {{ itemName(filters.itemId) }}
            </option>
            <option v-for="i in items" :key="i.itemId" :value="i.itemId">{{ i.name }}</option>
          </select>
        </label>
        <label class="pick pick--sort">
          <span class="visually-hidden">정렬</span>
          <select v-model="sortFilter">
            <option v-for="s in POST_SORTS" :key="s" :value="s">{{ SORT_LABELS[s] }}</option>
          </select>
        </label>
        <p class="board-count" aria-live="polite">
          <template v-if="view.data && showPager">총 {{ view.data.totalElements }}건</template>
        </p>
        <p v-if="itemsFailed" class="field-hint board-filter__hint">품목 목록을 불러오지 못해 품목 필터를 쓸 수 없습니다.</p>
      </div>

      <div class="list-card board-list held" :class="{ 'is-refreshing': refreshing }" :aria-busy="held">
        <AsyncContent
          :status="view.status"
          :data="view.data"
          :error="view.error"
          :empty-title="emptyTitle"
          :empty-description="emptyDescription"
          :empty-search="Boolean(emptyDescription)"
          error-title="글을 불러오지 못했습니다"
          @retry="retry"
        >
          <template #loading>
            <SkeletonBlock variant="post-rows" label="글을 불러오는 중입니다…" :count="5" />
          </template>
          <template #default="{ data: page }">
            <PostRows :posts="page.content" :query="listQuery" />
          </template>
          <template #empty-actions>
            <button v-if="outOfRange" type="button" class="button button--secondary" @click="goPage(nav.lastPage)">
              마지막 페이지로 이동
            </button>
            <button v-else-if="hasFilter" type="button" class="button" @click="clearFilters">조건 지우기</button>
          </template>
        </AsyncContent>
        <PostPager v-if="showPager" :nav="nav" @go="goPage" />
      </div>

      <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
    </template>
  </section>
</template>
