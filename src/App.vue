<script setup>
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, START_LOCATION, useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import LoadingState from '@/components/common/LoadingState.vue'
import SessionNotice from '@/components/common/SessionNotice.vue'
import { guardWaiting } from '@/router/guardStatus'
import { hasPendingResult, hasUnsavedInput } from '@/router/unsavedInput'
import AccountMenu from '@/components/account/AccountMenu.vue'
import { watchHeaderProfile } from '@/features/account/headerProfile'
import { mainNavItems } from '@/features/account/mainNav'
import { useUserStore } from '@/stores/user'
import { useNotificationStore } from '@/stores/notification'
import SiteFooter from '@/components/common/SiteFooter.vue'
import { useSubscriptionStore } from '@/stores/subscription'
import { useScrolled } from '@/composables/useScrolled'
import { createRecentSearches } from '@/features/search/recentSearches'
import { SEARCH_PATH, parseSearchQuery, toSearchQuery } from '@/features/search/searchRoutes'
import { env } from '@/config/env'
import { vSegSlider } from '@/features/ui/segmentSlider'
import { homeHero } from '@/features/home/homeHero'

const DevFooter = __AGRIHUNGRY_DEV_SERVER__ ? defineAsyncComponent(() => import('@/components/dev/DevFooter.vue')) : null
// SCRUM-109: AI 도우미 진입 버튼·PC 패널. 스위치가 꺼져 있으면 그리지 않는다.
const AiEntry = env.aiChat ? defineAsyncComponent(() => import('@/components/ai/AiEntry.vue')) : null
const router = useRouter()
const route = useRoute()
const mainRef = ref(null)
// SCRUM-120: 768px 이상의 고정 헤더는 본문과 겹칠 때만 바탕을 가진다(모양은 base.css).
const scrolled = useScrolled()
const announcement = ref('')

const auth = useAuthStore()

// 주요 메뉴: 홈·가격·게시판·챌린지·프로필. 챌린지는 스위치(VITE_CHALLENGE)가 켜졌을 때만 있다 (SCRUM-113·128). 알림은 주요 메뉴가 아니라 헤더의 종 버튼과 프로필 메뉴에 있다.
// 같은 <nav> 하나를 CSS로 767px 이하에서는 화면 아래 고정 탭, 768px 이상에서는 상단 메뉴로 보인다(컴포넌트를 두 번 그리지 않는다).
// 로그인 상태면 상단 오른쪽에 로그인 대신 프로필 버튼(내 프로필·알림·로그아웃 메뉴)을 보여준다.
const navItems = mainNavItems(env.challenge)
// v5.1 (SCRUM-131): 비로그인 머리는 "로그인"만 둔다. 가입은 로그인 화면의 "회원가입 하기"로 간다.
const guestNavItems = [{ to: '/login', label: '로그인' }]

// 현재 위치: 같은 화면(경로가 정확히 같음)이면 aria-current="page", 그 메뉴의 하위 화면(글 상세·작성, 프로필 하위 등)이면 aria-current="true".
// "page"는 이 링크가 가리키는 바로 그 쪽을 뜻하므로, 하위 화면에서는 "현재 위치가 이 메뉴 안에 있다"를 뜻하는 "true"를 쓴다(WAI-ARIA 1.2 aria-current).
// 두 경우 모두 같은 모양(is-active)으로 보인다. 홈(/)은 정확히 같을 때만 켠다. query·hash 차이는 보지 않는다.
const trimPath = (path) => (path.length > 1 ? path.replace(/\/+$/, '') : path)
function navCurrent(item) {
  const path = trimPath(route.path)
  if (path === item.to) return 'page'
  if (item.home) return null
  return [item.to, ...(item.also ?? [])].some((base) => path.startsWith(`${base}/`)) ? 'true' : null
}
// v5.1 헤더 (SCRUM-128): 767px 이하에서 홈은 초록 머리, 탭 화면은 화면 제목이 있는 흰 머리다. 그 밖의 화면은 브랜드가 있는 흰 머리다.
// 첫 화면으로 가기 전(matched가 비어 있는 START_LOCATION)에는 주소창의 경로로 판단한다: 홈이 아닌 주소로 열 때 초록 머리가 잠깐 비치거나, 홈을 열 때 흰 머리가 잠깐 비치지 않게 한다 (SCRUM-155).
const isHome = computed(() => headerPath.value === '/')
const headerPath = computed(() => trimPath(route.matched.length > 0 || typeof window === 'undefined' ? route.path : window.location.pathname))
// SCRUM-161: 홈 사진 머리가 그려져 있고 헤더가 그 사진 위에 있을 때만 헤더를 투명하게 한다. 사진을 벗어나면 기존 홈 헤더(초록)로 돌아간다. 다른 경로는 그대로다.
const onHero = computed(() => isHome.value && homeHero.active && homeHero.over)
const tabTitle = computed(() => navItems.find((item) => !item.home && item.to === headerPath.value)?.label ?? null)
// 알림 종의 빨간 점: 프로필 메뉴와 같은 저장소 값을 쓴다(여기서 새로 요청하지 않는다).
const notifications = useNotificationStore()
const hasUnread = computed(() => notifications.active && (notifications.unread.count ?? 0) > 0)

// 프로필 버튼의 이미지를 위해 로그인되면 M-1을 한 번 읽는다(사용자 저장소가 중복 요청을 막는다). 서버 렌더링에서는 부르지 않는다.
const user = useUserStore()
onMounted(() => watchHeaderProfile(auth, user))
// SCRUM-130: 계정 메뉴의 구독 진입점은 요금제를 확인한 뒤에 보인다(503이면 없음).
const subscription = env.subscription ? useSubscriptionStore() : null
onMounted(() => subscription?.ensurePlan())
const guestItems = computed(() => (auth.status === 'authenticated' ? [] : guestNavItems))

// 검색 (SCRUM-132). 1199px 이하는 돋보기 링크로 검색 화면에 가고, 1200px 이상은 머리의 검색창에 바로 입력해 Enter로 찾는다.
const onSearch = computed(() => trimPath(route.path) === SEARCH_PATH)
const searchKeyword = computed(() => (onSearch.value ? (parseSearchQuery(route.query).keyword ?? '') : ''))
const headerKeyword = ref(searchKeyword.value)
watch(searchKeyword, (keyword) => (headerKeyword.value = keyword))
const recentSearches = createRecentSearches()
function onHeaderSearch(event) {
  const keyword = parseSearchQuery({ keyword: headerKeyword.value }).keyword
  if (!keyword) return
  recentSearches.add(keyword)
  event?.target?.querySelector?.('input')?.blur()
  const sort = onSearch.value ? parseSearchQuery(route.query).sort : undefined
  router.push({ path: SEARCH_PATH, query: toSearchQuery({ ...parseSearchQuery({ sort }), keyword }) })
}

// 767px 이하의 머리: 상세·작성 등(meta.focused)은 화면의 위 줄이 대신한다. 검색 입력 전도 같다.
// 글 상세(meta.tabBar)와 검색 결과는 머리만 숨기고 하단 탭은 남긴다(v5.1 시안).
const searchResults = computed(() => onSearch.value && searchKeyword.value !== '')
const headerFocused = computed(() => (route.meta.focused && !route.meta.tabBar) || (onSearch.value && !searchResults.value))
const headerBare = computed(() => Boolean(route.meta.focused && route.meta.tabBar) || searchResults.value)

// 로그아웃 성공 시 프로필 버튼이 사라지므로 포커스를 본문으로 옮긴다 (안내는 SessionNotice가 알린다).
// 로그인이 필요한 화면에서는 가드가 로그인 화면으로 옮기고, 아래 afterEach가 포커스와 이동 안내를 맡는다(여기서는 옮기지 않는다).
// 작성 중인 입력·결과 처리 중이라 가드가 옮기지 않는 경우는 그 화면에 머무르므로 여기서 포커스를 옮긴다.
async function onLogout() {
  const leaving = route.meta.requiresAuth === true && !hasUnsavedInput() && !hasPendingResult()
  const result = await auth.logout().catch(() => null)
  if (result?.ok && !leaving) {
    await nextTick()
    mainRef.value?.focus()
  }
}

// 다른 화면(path)으로 이동하면 본문으로 포커스를 옮기고 스크린리더에 페이지 이름을 알린다.
// 최초 진입과 query/hash만 바뀌는 이동(예: mock 시나리오 전환)에서는 포커스를 옮기지 않는다.
// 검색 입력 전으로 온 이동은 알리기만 하고, 포커스는 검색 화면이 입력에 둔다(SearchView).
// preventScroll: 뒤로 가기로 되돌린 스크롤 위치를 포커스가 바꾸지 않는다.
router.afterEach(async (to, from, failure) => {
  if (failure || from === START_LOCATION || to.path === from.path) return
  announcement.value = `${to.meta.title ?? 'Agrimate'} 화면으로 이동했습니다.`
  if (to.path === SEARCH_PATH && !to.query?.keyword) return
  await nextTick()
  mainRef.value?.focus({ preventScroll: true })
})
</script>

<template>
  <a class="skip-link" href="#main-content">본문 바로가기</a>

  <!-- --focused(글 작성·수정, 검색 입력 전, 로그인·가입·비밀번호 찾기·소셜 가입, 회원 프로필·비밀번호 변경·탈퇴): 767px 이하에서는 화면의 위 줄이 헤더·하단 탭을 대신한다 (SCRUM-100·101·103).
       --bare(글 상세, 검색 결과): 위 줄은 화면이 그리고 하단 탭은 남는다 (SCRUM-132). -->
  <header
    class="app-header"
    :class="{
      'app-header--focused': headerFocused,
      'app-header--bare': headerBare,
      'app-header--home': isHome,
      'app-header--hero': onHero,
      'app-header--tab': tabTitle,
      'is-scrolled': scrolled,
    }"
  >
    <div class="container">
      <div class="header-inner">
        <!-- 브랜드 링크 이름은 서비스명 "Agrimate"다. 로고(벼 아이콘)는 장식이라 읽지 않는다(SCRUM-155). -->
        <RouterLink to="/" class="brand"><span class="brand-mark" aria-hidden="true"></span><span class="brand-name">Agrimate</span></RouterLink>
        <!-- 화면의 제목(h1)은 본문에 있으므로 여기 글자는 읽지 않는다. 767px 이하의 탭 화면에서만 보인다. -->
        <span v-if="tabTitle" class="header-title" aria-hidden="true">{{ tabTitle }}</span>
        <nav class="main-nav" aria-label="주요 메뉴">
          <!-- 768px 이상의 현재 위치 밑줄은 메뉴가 바뀌면 미끄러진다(SCRUM-172). 첫 화면이 정해진 뒤에 붙인다. -->
          <ul v-seg-slider.fade="route.matched.length > 0" class="nav-list">
            <li v-for="item in navItems" :key="item.to">
              <RouterLink v-slot="{ href, navigate }" :to="item.to" custom>
                <a :href="href" class="nav-link tab-link" :class="{ 'is-active': navCurrent(item) }" :aria-current="navCurrent(item) ?? undefined" @click="navigate">
                  <svg class="nav-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
                    <path :d="item.icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <span class="nav-text">{{ item.label }}</span>
                </a>
              </RouterLink>
            </li>
          </ul>
        </nav>
        <!-- RouterLink의 기본 aria-current가 붙지 않게 custom으로 그린다(현재 위치 표시는 주요 메뉴 한 곳). -->
        <RouterLink v-slot="{ href, navigate }" :to="SEARCH_PATH" custom>
          <a :href="href" class="header-search" @click="navigate">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
            <!-- 767px 이하·좁은 PC에서는 돋보기만 보이고, 읽히는 이름은 어느 폭에서나 "글 검색"이다. -->
            <span class="header-search__text"><span class="header-search__prefix">글 </span>검색</span>
          </a>
        </RouterLink>
        <form class="header-search-form" role="search" aria-label="글 검색" @submit.prevent="onHeaderSearch">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
            <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
          </svg>
          <input v-model="headerKeyword" type="search" name="keyword" autocomplete="off" enterkeyhint="search" aria-label="글 검색어" placeholder="글 검색" />
        </form>
        <nav class="account-nav" aria-label="계정">
          <ul class="nav-list">
            <li v-for="item in guestItems" :key="item.to">
              <RouterLink :to="item.to" class="nav-link header-login" exact-active-class="is-active">
                {{ item.label }}
              </RouterLink>
            </li>
            <li v-if="auth.status === 'authenticated'">
              <RouterLink v-slot="{ href, navigate }" to="/notifications" custom>
                <a :href="href" class="header-bell" :aria-label="hasUnread ? '알림, 읽지 않은 알림 있음' : '알림'" data-testid="header-bell" @click="navigate">
                  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <span v-if="hasUnread" class="header-bell__dot" aria-hidden="true" data-testid="header-bell-dot"></span>
                </a>
              </RouterLink>
            </li>
            <!-- 프로필 버튼 + 펼침 메뉴(내 프로필·알림·로그아웃). 화면에 하나만 둔다. -->
            <li v-if="auth.status === 'authenticated'"><AccountMenu @logout="onLogout" /></li>
          </ul>
        </nav>
      </div>
    </div>
  </header>

  <!-- 홈에서는 초록 머리와 본문 사이가 아니라 가격 카드 위쪽 안에 둔다(PricePage) (SCRUM-131). -->
  <div v-if="!isHome" class="container"><SessionNotice /></div>

  <main id="main-content" ref="mainRef" class="container app-main" :class="{ 'app-main--home': isHome }" tabindex="-1">
    <!-- SCRUM-90: 보호된 주소로 첫 진입했고 로그인 상태 복원을 기다리는 동안은 화면이 비어 있으므로 확인 중임을 알린다. -->
    <LoadingState v-if="guardWaiting" message="로그인 상태를 확인하는 중입니다…" />
    <RouterView />
  </main>

  <component :is="AiEntry" v-if="AiEntry" />

  <SiteFooter />

  <!-- 개발 진단 푸터와 개발용 상태 확인 링크는 개발 서버에서만 보인다. 빌드에서는 __AGRIHUNGRY_DEV_SERVER__가 false로 치환돼 이 컴포넌트 코드가 번들에서 빠진다. -->
  <DevFooter v-if="DevFooter" />

  <p class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</p>
</template>
