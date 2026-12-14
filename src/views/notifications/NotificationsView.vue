<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { isLoginUnconfirmed } from '@/auth/session'
import LoginUnconfirmedState from '@/components/common/LoginUnconfirmedState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { describeApiError } from '@/api/errorPresentation'
import { useNotificationStore } from '@/stores/notification'
import {
  TYPE_LABELS,
  formatNotificationTime,
  resolveNotificationLink,
} from '@/features/notifications/notificationModel'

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
  if (row.link.status === 'available') await router.push(row.link.to)
}
</script>

<template>
  <section class="page notifications-page" aria-labelledby="page-title">
    <div class="notifications-head">
      <h1 id="page-title" class="page-title">알림</h1>
      <button
        v-if="auth.status === 'authenticated' && store.active"
        type="button"
        class="button button--secondary button--small"
        :disabled="!canReadAll"
        :aria-busy="readAllPending"
        data-testid="read-all"
        @click="store.markAllRead()"
      >
        {{ readAllPending ? '처리 중…' : '모두 읽음' }}
      </button>
    </div>

    <p class="visually-hidden" role="status" aria-live="polite" data-testid="notification-feedback">{{ store.feedback }}</p>

    <LoadingState v-if="auth.status === 'initializing'" message="로그인 상태를 확인하는 중입니다…" />

    <LoginUnconfirmedState v-else-if="isLoginUnconfirmed(auth)" />

    <div v-else-if="auth.status !== 'authenticated'" class="state state--login" role="status" data-state="login-required">
      <p class="state-title">로그인이 필요합니다</p>
      <p class="state-message">로그인하면 내 알림을 확인할 수 있습니다.</p>
      <div class="state-actions"><RouterLink to="/login" class="button">로그인으로 이동</RouterLink></div>
    </div>

    <template v-else>
      <p v-if="unreadCount !== null" class="page-description" data-testid="unread-summary">
        읽지 않은 알림 {{ unreadCount > 99 ? '99개 이상' : `${unreadCount}개` }}
      </p>
      <p v-if="store.readAllState.status === 'error'" class="form-error" role="alert" data-testid="read-all-error">
        모두 읽음 처리에 실패했습니다. {{ describeApiError(store.readAllState.error).message }}
      </p>

      <AsyncContent
        :status="store.listStatus"
        :data="rows"
        :error="store.listError"
        loading-message="알림을 불러오는 중입니다…"
        empty-title="아직 알림이 없습니다"
        empty-description="팔로우·새 글·댓글·언급 알림이 여기에 표시됩니다."
        @retry="store.retryList()"
      >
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
                <p class="notification-meta">
                  <span class="notification-type">{{ TYPE_LABELS[row.item.type] ?? '알림' }}</span>
                  <span class="notification-state" :class="{ 'notification-state--unread': !row.item.read }">{{ row.item.read ? '읽음' : '읽지 않음' }}</span>
                </p>
                <p class="notification-message">{{ row.item.message }}</p>
                <p class="notification-time"><time :datetime="row.item.createdAt">{{ formatNotificationTime(row.item.createdAt) }}</time></p>
                <p v-if="row.error" class="notification-note notification-note--error" role="alert">
                  {{ row.error.message }}
                </p>
                <p v-else-if="row.link.status !== 'available'" class="notification-note">{{ row.link.message }}</p>

                <div class="notification-actions">
                  <button
                    v-if="row.link.status === 'available'"
                    type="button"
                    class="button button--small"
                    @click="openTarget(row)"
                  >
                    보기<span class="visually-hidden">: {{ row.item.message }}</span>
                  </button>
                  <button
                    v-if="!row.item.read && row.error?.kind !== 'gone'"
                    type="button"
                    class="button button--secondary button--small"
                    :disabled="row.pending"
                    :aria-busy="row.pending"
                    @click="store.markRead(row.item)"
                  >
                    {{ row.pending ? '처리 중…' : row.error ? '다시 읽음 표시' : '읽음 표시' }}
                    <span class="visually-hidden">: {{ row.item.message }}</span>
                  </button>
                </div>
              </div>
            </li>
          </ul>

          <div class="notification-more">
            <LoadingState v-if="store.moreStatus === 'loading'" message="알림을 더 불러오는 중입니다…" />
            <ApiErrorState
              v-else-if="moreErrorInfo"
              :error="store.listError"
              data-testid="more-error"
              @retry="store.loadMore()"
            />
            <button
              v-else-if="store.hasMore"
              type="button"
              class="button button--secondary"
              data-testid="load-more"
              @click="store.loadMore()"
            >
              알림 더 보기
            </button>
            <p v-else class="notification-end">모든 알림을 확인했습니다.</p>
          </div>
        </template>
      </AsyncContent>
    </template>
  </section>
</template>

<style scoped>
/* E1 알림 (시안 v2): 안 읽은 알림은 크림 바탕 + 테라코타 테두리 + 굵은 글자, 읽은 알림은 흰 카드. 색은 :root 변수만 쓴다. */
.notifications-page {
  display: grid;
  gap: 12px;
  width: 100%;
  max-width: 896px;
  margin-inline: auto;
  min-width: 0;
}
.notifications-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
}
.notifications-head .page-title {
  margin: 0;
  font-size: 1.5rem;
  line-height: 1.3;
}
.notifications-page .page-description {
  margin: 0;
  font-weight: 700;
  color: var(--color-text-sub);
}
.notification-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.notification-item {
  display: block;
  padding: 16px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-card);
}
.notification-item.is-unread {
  background: var(--color-primary-tint);
  border-color: var(--color-primary);
}
.notification-body {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.notification-body p {
  margin: 0;
}
.notification-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--font-size-small);
}
.notification-type {
  padding: 2px 10px;
  border-radius: var(--radius);
  background: var(--color-primary-tint);
  color: var(--color-primary-dark);
  font-weight: 800;
}
.notification-state {
  color: var(--color-muted);
  font-weight: 600;
}
.notification-state--unread {
  padding: 2px 10px;
  border-radius: var(--radius);
  background: var(--color-error-bg);
  color: var(--color-error);
  font-weight: 800;
}
.notification-state--unread::before {
  content: '\25CF\00a0';
  content: '\25CF\00a0' / '';
}
.notification-message {
  overflow-wrap: anywhere;
  line-height: 1.6;
}
.is-unread .notification-message {
  font-weight: 800;
}
.notification-time {
  font-size: var(--font-size-small);
  font-weight: 600;
  color: var(--color-muted);
}
.notification-note {
  margin-top: 4px !important;
  font-size: var(--font-size-small);
  color: var(--color-muted);
}
.notification-note--error {
  color: var(--color-error);
}
.notification-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
}
.notification-actions:empty {
  display: none;
}
.notification-more {
  margin-top: 4px;
  text-align: center;
}
.notification-end {
  margin: 0;
  color: var(--color-muted);
  font-size: var(--font-size-small);
  font-weight: 600;
}
/* 767px 이하 (SCRUM-104, 시안 v2 E1): 낮은 카드로 쌓는다. 누르는 영역은 44px 이상이다. */
@media (max-width: 767px) {
  .notifications-page {
    gap: 10px;
  }
  .notifications-head .page-title {
    font-size: 1.25rem;
  }
  .notification-list {
    gap: 10px;
  }
  .notification-item {
    padding: 12px;
  }
  .notification-body {
    gap: 4px;
  }
  .notification-message {
    font-weight: 700;
    line-height: 1.5;
  }
  .notification-actions .button {
    min-height: 44px;
    padding-block: 8px;
  }
}
/* 태블릿 768px~: 흰 큰 카드 안에 알림을 담는다(시안 PC E1). 안의 상태 카드는 겹테두리를 없앤다. */
@media (min-width: 768px) {
  .notifications-page {
    padding: 32px;
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-card);
  }
  .notifications-head {
    padding-bottom: 12px;
    border-bottom: 1px solid var(--color-border);
  }
  .notifications-head .page-title {
    font-size: 1.625rem;
  }
  .notification-item {
    background: var(--color-bg);
  }
  .notification-item.is-unread {
    background: var(--color-primary-tint);
  }
  .notifications-page :deep(.state) {
    background: none;
    border: 0;
  }
}
</style>
