<script setup>
import { nextTick, ref } from 'vue'
import { RouterLink, RouterView, START_LOCATION, useRouter } from 'vue-router'
import { env, isMockEnabled, mockEntryPath } from '@/config/env'

const router = useRouter()
const mainRef = ref(null)
const announcement = ref('')

const navItems = [
  { to: '/', label: '홈' },
  { to: '/prices', label: '가격' },
  { to: '/board', label: '게시판' },
  { to: '/notifications', label: '알림' },
  { to: '/profile', label: '프로필' },
  { to: '/login', label: '로그인' },
  { to: '/signup', label: '회원가입' },
]

// 다른 화면(path)으로 이동하면 본문으로 포커스를 옮기고 스크린리더에 페이지 이름을 알린다.
// 최초 진입과 query/hash만 바뀌는 이동(예: mock 시나리오 전환)에서는 포커스를 옮기지 않는다.
router.afterEach(async (to, from, failure) => {
  if (failure || from === START_LOCATION || to.path === from.path) return
  announcement.value = `${to.meta.title ?? 'AgriHungry'} 화면으로 이동했습니다.`
  await nextTick()
  mainRef.value?.focus()
})
</script>

<template>
  <a class="skip-link" href="#main-content">본문 바로가기</a>

  <header class="app-header">
    <div class="container header-inner">
      <RouterLink to="/" class="brand">AgriHungry</RouterLink>
      <nav aria-label="주요 메뉴">
        <ul class="nav-list">
          <li v-for="item in navItems" :key="item.to">
            <RouterLink :to="item.to" class="nav-link" exact-active-class="is-active">
              {{ item.label }}
            </RouterLink>
          </li>
          <li v-if="mockEntryPath">
            <RouterLink
              :to="mockEntryPath"
              class="nav-link nav-link--dev"
              exact-active-class="is-active"
            >
              DEV 상태 확인
            </RouterLink>
          </li>
        </ul>
      </nav>
    </div>
  </header>

  <main id="main-content" ref="mainRef" class="container app-main" tabindex="-1">
    <RouterView />
  </main>

  <footer class="app-footer">
    <div class="container footer-inner">
      <span>API 기본 경로: <code data-testid="env-api-base">{{ env.apiBaseUrl }}</code></span>
      <span>모드: <code data-testid="env-mode">{{ env.mode }}</code></span>
      <span>
        mock: <code data-testid="env-mock">{{ isMockEnabled ? 'on' : 'off' }}</code>
        <template v-if="!env.isDevServer"> (빌드 결과물에서는 항상 off)</template>
      </span>
    </div>
  </footer>

  <p class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</p>
</template>
