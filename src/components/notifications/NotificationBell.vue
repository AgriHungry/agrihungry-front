<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { badgeText, bellLabel } from '@/features/notifications/notificationModel'
import { useNotificationStore } from '@/stores/notification'

/**
 * 주요 메뉴의 알림 항목: 종 아이콘 (E1). 767px 이하 하단 탭·768px 이상 상단 메뉴 어디서나 App.vue의 같은 한 곳에서만 그린다.
 * 이 컴포넌트는 보여 주기만 하며 구독·요청을 만들지 않는다(미읽음 수 조회·SSE는 앱 전역 알림 저장소(Pinia, src/stores/notification.js)가 한 번만 한다). 로그인 상태에서만 미읽음 수(N-2)를 배지로 보여 준다.
 * 비로그인·확인 전·오류 상태에서는 배지 없이 알림 화면 링크만 남긴다.
 */
const notifications = useNotificationStore()
const count = computed(() => (notifications.active && notifications.unread.count !== null ? notifications.unread.count : 0))
const badge = computed(() => badgeText(count.value))
const label = computed(() => bellLabel(count.value))
</script>

<template>
  <RouterLink to="/notifications" class="nav-link tab-link bell-link" exact-active-class="is-active" :aria-label="label" data-testid="notification-bell">
    <svg class="nav-icon bell-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <path
        d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"
        fill="currentColor"
      />
    </svg>
    <span class="nav-text bell-text" aria-hidden="true">알림</span>
    <span v-if="badge" class="bell-badge" aria-hidden="true" data-testid="notification-badge">{{ badge }}</span>
  </RouterLink>
</template>
