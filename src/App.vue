<script setup>
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { computed, defineAsyncComponent, nextTick, ref } from 'vue'
import { RouterLink, RouterView, START_LOCATION, useRouter } from 'vue-router'
import { authSession, useAuthState } from '@/auth/appSession'
import SessionNotice from '@/components/common/SessionNotice.vue'
import NotificationBell from '@/components/notifications/NotificationBell.vue'

const DevFooter = __AGRIHUNGRY_DEV_SERVER__ ? defineAsyncComponent(() => import('@/components/dev/DevFooter.vue')) : null
const router = useRouter()
const mainRef = ref(null)
const announcement = ref('')

const auth = useAuthState()

// 주요 메뉴 5개(홈·가격·게시판·프로필·알림)는 시안 v2와 같은 이름·순서다. 알림은 NotificationBell이 마지막에 그린다.
// 같은 <nav> 하나를 CSS로 767px 이하에서는 화면 아래 고정 탭, 768px 이상에서는 상단 메뉴로 보인다(컴포넌트를 두 번 그리지 않는다).
// 로그인 상태면 상단 오른쪽에 로그인·회원가입 대신 로그아웃을 보여준다.
const baseNavItems = [
  { to: '/', label: '홈', icon: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10' },
  { to: '/prices', label: '가격', icon: 'M3 3v18h18M19 9l-5 5-4-4-3 3' },
  { to: '/board', label: '게시판', icon: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' },
  { to: '/profile', label: '프로필', icon: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' },
]
const guestNavItems = [
  { to: '/login', label: '로그인' },
  { to: '/signup', label: '회원가입' },
]
const guestItems = computed(() => (auth.value.status === 'authenticated' ? [] : guestNavItems))

// 로그아웃 성공 시 버튼이 사라지므로 포커스를 본문으로 옮긴다 (안내는 SessionNotice가 알린다).
async function onLogout() {
  const result = await authSession.logout().catch(() => null)
  if (result?.ok) {
    await nextTick()
    mainRef.value?.focus()
  }
}

// 다른 화면(path)으로 이동하면 본문으로 포커스를 옮기고 스크린리더에 페이지 이름을 알린다.
// 최초 진입과 query/hash만 바뀌는 이동(예: mock 시나리오 전환)에서는 포커스를 옮기지 않는다.
router.afterEach(async (to, from, failure) => {
  if (failure || from === START_LOCATION || to.path === from.path) return
  announcement.value = `${to.meta.title ?? 'agrimate'} 화면으로 이동했습니다.`
  await nextTick()
  mainRef.value?.focus()
})
</script>

<template>
  <a class="skip-link" href="#main-content">본문 바로가기</a>

  <header class="app-header">
    <div class="container header-inner">
      <!-- 브랜드 링크 이름은 "agrimate 들녘"으로 이어서 읽힌다(사이의 공백은 일반 글줄 안의 띄어쓰기). -->
      <RouterLink to="/" class="brand"><span class="brand-text"><span class="brand-name">agrimate</span> <span class="brand-sub">들녘</span></span></RouterLink>
      <nav class="main-nav" aria-label="주요 메뉴">
        <ul class="nav-list">
          <li v-for="item in baseNavItems" :key="item.to">
            <RouterLink :to="item.to" class="nav-link tab-link" exact-active-class="is-active">
              <svg class="nav-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
                <path :d="item.icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="nav-text">{{ item.label }}</span>
            </RouterLink>
          </li>
          <!-- 알림: 종 아이콘 + 미읽음 수 (SCRUM-50 / E1). 화면에 하나만 둔다. -->
          <li><NotificationBell /></li>
        </ul>
      </nav>
      <nav class="account-nav" aria-label="계정">
        <ul class="nav-list">
          <li v-for="item in guestItems" :key="item.to">
            <RouterLink :to="item.to" class="nav-link" exact-active-class="is-active">
              {{ item.label }}
            </RouterLink>
          </li>
          <li v-if="auth.status === 'authenticated'">
            <button type="button" class="nav-link nav-button" :disabled="auth.busy === 'logging-out'" @click="onLogout">
              {{ auth.busy === 'logging-out' ? '로그아웃 중…' : '로그아웃' }}
            </button>
          </li>
        </ul>
      </nav>
    </div>
  </header>

  <div class="container"><SessionNotice /></div>

  <main id="main-content" ref="mainRef" class="container app-main" tabindex="-1">
    <RouterView />
  </main>

  <!-- 개발 진단 푸터와 개발용 상태 확인 링크는 개발 서버에서만 보인다. 빌드에서는 __AGRIHUNGRY_DEV_SERVER__가 false로 치환돼 이 컴포넌트 코드가 번들에서 빠진다. -->
  <DevFooter v-if="DevFooter" />

  <p class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</p>
</template>
