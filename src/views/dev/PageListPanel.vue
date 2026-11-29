<script setup>
import { ref } from 'vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import { usePageList } from '@/composables/usePageList'
import { createDevApi } from '@/mocks/api/devApi'
import RequestLog from './RequestLog.vue'

/** 번호 목록 한 개(게시글 또는 댓글). 목록·시나리오가 바뀌면 부모가 key로 새로 만든다. */
const props = defineProps({
  list: { type: String, required: true }, // posts | comments
  scenario: { type: String, required: true }, // normal | empty
  initialPage: { type: Number, default: 1 },
})

const LISTS = {
  posts: { label: '게시글 (P-1)', path: '/posts', size: 10, count: 45 },
  comments: { label: '댓글 (R-1, 게시글 101)', path: '/posts/101/comments', size: 5, count: 7 },
}
const def = LISTS[props.list]
const count = props.scenario === 'empty' ? 0 : def.count
const { server, client, log } = createDevApi({ counts: { posts: count, comments: count } })

const pager = usePageList(
  ({ page, size, signal }) => client.get(def.path, { query: { page, size }, signal }),
  { size: def.size, initialPage: props.initialPage },
)
const { status, data, error, nav } = pager

const jumpTo = ref('')
function onJump() {
  pager.goTo(jumpTo.value)
}
function failNextWith503() {
  server.failNext({ path: def.path, code: 'AUTH_STATE_UNAVAILABLE' })
}
</script>

<template>
  <section class="panel" :aria-label="def.label">
    <h2 class="section-title">{{ def.label }}</h2>
    <p class="scenario-summary">
      요청 page: <code data-testid="page">{{ nav.page }}</code> · status:
      <code data-testid="status">{{ status }}</code>
      <template v-if="data">
        · 응답 page <code>{{ data.page }}</code>, size <code>{{ data.size }}</code>, totalElements
        <code data-testid="total-elements">{{ data.totalElements }}</code>, totalPages
        <code data-testid="total-pages">{{ data.totalPages }}</code>
      </template>
    </p>

    <div class="toolbar" role="group" aria-label="페이지 이동">
      <button type="button" class="button button--secondary" :disabled="!nav.canFirst" @click="pager.first">처음</button>
      <button type="button" class="button button--secondary" :disabled="!nav.canPrev" @click="pager.prev">이전</button>
      <button type="button" class="button button--secondary" :disabled="!nav.canNext" @click="pager.next">다음</button>
      <button type="button" class="button button--secondary" :disabled="!nav.canLast" @click="pager.last">마지막</button>
      <form class="inline-form" @submit.prevent="onJump">
        <label for="page-jump">페이지</label>
        <input id="page-jump" v-model="jumpTo" class="input" inputmode="numeric" size="4" />
        <button type="submit" class="button button--secondary">이동</button>
      </form>
      <button type="button" class="button button--secondary" @click="failNextWith503">다음 요청 503</button>
    </div>

    <AsyncContent
      :status="status"
      :data="data"
      :error="error"
      loading-message="목록을 불러오는 중입니다…"
      :empty-title="nav.outOfRange ? '이 페이지에는 항목이 없습니다' : '아직 등록된 항목이 없습니다'"
      :empty-description="
        nav.outOfRange ? `마지막 페이지는 ${nav.lastPage}페이지입니다. 이전 또는 마지막으로 이동해 주세요.` : ''
      "
      @retry="pager.retry"
    >
      <template #default="{ data: page }">
        <ol class="item-list" :start="(page.page - 1) * page.size + 1" data-testid="items">
          <li v-for="item in page.content" :key="item.postId ?? item.commentId">
            <template v-if="list === 'posts'">{{ item.title }} <span class="muted">#{{ item.postId }}</span></template>
            <template v-else>{{ item.content }} <span class="muted">#{{ item.commentId }}</span></template>
          </li>
        </ol>
      </template>
    </AsyncContent>

    <RequestLog :log="log" />
  </section>
</template>
