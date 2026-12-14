<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { env } from '@/config/env'
import { accountButtonLabel, accountMenuItems, avatarSrc, nextMenuIndex } from '@/features/account/accountMenu'
import { badgeText } from '@/features/notifications/notificationModel'
import { subscriptionEntry } from '@/features/subscription/subscriptionContract'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notification'
import { useSubscriptionStore } from '@/stores/subscription'
import { useUserStore } from '@/stores/user'

/**
 * 헤더의 프로필 버튼과 펼침 메뉴 (SCRUM-113). 로그인 상태에서만 App.vue가 그린다.
 * 보여 주기만 하며 구독·요청을 만들지 않는다: 읽지 않은 알림 수(알림 저장소)와 프로필 이미지(사용자 저장소)는
 * 앱 전역 저장소가 한 번만 받는다(프로필 이미지 읽기는 App.vue가 headerProfile.js로 시작한다).
 * 로그아웃은 직접 하지 않고 'logout'을 알린다(포커스·안내 처리는 App.vue의 onLogout).
 *
 * WAI-ARIA 메뉴 버튼 패턴: 버튼(aria-haspopup="menu"·aria-expanded)이 role="menu" 목록을 연다.
 * 열면 첫 항목에 포커스, 위·아래 화살표·Home·End로 이동, Esc는 닫고 버튼으로 돌아간다. 바깥 클릭·항목 선택·화면 이동·Tab으로 벗어나면 닫는다.
 */
const emit = defineEmits(['logout'])
const auth = useAuthStore()
const notifications = useNotificationStore()
const user = useUserStore()
const route = useRoute()

const rootRef = ref(null)
const buttonRef = ref(null)
const menuRef = ref(null)
const open = ref(false)

const unread = computed(() => (notifications.active && notifications.unread.count !== null ? notifications.unread.count : 0))
const badge = computed(() => badgeText(unread.value))
const label = computed(() => accountButtonLabel(unread.value))
// SCRUM-130: 요금제 확인은 App.vue가 시작한다. 여기서는 저장소 값만 읽는다.
const plans = env.subscription ? useSubscriptionStore() : null
const items = computed(() =>
  accountMenuItems({
    unread: unread.value,
    loggingOut: auth.busy === 'logging-out',
    watch: env.shipmentWatch,
    subscription: plans
      ? subscriptionEntry({ enabled: true, planStatus: plans.planStatus, status: plans.mine?.status, tier: plans.mine?.tier ?? user.profile?.tier })
      : null,
  }),
)

// 이미지를 못 읽으면(주소가 깨졌거나 막힘) 그 주소만 건너뛰고 기본 아이콘을 보인다. 이미지가 바뀌면 다시 시도한다.
const failedUrl = ref(null)
const imageUrl = computed(() => {
  const url = avatarSrc(user.profile)
  return url && url !== failedUrl.value ? url : null
})

const entries = () => [...(menuRef.value?.querySelectorAll('[role="menuitem"]:not([disabled])') ?? [])]

async function openMenu() {
  open.value = true
  await nextTick()
  entries()[0]?.focus()
}
function closeMenu({ restoreFocus = false } = {}) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) buttonRef.value?.focus()
}
function toggle() {
  if (open.value) closeMenu()
  else openMenu()
}

function onMenuKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeMenu({ restoreFocus: true })
    return
  }
  const list = entries()
  const next = nextMenuIndex(event.key, list.indexOf(document.activeElement), list.length)
  if (next === null) return
  event.preventDefault()
  list[next]?.focus()
}
// 버튼에서 아래 화살표로도 열 수 있다. 열린 채 Esc는 버튼에서도 닫는다.
function onButtonKeydown(event) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) openMenu()
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    closeMenu({ restoreFocus: true })
  }
}
// Tab으로 메뉴 밖으로 나가면 닫는다.
function onFocusOut(event) {
  if (open.value && event.relatedTarget && !rootRef.value?.contains(event.relatedTarget)) closeMenu()
}
function onSelect() {
  closeMenu({ restoreFocus: true })
}
function onLogout() {
  closeMenu({ restoreFocus: true })
  emit('logout')
}

function onDocumentPointerDown(event) {
  if (open.value && !rootRef.value?.contains(event.target)) closeMenu()
}
watch(open, (isOpen) => {
  if (isOpen) document.addEventListener('pointerdown', onDocumentPointerDown)
  else document.removeEventListener('pointerdown', onDocumentPointerDown)
})
onBeforeUnmount(() => document.removeEventListener('pointerdown', onDocumentPointerDown))
// 다른 화면으로 이동하면 닫는다(포커스는 App.vue가 본문으로 옮긴다).
watch(() => route.fullPath, () => closeMenu())
</script>

<template>
  <div ref="rootRef" class="account-menu" data-testid="account-menu" @focusout="onFocusOut">
    <button
      ref="buttonRef"
      type="button"
      class="account-menu__button"
      aria-haspopup="menu"
      :aria-expanded="open ? 'true' : 'false'"
      aria-controls="account-menu-list"
      :aria-label="label"
      data-testid="account-menu-button"
      @click="toggle"
      @keydown="onButtonKeydown"
    >
      <img v-if="imageUrl" class="account-menu__image" :src="imageUrl" alt="" data-testid="account-menu-image" @error="failedUrl = imageUrl" />
      <svg v-else class="account-menu__icon" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false" data-testid="account-menu-icon">
        <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span v-if="badge" class="account-badge" aria-hidden="true" data-testid="notification-badge">{{ badge }}</span>
    </button>
    <ul v-if="open" id="account-menu-list" ref="menuRef" class="account-menu__list" role="menu" aria-label="내 메뉴" @keydown="onMenuKeydown">
      <li v-for="item in items" :key="item.key" role="none">
        <RouterLink v-if="item.to" v-slot="{ href, navigate }" :to="item.to" custom>
          <a :href="href" class="account-menu__item" role="menuitem" tabindex="-1" @click="onSelect(), navigate($event)">
            <span>{{ item.label }}</span>
            <span v-if="item.hint" class="account-menu__hint">{{ item.hint }}</span>
          </a>
        </RouterLink>
        <button v-else type="button" class="account-menu__item" role="menuitem" tabindex="-1" :disabled="item.disabled" @click="onLogout">
          {{ item.label }}
        </button>
      </li>
    </ul>
  </div>
</template>
