<script setup>
import { nextTick, ref, watch } from 'vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { useCursorList } from '@/composables/useCursorList'
import { createDevApi } from '@/mocks/api/devApi'
import RequestLog from './RequestLog.vue'

/** 커서 목록 한 개(알림 또는 팔로워). 목록·시나리오가 바뀌면 부모가 key로 새로 만든다. */
const props = defineProps({
  list: { type: String, required: true }, // notifications | followers
  scenario: { type: String, required: true }, // normal | single | empty
})

const LISTS = {
  notifications: {
    label: '알림 (N-1)',
    path: '/notifications',
    size: 10,
    count: 23,
    key: (n) => n.notificationId,
  },
  followers: {
    label: '팔로워 (M-11, 회원 7)',
    path: '/members/7/followers',
    size: 5,
    count: 12,
    key: (m) => m.memberId,
  },
}
const def = LISTS[props.list]
const count = { normal: def.count, single: 3, empty: 0 }[props.scenario]
const { server, client, log } = createDevApi({ counts: { notifications: count, followers: count } })

const cursor = useCursorList(
  ({ cursor: c, size, signal }) => client.get(def.path, { query: { cursor: c, size }, signal }),
  { size: def.size, getKey: def.key },
)
const { items, nextCursor, loadedPages, status, moreStatus, error, hasMore, loading } = cursor

// "더 보기" 영역의 포커스 복구: 다음 페이지 상태가 바뀌어 영역 안에서 포커스된 컨트롤이 사라지면
// (더 보기 → 마지막 안내, 재시도 → 더 보기) 새 컨트롤 또는 영역으로 포커스를 옮긴다. 영역 밖 포커스는 건드리지 않는다.
const moreRegion = ref(null)
watch(
  () => [moreStatus.value, hasMore.value],
  async () => {
    const region = moreRegion.value
    const active = document.activeElement
    const wasInside = Boolean(region && active && active !== region && region.contains(active))
    await nextTick()
    if (!wasInside || !region) return
    const now = document.activeElement
    if (now && now !== document.body && now.isConnected) return
    const target = region.querySelector('button, a[href]') ?? region
    target.focus()
  },
  { flush: 'pre' },
)

function loadMoreTwice() {
  // 빠른 중복 조작 재현: 같은 틱에 두 번 호출해도 요청은 하나만 나간다.
  cursor.loadMore()
  cursor.loadMore()
}
function failNextWith503() {
  server.failNext({ path: def.path, code: 'AUTH_STATE_UNAVAILABLE' })
}

const readAllResult = ref('')
async function readAll() {
  // N-4: 204 무본문 → 클라이언트는 null을 반환한다.
  const result = await client.post('/notifications/read-all', {})
  readAllResult.value = `204 응답 처리됨 (반환값: ${JSON.stringify(result)})`
  cursor.reload()
}
</script>

<template>
  <section class="panel" :aria-label="def.label">
    <h2 class="section-title">{{ def.label }}</h2>
    <p class="scenario-summary">
      status: <code data-testid="status">{{ status }}</code> · 다음 페이지:
      <code data-testid="more-status">{{ moreStatus }}</code> · 받은 페이지 <code>{{ loadedPages }}</code>, 항목
      <code data-testid="item-count">{{ items.length }}</code> · nextCursor:
      <code data-testid="next-cursor">{{ nextCursor === null ? 'null' : nextCursor }}</code>
    </p>

    <div class="toolbar" role="group" aria-label="목록 조작">
      <button type="button" class="button button--secondary" @click="cursor.reload">처음부터</button>
      <button type="button" class="button button--secondary" @click="failNextWith503">다음 요청 503</button>
      <button
        v-if="list === 'notifications'"
        type="button"
        class="button button--secondary"
        @click="readAll"
      >
        모두 읽음 (N-4, 204)
      </button>
    </div>
    <p v-if="readAllResult" role="status" class="muted">{{ readAllResult }}</p>

    <AsyncContent
      :status="status"
      :data="items"
      :error="error"
      loading-message="첫 페이지를 불러오는 중입니다…"
      empty-title="표시할 항목이 없습니다"
      @retry="cursor.retry"
    >
      <ol class="item-list" data-testid="items">
        <li v-for="item in items" :key="def.key(item)">
          <template v-if="list === 'notifications'">
            <span :class="{ muted: item.read }">{{ item.message }}</span>
            <span class="muted">#{{ item.notificationId }}{{ item.read ? ' · 읽음' : '' }}</span>
          </template>
          <template v-else>
            {{ item.nickname }} <span class="muted">#{{ item.memberId }}</span>
          </template>
        </li>
      </ol>

      <div ref="moreRegion" class="more" tabindex="-1" aria-live="polite">
        <ApiErrorState v-if="moreStatus === 'error'" :error="error" @retry="cursor.retry" />
        <template v-else-if="hasMore">
          <button type="button" class="button" :aria-busy="loading" @click="cursor.loadMore">
            {{ moreStatus === 'loading' ? '불러오는 중…' : '더 보기' }}
          </button>
          <button type="button" class="button button--secondary" @click="loadMoreTwice">빠르게 두 번 더 보기</button>
        </template>
        <p v-else class="muted" data-testid="end">마지막입니다 (nextCursor: null). 추가 요청을 보내지 않습니다.</p>
      </div>
    </AsyncContent>

    <RequestLog :log="log" />
  </section>
</template>
