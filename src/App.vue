<script setup>
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { computed, defineAsyncComponent, nextTick, onMounted, ref } from 'vue'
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
import { useSubscriptionStore } from '@/stores/subscription'
import { useScrolled } from '@/composables/useScrolled'
import { BOARD_PATH, BOARD_SEARCH_HASH } from '@/features/posts/boardSearch'
import { env } from '@/config/env'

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

// 주요 메뉴: 홈·가격·게시판·프로필, 챌린지 스위치(VITE_CHALLENGE)가 켜지면 다섯 번째에 챌린지 (SCRUM-113). 알림은 주요 메뉴가 아니라 헤더 프로필 메뉴에 있다.
// 같은 <nav> 하나를 CSS로 767px 이하에서는 화면 아래 고정 탭, 768px 이상에서는 상단 메뉴로 보인다(컴포넌트를 두 번 그리지 않는다).
// 로그인 상태면 상단 오른쪽에 로그인·회원가입 대신 프로필 버튼(내 프로필·알림·로그아웃 메뉴)을 보여준다.
const navItems = mainNavItems(env.challenge)
const guestNavItems = [
  { to: '/login', label: '로그인' },
  { to: '/signup', label: '회원가입' },
]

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
// 프로필 버튼의 이미지를 위해 로그인되면 M-1을 한 번 읽는다(사용자 저장소가 중복 요청을 막는다). 서버 렌더링에서는 부르지 않는다.
const user = useUserStore()
onMounted(() => watchHeaderProfile(auth, user))
// EXP-subscription: 계정 메뉴의 구독 진입점은 요금제를 확인한 뒤에 보인다(503이면 없음).
const subscription = env.subscription ? useSubscriptionStore() : null
onMounted(() => subscription?.ensurePlan())
const guestItems = computed(() => (auth.status === 'authenticated' ? [] : guestNavItems))

// "글 검색"은 새 검색 기능이 아니라 게시판의 검색어 입력으로 가는 링크다 (SCRUM-98). 이미 게시판 목록이면 지금 필터를 유지한다.
const searchTo = computed(() => ({
  path: BOARD_PATH,
  query: trimPath(route.path) === BOARD_PATH ? route.query : {},
  hash: BOARD_SEARCH_HASH,
}))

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
// "글 검색"으로 온 이동은 알리기만 하고, 포커스는 게시판이 검색어 입력에 둔다(입력은 게시판 준비 뒤에 생긴다).
router.afterEach(async (to, from, failure) => {
  if (failure || from === START_LOCATION || to.path === from.path) return
  announcement.value = `${to.meta.title ?? 'agrimate'} 화면으로 이동했습니다.`
  if (to.path === BOARD_PATH && to.hash === BOARD_SEARCH_HASH) return
  await nextTick()
  mainRef.value?.focus()
})
</script>

<template>
  <a class="skip-link" href="#main-content">본문 바로가기</a>

  <!-- meta.focused(글 상세·작성·수정, 로그인·가입·비밀번호 찾기·소셜 가입, 회원 프로필·비밀번호 변경·탈퇴): 767px 이하에서는 화면의 위 줄("← 뒤로")이 헤더·하단 탭을 대신한다 (SCRUM-100·101·103). -->
  <header class="app-header" :class="{ 'app-header--focused': route.meta.focused, 'is-scrolled': scrolled }">
    <div class="container">
      <div class="header-inner">
        <!-- 브랜드 링크 이름은 "agrimate 들녘"으로 이어서 읽힌다(사이의 공백은 일반 글줄 안의 띄어쓰기). 로고 마크 글자는 CSS 장식이다. -->
        <RouterLink to="/" class="brand"><span class="brand-mark" aria-hidden="true"></span><span class="brand-text"><span class="brand-name">agrimate</span> <span class="brand-sub">들녘</span></span></RouterLink>
        <nav class="main-nav" aria-label="주요 메뉴">
          <ul class="nav-list">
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
        <RouterLink v-slot="{ href, navigate }" :to="searchTo" custom>
          <a :href="href" class="header-search" @click="navigate">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
            <!-- 767px 이하의 보이는 글자는 "검색"이고, 읽히는 이름은 어느 폭에서나 "글 검색"이다. -->
            <span class="header-search__text"><span class="header-search__prefix">글 </span>검색</span>
          </a>
        </RouterLink>
        <nav class="account-nav" aria-label="계정">
          <ul class="nav-list">
            <li v-for="item in guestItems" :key="item.to">
              <RouterLink :to="item.to" class="nav-link" :class="item.to === '/login' ? 'header-login' : 'header-signup'" exact-active-class="is-active">
                {{ item.label }}
              </RouterLink>
            </li>
            <!-- 프로필 버튼 + 펼침 메뉴(내 프로필·알림·로그아웃). 화면에 하나만 둔다. -->
            <li v-if="auth.status === 'authenticated'"><AccountMenu @logout="onLogout" /></li>
          </ul>
        </nav>
      </div>
    </div>
  </header>

  <div class="container"><SessionNotice /></div>

  <main id="main-content" ref="mainRef" class="container app-main" tabindex="-1">
    <!-- SCRUM-90: 보호된 주소로 첫 진입했고 로그인 상태 복원을 기다리는 동안은 화면이 비어 있으므로 확인 중임을 알린다. -->
    <LoadingState v-if="guardWaiting" message="로그인 상태를 확인하는 중입니다…" />
    <RouterView />
  </main>

  <component :is="AiEntry" v-if="AiEntry" />

  <!-- 개발 진단 푸터와 개발용 상태 확인 링크는 개발 서버에서만 보인다. 빌드에서는 __AGRIHUNGRY_DEV_SERVER__가 false로 치환돼 이 컴포넌트 코드가 번들에서 빠진다. -->
  <DevFooter v-if="DevFooter" />

  <p class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</p>
</template>
