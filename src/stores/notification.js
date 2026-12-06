import { defineStore } from 'pinia'
import { computed, onScopeDispose } from 'vue'
import { createAppNotificationDeps } from '@/features/notifications/appNotifications'
import { createNotificationStore } from '@/features/notifications/notificationStore'

/**
 * 알림 저장소 (SCRUM-90). 알림 로직(세션 경계 비우기·N-2 폴링·N-5 SSE·읽음 처리·동시성)은
 * features/notifications/notificationStore.js의 createNotificationStore가 그대로 가진다(주입 가능한 타이머·스트림·테스트 유지).
 * 이 저장소는 그 팩토리를 **한 번** 만들어 Pinia로 노출하는 얇은 층이다.
 *
 * - 저장소(=팩토리 인스턴스)는 Pinia 인스턴스마다 하나이므로 구독·SSE·폴링 타이머도 하나다. 저장소가 해제($dispose)되면 함께 정리한다.
 * - 세션이 끝나거나 다른 계정으로 바뀌면 팩토리가 스스로 비운다(세션을 직접 구독한다). 저장소 사이의 연결(connectStores)은 필요 없다.
 * - 노출하는 값은 전부 computed(getter)와 함수라 `pinia.state`에는 이 저장소의 상태가 등록되지 않는다(테스트가 확인한다).
 *   상태 객체는 팩토리 안에 있다. 사용자 저장소는 반대로 `readonly(ref)`를 그대로 내보내 status·profile·error·refreshError가 pinia 상태로 등록된다.
 *
 * @param {string} id
 * @param {() => Parameters<typeof createNotificationStore>[0]} [resolveDeps] 테스트용 주입(api·session·timers·createStream 등)
 */
export function defineNotificationStore(id, resolveDeps = createAppNotificationDeps) {
  return defineStore(id, () => {
    const inner = createNotificationStore(resolveDeps())
    onScopeDispose(() => inner.dispose())

    return {
      active: computed(() => inner.active.value),
      unread: computed(() => inner.unread.value),
      listStatus: inner.listStatus,
      moreStatus: inner.moreStatus,
      listError: inner.listError,
      hasMore: inner.hasMore,
      items: inner.items,
      pendingIds: computed(() => inner.pendingIds.value),
      itemErrors: computed(() => inner.itemErrors.value),
      readAllState: computed(() => inner.readAllState.value),
      feedback: computed(() => inner.feedback.value),
      hasUnreadLoaded: inner.hasUnreadLoaded,
      loadMore: inner.loadMore,
      retryList: inner.retryList,
      refreshUnread: inner.refreshUnread,
      setUnreadPolling: inner.setUnreadPolling,
      openList: inner.openList,
      closeList: inner.closeList,
      markRead: inner.markRead,
      markAllRead: inner.markAllRead,
      isPending: inner.isPending,
    }
  })
}

export const useNotificationStore = defineNotificationStore('notification')
