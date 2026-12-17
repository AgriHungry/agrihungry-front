<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { isLoginUnconfirmed } from '@/auth/session'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import PageBar from '@/components/common/PageBar.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { describeApiError } from '@/api/errorPresentation'
import { useNotificationStore } from '@/stores/notification'
import {
  TYPE_LABELS,
  formatNotificationTime,
  resolveNotificationLink,
} from '@/features/notifications/notificationModel'
import { formatListDate } from '@/features/posts/listDate'
import { setPostFlash, takePostFlash } from '@/features/posts/postSource'

/**
 * E1 알림 목록 (N-1 커서 목록, N-2 미읽음 수, N-3 단건 읽음, N-4 전체 읽음).
 * 실시간 신호(N-5 SSE)는 연결하지 않는다. 화면 진입·읽음 처리 때 N-1·N-2를 다시 조회한다.
 */
const router = useRouter()
const auth = useAuthStore()
const store = useNotificationStore()

onMounted(() => store.openList())
onBeforeUnmount(() => store.closeList())

const unreadCount = computed(() => store.unread.count)
const showBadge = computed(() => auth.status === 'authenticated' && store.active && (unreadCount.value ?? 0) > 0)
const readAllPending = computed(() => store.readAllState.status === 'pending')
const canReadAll = computed(
  () => !readAllPending.value && (store.hasUnreadLoaded || (unreadCount.value ?? 0) > 0),
)
const moreErrorInfo = computed(() =>
  store.moreStatus === 'error' && store.listError ? describeApiError(store.listError) : null,
)

const rows = computed(() =>
  store.items.map((item) => ({
    item,
    link: resolveNotificationLink(item),
    pending: store.pendingIds.has(item.notificationId),
    // 읽음이 된 항목에는 이전 읽음 실패 안내를 보이지 않는다(없는 알림 안내는 유지).
    error: ((err) => (err && item.read && err.kind !== 'gone' ? null : err))(store.itemErrors.get(item.notificationId) ?? null),
  })),
)

async function openTarget(row) {
  // 읽음 처리 결과와 관계없이 이동한다(읽음 실패는 목록에서 다시 시도할 수 있다).
  store.markRead(row.item)
  if (row.link.status !== 'available') return
  // 댓글만 삭제된 알림은 글 상세가 한 번 읽어 보여 줄 안내를 싣고 이동한다(메모리 전용이라 새로고침·공유 주소에는 남지 않는다).
  if (row.link.notice) setPostFlash(row.link.notice)
  const failure = await router.push(row.link.to)
  // 이동이 막혔으면(가드·같은 위치) 안내가 다른 글 화면에 뜨지 않게 거둔다.
  if (row.link.notice && failure) takePostFlash()
}
</script>

<template>
  <section class="page notifications-page" aria-labelledby="page-title">
    <!-- 767px 이하에서는 헤더 대신 이 위 줄(뒤로·알림·모두 읽음), 하단 탭은 남는다(v5.1). -->
    <PageBar to="/" label="홈" history>
      <div class="notifications-titlebar">
        <h1 id="page-title" class="page-title sub-bar__title">알림</h1>
        <!-- 모바일: 제목 오른쪽의 초록 원(0이면 없다). 눈에는 숫자, 읽히는 이름은 "읽지 않은 알림 N개". PC는 아래 "읽지 않은 알림 N" 줄을 쓴다. -->
        <span v-if="showBadge" class="notifications-badge" data-testid="unread-badge">
          <span aria-hidden="true">{{ unreadCount > 99 ? '99+' : unreadCount }}</span>
          <span class="visually-hidden">읽지 않은 알림 {{ unreadCount > 99 ? '99개 이상' : `${unreadCount}개` }}</span>
        </span>
      </div>
      <button
        v-if="auth.status === 'authenticated' && store.active"
        type="button"
        class="sub-bar__action notifications-read-all"
        :disabled="!canReadAll"
        :aria-busy="readAllPending"
        data-testid="read-all"
        @click="store.markAllRead()"
      >
        모두 읽음
      </button>
    </PageBar>

    <p class="visually-hidden" role="status" aria-live="polite" data-testid="notification-feedback">{{ store.feedback }}</p>

    <SkeletonBlock v-if="auth.status === 'initializing'" variant="notifications" label="로그인 상태를 확인하는 중입니다…" :count="4" />

    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />

    <div v-else-if="auth.status !== 'authenticated'" class="state state--login" role="status" data-state="login-required">
      <p class="state-title">로그인이 필요합니다</p>
      <p class="state-message">로그인하면 내 알림을 확인할 수 있습니다.</p>
      <div class="state-actions"><RouterLink to="/login" class="button">로그인으로 이동</RouterLink></div>
    </div>

    <template v-else>
      <p v-if="unreadCount !== null" class="notifications-summary" data-testid="unread-summary">
        읽지 않은 알림 {{ unreadCount > 99 ? '99개 이상' : unreadCount }}
      </p>
      <p v-if="store.readAllState.status === 'error'" class="form-error" role="alert" data-testid="read-all-error">
        모두 읽음 처리에 실패했습니다. {{ describeApiError(store.readAllState.error).message }}
      </p>

      <AsyncContent
        :status="store.listStatus"
        :data="rows"
        :error="store.listError"
        empty-title="아직 알림이 없습니다"
        empty-description="팔로우·새 글·댓글·언급 알림이 여기에 표시됩니다."
        @retry="store.retryList()"
      >
        <template #loading>
          <SkeletonBlock variant="notifications" label="알림을 불러오는 중입니다…" :count="4" />
        </template>
        <template #default="{ data }">
          <ul class="notification-list" aria-label="알림 목록">
            <li
              v-for="row in data"
              :key="row.item.notificationId"
              class="notification-item"
              :class="{ 'is-unread': !row.item.read }"
              :data-notification-id="row.item.notificationId"
            >
              <div class="notification-body">
                <p class="notification-meta" :class="{ 'notification-meta--plain': row.item.type === 'FOLLOW' }">
                  <!-- 팔로우 알림은 시안처럼 둘째 줄이 없다(문장이 종류를 말한다). 종류 이름은 읽히기만 한다. -->
                  <span :class="row.item.type === 'FOLLOW' ? 'visually-hidden' : 'notification-type'">{{ TYPE_LABELS[row.item.type] ?? '알림' }}</span>
                  <span class="notification-state" :class="{ 'notification-state--unread': !row.item.read }">{{ row.item.read ? '읽음' : '읽지 않음' }}</span>
                </p>
                <p class="notification-message">{{ row.item.message }}</p>
                <p class="notification-time"><time :datetime="row.item.createdAt" :title="formatNotificationTime(row.item.createdAt)">{{ formatListDate(row.item.createdAt) }}</time></p>
                <p v-if="row.error" class="notification-note notification-note--error" role="alert">
                  {{ row.error.message }}
                </p>
                <p v-else-if="row.link.status !== 'available'" class="notification-note">{{ row.link.message }}</p>

                <div class="notification-actions">
                  <!-- 줄 전체가 누르는 영역이다(오른쪽 꺾쇠). 읽히는 이름에는 어느 알림인지가 들어간다. -->
                  <button
                    v-if="row.link.status === 'available'"
                    type="button"
                    class="notification-open"
                    @click="openTarget(row)"
                  >
                    <span class="visually-hidden">보기<span>: {{ row.item.message }}</span></span>
                  </button>
                  <button
                    v-if="!row.item.read && row.error?.kind !== 'gone'"
                    type="button"
                    class="notification-read"
                    :class="{ 'notification-read--row': row.link.status === 'available' && !row.error }"
                    :aria-disabled="row.pending ? 'true' : undefined"
                    :aria-busy="row.pending"
                    @click="row.pending || store.markRead(row.item)"
                  >
                    {{ row.error ? '다시 읽음 표시' : '읽음 표시' }}
                    <span class="visually-hidden">: {{ row.item.message }}</span>
                  </button>
                </div>
              </div>
            </li>
          </ul>

          <!-- 더 불러오는 동안에도 같은 버튼 자리를 둔다: 목록 아래가 늘었다 줄지 않는다. -->
          <div class="notification-more">
            <ApiErrorState v-if="moreErrorInfo" :error="store.listError" data-testid="more-error" @retry="store.loadMore()" />
            <button
              v-else-if="store.hasMore || store.moreStatus === 'loading'"
              type="button"
              class="button button--secondary"
              data-testid="load-more"
              :aria-disabled="store.moreStatus === 'loading' ? 'true' : undefined"
              :aria-busy="store.moreStatus === 'loading'"
              @click="store.moreStatus === 'loading' || store.loadMore()"
            >
              {{ store.moreStatus === 'loading' ? '불러오는 중…' : '알림 더 보기' }}
            </button>
            <p v-else class="notification-end">모든 알림을 확인했습니다.</p>
          </div>
        </template>
      </AsyncContent>
    </template>
  </section>
</template>

<style scoped>
/* E1 알림 (v5.1): 흰 카드 하나에 줄. 읽지 않은 줄은 왼쪽 점과 진한 글씨, 읽은 줄은 흐린 글씨. 색은 :root 변수만 쓴다.
 * 시안의 둘째 줄(글 제목)은 알림 응답에 없어 알림 종류를 둔다. 11px 글자는 12px로 올렸다. */
.notifications-page {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 14px;
  width: 100%;
  min-width: 0;
}
.notifications-read-all:disabled {
  opacity: 0.45;
  cursor: default;
}
/* 모바일에서는 줄 대신 제목 옆 초록 원이 읽지 않은 수를 보인다(SCRUM-157). */
.notifications-summary {
  display: none;
}
.notifications-titlebar {
  display: flex;
  grid-area: 1 / 2;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
}
.notifications-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  font-size: 0.6875rem;
  font-weight: 700;
  line-height: 1;
}
.notification-list {
  margin: 0;
  padding: 6px 0;
  border-radius: var(--radius-card);
  background: var(--color-surface);
  list-style: none;
}
.notification-item {
  position: relative;
  padding: 12px 40px 7px 34px;
}
.notification-item + .notification-item::before {
  position: absolute;
  top: 0;
  right: 18px;
  left: 18px;
  height: 1px;
  background: var(--color-border);
  content: '';
}
.notification-body {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-areas:
    'message message'
    'type type'
    'time read'
    'note note';
  column-gap: 10px;
  min-width: 0;
}
.notification-body p {
  margin: 0;
}
.notification-meta {
  grid-area: type;
  margin-top: 2px !important;
  font-size: 0.75rem;
  line-height: 17px;
}
.notification-body .notification-meta--plain {
  margin-top: 0 !important;
}
.notification-type {
  color: var(--color-sub);
  font-size: 0.75rem;
  line-height: 17px;
}
/* 상태 글자는 읽히기만 하고, 눈에는 읽지 않은 줄의 점만 보인다. */
.notification-state {
  position: absolute;
  top: 19px;
  left: 18px;
  overflow: hidden;
  width: 7px;
  height: 7px;
  font-size: 0;
}
.notification-state--unread::before {
  content: '\25CF\00a0';
  content: '\25CF\00a0' / '';
  display: block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary);
}
.notification-message {
  grid-area: message;
  color: var(--color-sub);
  font-size: 0.875rem;
  line-height: 20px;
  overflow-wrap: anywhere;
}
.is-unread .notification-message {
  color: var(--color-text);
  font-weight: 800;
}
.notification-time {
  grid-area: time;
  margin-top: 3px !important;
  color: var(--color-muted);
  font-size: 0.75rem;
  line-height: 17px;
  white-space: nowrap;
}
.notification-note {
  grid-area: note;
  color: var(--color-muted);
  font-size: 0.75rem;
  line-height: 17px;
}
.notification-note--error {
  color: var(--color-error);
}
.notification-actions {
  display: contents;
}
.notification-open {
  position: absolute;
  inset: 0;
  width: 100%;
  border: 0;
  background: none;
  cursor: pointer;
}
.notification-open::after {
  position: absolute;
  top: 50%;
  right: 20px;
  width: 16px;
  height: 16px;
  margin-top: -8px;
  background: var(--color-faint);
  content: '';
  mask: var(--icon-chevron) center / 16px no-repeat;
}
.notification-read {
  position: relative;
  z-index: 1;
  grid-area: read;
  justify-self: start;
  min-width: 0;
  min-height: 0;
  margin-top: 3px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--color-primary);
  font-size: 0.75rem;
  font-weight: 800;
  line-height: 17px;
  cursor: pointer;
}
/* 보이는 것은 작은 글자, 누르는 영역은 44px */
.notification-read::after {
  position: absolute;
  inset: -14px -10px -13px;
  content: '';
}
.notification-more {
  margin-top: 16px;
  text-align: center;
}
.notification-more .button {
  width: 100%;
  min-height: 48px;
  border-color: var(--color-border);
  color: var(--color-text);
  font-size: 0.875rem;
  font-weight: 500;
}
.notification-end {
  margin: 0;
  color: var(--color-muted);
  font-size: 0.75rem;
}
.notifications-page :deep(.state-actions:empty) {
  display: none;
}
.notifications-page :deep(.state--empty) {
  padding: 30px 18px 28px;
  border: 0;
  border-radius: var(--radius-card);
  background: var(--color-surface);
}
.notifications-page :deep(.state--empty)::before {
  display: none;
}
.notifications-page :deep(.state--empty .state-title) {
  font-size: 1.0625rem;
}
.notifications-page :deep(.state--empty .state-message) {
  font-size: 0.8125rem;
}
@media (max-width: 767px) {
  /* 줄을 누르면 읽음 처리되므로 시안처럼 단추를 보이지 않는다. 화면 읽기 프로그램·키보드로는 쓸 수 있고 포커스가 오면 보인다.
   * 이동할 곳이 없는 줄과 읽음 처리에 실패한 줄은 이 단추가 필요하므로 그대로 보인다. */
  .notification-read--row {
    position: absolute;
    right: 40px;
    bottom: 7px;
    opacity: 0;
    pointer-events: none;
  }
  .notification-read--row:focus-visible {
    opacity: 1;
  }
}
/* 768px 이상: 가운데 792px 칼럼. 위 줄의 제목·버튼이 이 격자에 놓인다(PageBar가 틀을 없앤다). */
@media (min-width: 768px) {
  .notifications-page {
    grid-template-columns: auto minmax(0, 1fr) auto;
    max-width: 792px;
    margin-inline: auto;
    padding-top: 15px;
    gap: 6px 16px;
  }
  .notifications-page > * {
    grid-column: 1 / -1;
  }
  .notifications-page :deep(.board-back) {
    display: none;
  }
  .notifications-page h1 {
    grid-column: 1;
    grid-row: 1;
    margin: 0;
    font-size: 1.875rem;
    line-height: 42px;
  }
  .notifications-titlebar {
    display: contents;
  }
  .notifications-badge {
    display: none;
  }
  .notifications-read-all {
    grid-column: 3;
    grid-row: 1;
    align-self: center;
    position: relative;
    top: 2px;
    width: 120px;
    height: 44px;
    min-height: 44px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
  }
  /* 제목 오른쪽 (SCRUM-157) */
  .notifications-summary {
    display: block;
    grid-column: 2;
    grid-row: 1;
    align-self: center;
    position: relative;
    top: 2px;
    margin: 0;
    padding: 0;
    font-weight: 500;
    color: var(--color-sub);
    font-size: 0.9375rem;
    line-height: 21px;
  }
  .notifications-page > :not(h1, .notifications-read-all, .notifications-summary, .visually-hidden, :deep(.sub-bar)) {
    margin-top: 18px;
  }
  .notification-list {
    padding: 12px 0;
    border-radius: 20px;
  }
  .notification-item {
    padding: 16px 68px 24px 56px;
  }
  .notification-item + .notification-item::before {
    right: 32px;
    left: 32px;
  }
  .notification-body {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'message time'
      'type read'
      'note note';
    column-gap: 16px;
  }
  .notification-state {
    top: 24px;
    left: 32px;
    width: 8px;
    height: 8px;
  }
  .notification-state--unread::before {
    width: 8px;
    height: 8px;
  }
  .notification-message {
    font-size: 1rem;
    line-height: 23px;
  }
  .notification-meta {
    margin-top: 5px !important;
  }
  .notification-type {
    font-size: 0.875rem;
    line-height: 20px;
  }
  .notification-time {
    justify-self: end;
    margin-top: 2px !important;
    font-size: 0.8125rem;
    line-height: 18px;
  }
  .notification-read {
    justify-self: end;
    align-self: center;
    margin-top: 5px;
  }
  .notification-open::after {
    right: 34px;
    width: 18px;
    height: 18px;
    margin-top: -9px;
    mask-size: 18px;
  }
  .notification-meta {
    font-size: 0.875rem;
    line-height: 20px;
  }
}
/* 모바일 위 줄 (SCRUM-158): 글 상세 등 뒤로 가기형 화면과 같은 높이에 둔다. 시안(상태 표시줄 뺀 값): 제목 y 13·높이 22, "모두 읽음" y 14·높이 21,
 * 오른쪽 끝 370(오른쪽 여백 20px). 눈에 보이는 글자만 옮기고 누르는 영역은 44px 높이를 지킨다. */
@media (max-width: 767px) {
  .notifications-page .sub-bar__title {
    line-height: 1.6;
  }
  .notifications-page .notifications-read-all {
    position: relative;
    top: -3px;
    justify-self: end;
    padding: 0 14px 0 8px;
  }
}
</style>
