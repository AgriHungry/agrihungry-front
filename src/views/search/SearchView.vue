<script setup>
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PostPager from '@/components/board/PostPager.vue'
import PostRows from '@/components/board/PostRows.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useListResults } from '@/composables/useListResults'
import { POST_SORTS, SORT_LABELS } from '@/features/posts/postContract'
import { loadPostSource } from '@/features/posts/postSource'
import { createRecentSearches } from '@/features/search/recentSearches'
import { parseSearchQuery, toSearchQuery } from '@/features/search/searchRoutes'

/**
 * 검색 (SCRUM-132, v5.1). 새 API 없이 P-1의 keyword 조회를 쓴다. 로그인 없이 쓸 수 있다.
 * 검색어가 없으면 입력 전(최근 검색어), 있으면 결과다. 검색을 실행할 때마다 이력에 쌓아 뒤로 가면 앞 상태로 돌아간다.
 * 767px 이하·1199px 이하는 이 화면의 검색 줄을, 1200px 이상은 상단 검색창(App.vue)을 쓴다.
 */
const route = useRoute()
const router = useRouter()

const source = shallowRef(null)
const sourceState = ref('loading') // loading | ready | unavailable

const filters = computed(() => parseSearchQuery(route.query))
const keyword = computed(() => filters.value.keyword)
const listQuery = computed(() => toSearchQuery(filters.value))

const { view, held, refreshing, nav, load, retry } = useListResults({ scope: 'search', source, filters })

const store = createRecentSearches()
const recent = ref(store.list())
const input = ref(filters.value.keyword ?? '')
const field = ref(null)

watch(
  () => JSON.stringify(filters.value),
  () => {
    if (route.name !== 'search') return
    input.value = filters.value.keyword ?? ''
    recent.value = store.list() // 상단 검색창(PC)에서 저장한 말까지 다시 읽는다
    if (keyword.value) load()
    else nextTick(() => field.value?.focus?.())
  },
)

onMounted(async () => {
  // 입력 전 화면은 바로 입력할 수 있게 초점을 둔다. 검색 줄이 숨은 폭(1200px 이상)에서는 본문으로 옮긴다.
  if (!keyword.value) {
    await nextTick()
    field.value?.focus?.()
    const active = globalThis.document?.activeElement
    if (active !== field.value) globalThis.document?.getElementById('main-content')?.focus()
  }
  const loaded = await loadPostSource()
  if (!loaded) {
    sourceState.value = 'unavailable'
    return
  }
  source.value = loaded
  sourceState.value = 'ready'
  if (keyword.value) load()
})

function search(word) {
  const next = parseSearchQuery({ keyword: word }).keyword
  if (!next) {
    field.value?.focus?.()
    return
  }
  recent.value = store.add(next)
  input.value = next
  field.value?.blur?.() // 화면 키보드를 내린다
  if (next === keyword.value) return load()
  router.push({ name: 'search', query: toSearchQuery({ ...filters.value, keyword: next, page: 1 }), state: { keepScroll: true } })
}
function clearInput() {
  input.value = ''
  field.value?.focus?.()
}
function goBack() {
  if (router.options.history.state?.back) router.back()
  else router.push('/')
}
const removeRecent = (word) => (recent.value = store.remove(word))
const clearRecent = () => (recent.value = store.clear())

let toTop = false
function go(patch) {
  router.push({ name: 'search', query: toSearchQuery({ ...filters.value, page: 1, ...patch }), state: { keepScroll: true } })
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
const sortFilter = computed({ get: () => filters.value.sort, set: (sort) => go({ sort }) })

/** 화면에 그린 결과의 검색어·건수. 새 응답이 오기 전에는 이전 검색어와 건수를 함께 둔다. */
const shownKeyword = computed(() => view.value.filters.keyword ?? keyword.value)
const total = computed(() => (view.value.status === 'success' || view.value.status === 'empty' ? view.value.data?.totalElements : null))
const outOfRange = computed(() => nav.value.outOfRange && (view.value.data?.totalElements ?? 0) > 0)
const showPager = computed(
  () => (view.value.status === 'success' || view.value.status === 'empty') && (view.value.data?.totalPages ?? 0) > 0,
)
</script>

<template>
  <section class="search" :class="{ 'search--results': keyword }" aria-labelledby="search-title">
    <h1 id="search-title" class="page-title search__title">
      {{ keyword ? `‘${shownKeyword}’ 검색 결과` : '검색' }}
    </h1>

    <form class="search-bar" role="search" aria-label="게시글 검색" @submit.prevent="search(input)">
      <button type="button" class="search-bar__back" @click="goBack">
        <UiIcon name="back" :stroke="2" /><span class="visually-hidden">뒤로</span>
      </button>
      <div class="search-bar__box">
        <UiIcon name="search" :size="20" :stroke="1.9" />
        <input
          ref="field"
          v-model="input"
          type="search"
          name="keyword"
          autocomplete="off"
          enterkeyhint="search"
          aria-label="검색어 (제목·본문)"
          placeholder="제목·본문 검색"
        />
        <button v-if="input" type="button" class="search-bar__clear" @click="clearInput">
          <span class="search-bar__dot"><UiIcon name="close" :size="10" :stroke="2.8" /></span>
          <span class="visually-hidden">검색어 지우기</span>
        </button>
      </div>
    </form>

    <EmptyState v-if="sourceState === 'unavailable'" title="게시판은 아직 연결되지 않았습니다" description="실제 게시글 API 연결은 준비 중입니다." />

    <template v-else-if="!keyword">
      <div class="list-card recent">
        <template v-if="recent.length">
          <div class="recent__head">
            <h2>최근 검색어</h2>
            <button type="button" class="recent__clear" @click="clearRecent">전체 지우기</button>
          </div>
          <ul class="recent__list">
            <li v-for="word in recent" :key="word">
              <button type="button" class="recent__word" @click="search(word)">
                <UiIcon name="clock" :size="18" /><span>{{ word }}</span>
              </button>
              <button type="button" class="recent__remove" :aria-label="`${word} 최근 검색어에서 지우기`" @click="removeRecent(word)">
                <UiIcon name="close" :size="16" :stroke="2" />
              </button>
            </li>
          </ul>
        </template>
        <p v-else class="recent__none">최근 검색어가 없어요. 제목이나 내용의 낱말로 글을 찾아보세요.</p>
      </div>
      <p class="recent__note">최근 검색어는 이 기기에만 저장돼요.</p>
    </template>

    <template v-else>
      <div class="search-head">
        <p class="search-head__count" role="status">
          <template v-if="total !== null"><span class="search-head__label">검색 결과 </span>{{ total }}건</template>
        </p>
        <p class="search-head__where">제목과 본문에서 찾았어요</p>
        <label class="pick pick--sort">
          <span class="visually-hidden">정렬</span>
          <select v-model="sortFilter">
            <option v-for="s in POST_SORTS" :key="s" :value="s">{{ SORT_LABELS[s] }}</option>
          </select>
        </label>
      </div>

      <div class="list-card search-list held" :class="{ 'is-refreshing': refreshing }" :aria-busy="held">
        <AsyncContent
          :status="view.status"
          :data="view.data"
          :error="view.error"
          :empty-title="outOfRange ? '이 페이지에는 글이 없습니다' : '검색 결과가 없어요'"
          :empty-description="outOfRange ? undefined : '다른 낱말로 다시 찾아보세요.'"
          empty-search
          error-title="글을 불러오지 못했습니다"
          @retry="retry"
        >
          <template #loading>
            <SkeletonBlock variant="post-rows" label="검색하는 중입니다…" :count="3" />
          </template>
          <template #default="{ data: page }">
            <PostRows :posts="page.content" :query="listQuery" />
          </template>
          <template #empty-actions>
            <button v-if="outOfRange" type="button" class="button button--secondary" @click="goPage(nav.lastPage)">
              마지막 페이지로 이동
            </button>
          </template>
        </AsyncContent>
        <PostPager v-if="showPager" :nav="nav" @go="goPage" />
      </div>

      <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
    </template>
  </section>
</template>
