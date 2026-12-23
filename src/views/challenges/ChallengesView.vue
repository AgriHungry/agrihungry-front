<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { loginLocation } from '@/auth/routeGuard'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import ChallengeCard from '@/components/challenges/ChallengeCard.vue'
import { usePageList } from '@/composables/usePageList'
import { useWide } from '@/composables/useWide'
import { hasContent, isWaiting, useHeldView } from '@/features/ui/heldView'
import { vSegSlider } from '@/features/ui/segmentSlider'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { LIST_SIZE, STATUS_FILTERS, parseListQuery, tabLabel, toListQuery } from '@/features/challenges/challengeContract'
import { loadChallengeSource, takeChallengeFlash } from '@/features/challenges/challengeSource'
import '@/styles/challenge.css'
import '@/styles/sheet.css'

/**
 * 챌린지 목록 (CH-2·CH-7, v5.1 challenges, SCRUM-133). 탭·상태 필터·페이지는 주소 query가 기준이다
 * (/challenges?tab=mine&status=ONGOING&page=2). 탭 이름의 개수는 각 목록의 totalElements다.
 * 목록은 누구나 보고, 내 챌린지 탭은 로그인한 회원만 쓴다(비로그인은 로그인 안내).
 * "챌린지 만들기"(PC, 모바일은 아래쪽 "챌린지 등록")는 관리자(M-1 role ADMIN)에게만 보인다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const user = useUserStore()

const source = shallowRef(null)
const sourceState = ref('loading') // loading | ready
const flash = ref(takeChallengeFlash())
const counts = ref({ all: null, mine: null })

const view = computed(() => parseListQuery(route.query))
const signedIn = computed(() => auth.isAuthenticated)
const needLogin = computed(() => view.value.tab === 'mine' && !signedIn.value && !auth.isInitializing)
const isAdmin = computed(() => signedIn.value && user.profile?.role === 'ADMIN')

const pager = usePageList(
  ({ page, size, signal }) => {
    const { tab, status } = view.value
    return tab === 'mine' ? source.value.api.listMine({ page, size, signal }) : source.value.api.list({ page, size, status, signal })
  },
  { size: LIST_SIZE, immediate: false },
)
const { status, data, error, nav } = pager

async function loadCounts() {
  if (!source.value) return
  const { api } = source.value
  const [all, mine] = await Promise.allSettled([api.list({ size: 1 }), signedIn.value ? api.listMine({ size: 1 }) : Promise.resolve(null)])
  counts.value = {
    all: all.status === 'fulfilled' ? all.value.totalElements : null,
    mine: mine.status === 'fulfilled' && mine.value ? mine.value.totalElements : null,
  }
}
function load() {
  if (sourceState.value !== 'ready' || needLogin.value) return
  pager.goTo(view.value.page)
}

watch(
  () => JSON.stringify(view.value),
  () => {
    if (route.name !== 'challenges') return
    flash.value = null // 삭제 안내는 도착한 그 목록의 것이다
    load()
  },
)
// 로그인 상태가 바뀌면(다른 탭의 로그인·로그아웃) 내 참여 정보가 달라지므로 다시 읽는다.
watch(
  () => signedIn.value,
  (now) => {
    if (route.name !== 'challenges' || sourceState.value !== 'ready') return
    if (now) user.ensureLoaded()
    load()
    loadCounts()
  },
)
// 현재 목록이 필터 없는 전체·내 목록이면 탭 이름의 개수를 그 응답에 맞춘다.
watch(data, (page) => {
  if (!page) return
  const { tab, status: filter } = view.value
  if (tab === 'mine') counts.value = { ...counts.value, mine: page.totalElements }
  else if (!filter) counts.value = { ...counts.value, all: page.totalElements }
})

onMounted(async () => {
  source.value = await loadChallengeSource()
  await waitForAuthSettled(auth)
  sourceState.value = 'ready'
  if (signedIn.value) user.ensureLoaded()
  load()
  loadCounts()
})

// 탭·상태를 바꿀 때는 보던 자리에 둔다(router/scrollBehavior.js). 쪽 이동은 맨 위로 간다.
function setStatus(value) {
  router.push({ query: toListQuery({ tab: 'all', status: value, page: 1 }), state: { keepScroll: true } })
}
function goPage(page) {
  router.push({ query: toListQuery({ ...view.value, page }) })
}
const tabTo = (tab) => ({ query: toListQuery({ tab }), state: { keepScroll: true } })
const wide = useWide()
// 탭·상태·쪽을 바꿔 다시 불러오는 동안에는 이전 카드를 그대로 둔다(features/ui/heldView.js).
const { view: shown, held, refreshing } = useHeldView(
  () => ({ status: status.value, data: data.value, error: error.value, tab: view.value.tab }),
  { pending: (v) => isWaiting(v.status), drawable: (v) => hasContent(v.status) },
)
const hasFilter = computed(() => view.value.tab === 'all' && view.value.status !== '')
const emptyTitle = computed(() => {
  if (nav.value.outOfRange && (data.value?.totalElements ?? 0) > 0) return '이 페이지에는 챌린지가 없어요'
  if (view.value.tab === 'mine') return '아직 참여한 챌린지가 없어요'
  return hasFilter.value ? '이 상태의 챌린지가 없어요' : '아직 등록된 챌린지가 없어요'
})
const emptyDescription = computed(() => {
  if (nav.value.outOfRange && (data.value?.totalElements ?? 0) > 0) return undefined
  return view.value.tab === 'mine' ? '전체 목록에서 가벼운 농사 습관 챌린지를 골라 시작해 보세요.' : hasFilter.value ? '다른 상태를 골라 보세요.' : undefined
})
const showPager = computed(() => hasContent(shown.value.status) && (shown.value.data?.totalPages ?? 0) > 1)
</script>

<template>
  <section class="page ch-page ch-listpage" aria-labelledby="page-title" data-page="challenges">
    <div class="ch-head">
      <h1 id="page-title" class="page-title">챌린지</h1>
      <p class="ch-lead">기간 안에 하루 한 번 인증하고 목표 횟수를 채워 보세요.</p>
    </div>

    <p v-if="flash" class="notice notice--result" role="status">{{ flash }}</p>
    <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>

    <div class="ch-filter-card">
      <nav v-seg-slider class="ch-tabs" aria-label="챌린지 목록 종류">
        <RouterLink class="ch-tab" :class="{ 'is-active': view.tab === 'all' }" :aria-current="view.tab === 'all' ? 'page' : undefined" :to="tabTo('all')">
          {{ tabLabel('all', null) }}<span v-if="counts.all !== null" class="visually-hidden"> {{ counts.all }}개</span>
        </RouterLink>
        <RouterLink class="ch-tab" :class="{ 'is-active': view.tab === 'mine' }" :aria-current="view.tab === 'mine' ? 'page' : undefined" :to="tabTo('mine')">
          {{ tabLabel('mine', null) }}<span v-if="signedIn && counts.mine !== null" class="visually-hidden"> {{ counts.mine }}개</span>
        </RouterLink>
      </nav>

      <div v-if="view.tab === 'all'" v-seg-slider class="ch-filters" role="group" aria-label="상태로 걸러 보기">
        <button
          v-for="f in STATUS_FILTERS"
          :key="f.value"
          type="button"
          class="ch-chip"
          :class="{ 'is-active': view.status === f.value }"
          :aria-pressed="view.status === f.value"
          @click="setStatus(f.value)"
        >
          {{ f.label }}
        </button>
      </div>

      <RouterLink v-if="isAdmin && wide" class="button ch-filter-card__new" :to="{ name: 'challenge-new' }">
        <UiIcon name="plus" :size="18" :stroke="2" />
        <span>챌린지 만들기</span>
      </RouterLink>
    </div>

    <SkeletonBlock v-if="sourceState === 'loading' || auth.isInitializing" variant="ch-list" label="챌린지를 준비하는 중이에요…" :count="3" />
    <LoginUnconfirmedState v-else-if="needLogin && auth.loginUnconfirmed" />
    <EmptyState v-else-if="needLogin" title="로그인이 필요해요" description="내 챌린지는 로그인한 회원만 볼 수 있어요. 챌린지 안내와 참여자 수는 로그인 없이 전체 목록에서 볼 수 있어요.">
      <RouterLink :to="loginLocation(route.fullPath)" class="button">로그인하러 가기</RouterLink>
      <RouterLink :to="tabTo('all')" class="button button--secondary">전체 챌린지 보기</RouterLink>
    </EmptyState>
    <template v-else>
      <div class="ch-results held" :class="{ 'is-refreshing': refreshing }" :aria-busy="held">
        <AsyncContent
          :status="shown.status"
          :data="shown.data"
          :error="shown.error"
          :empty-title="emptyTitle"
          :empty-description="emptyDescription"
          error-title="챌린지를 불러오지 못했어요"
          @retry="pager.retry"
        >
          <template #loading>
            <SkeletonBlock variant="ch-list" label="챌린지를 불러오는 중이에요…" :count="3" />
          </template>
          <template #default="{ data: page }">
            <ul class="ch-list" :aria-label="shown.tab === 'mine' ? '내 챌린지 목록' : '전체 챌린지 목록'">
              <ChallengeCard v-for="c in page.content" :key="c.challengeId" :challenge="c" :query="toListQuery(view)" />
            </ul>
          </template>
          <template #empty-actions>
            <button v-if="nav.outOfRange && (data?.totalElements ?? 0) > 0" type="button" class="button button--secondary" @click="goPage(nav.lastPage)">마지막 페이지로 이동</button>
            <RouterLink v-else-if="view.tab === 'mine'" class="button" :to="tabTo('all')">전체 챌린지 둘러보기</RouterLink>
            <button v-else-if="hasFilter" type="button" class="button" @click="setStatus('')">전체 보기</button>
          </template>
        </AsyncContent>
      </div>

      <nav v-if="showPager" class="toolbar board-pager" aria-label="페이지 이동">
        <button type="button" class="button button--secondary" :disabled="!nav.canFirst" @click="goPage(1)">처음</button>
        <button type="button" class="button button--secondary" :disabled="!nav.canPrev" @click="goPage(nav.prevPage)">이전</button>
        <span aria-current="page">{{ nav.page }} / {{ nav.lastPage }}</span>
        <button type="button" class="button button--secondary" :disabled="!nav.canNext" @click="goPage(nav.nextPage)">다음</button>
        <button type="button" class="button button--secondary" :disabled="!nav.canLast" @click="goPage(nav.lastPage)">마지막</button>
      </nav>
    </template>
    <RouterLink v-if="isAdmin && !wide" class="button v-button v-button--outline ch-new-bottom" :to="{ name: 'challenge-new' }">챌린지 등록</RouterLink>
  </section>
</template>
