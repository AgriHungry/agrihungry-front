<script setup>
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import { useAuthState } from '@/auth/appSession'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { CATEGORY_LABELS, formatPostDateTime, pickListQuery } from '@/features/posts/postContract'
import { loadPostSource, setPostFlash, takePostFlash } from '@/features/posts/postSource'

/**
 * C 게시글 상세 (P-2, 선택 인증). 이전 글 = 더 오래된 글, 다음 글 = 더 새로운 글 (없으면 비활성).
 * 목록 필터 query를 그대로 받아 목록 복귀·이전/다음 이동·수정 화면에 넘긴다.
 * 수정 링크는 isMine, 삭제 버튼은 canDelete일 때만 보인다. 최종 권한은 서버가 판단한다(403 AUTH_FORBIDDEN 표시).
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthState()

const postId = computed(() => Number(route.params.postId))
const listQuery = computed(() => pickListQuery(route.query))
const listTo = computed(() => ({ name: 'board', query: listQuery.value }))
const detailTo = (id) => ({ name: 'post-detail', params: { postId: id }, query: listQuery.value })

const source = shallowRef(null)
const unavailable = ref(false)
const status = ref('idle')
const post = shallowRef(null)
const error = shallowRef(null)
const flash = ref(takePostFlash())
let controller = null

async function load() {
  if (!source.value) return
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  status.value = 'loading'
  error.value = null
  try {
    const result = await source.value.api.get(postId.value, { signal })
    if (signal.aborted) return
    post.value = result
    status.value = 'success'
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    post.value = null
    error.value = err
    status.value = 'error'
  }
}

onMounted(async () => {
  const loaded = await loadPostSource()
  if (!loaded) {
    unavailable.value = true
    return
  }
  await waitForAuthSettled(auth)
  source.value = loaded
  load()
})

// 이전/다음 이동(같은 화면, postId만 바뀜)과 로그인 상태 변화(isMine·canDelete가 viewer 기준) 때 다시 불러온다.
watch(postId, () => {
  if (route.name !== 'post-detail') return
  confirming.value = false
  deleteError.value = null
  load()
})
watch(
  () => auth.value.status,
  (next, prev) => {
    if (prev !== 'initializing' && next !== 'initializing' && next !== prev) load()
  },
)

// 삭제 (P-6)
const confirming = ref(false)
const deleting = ref(false)
const deleteError = shallowRef(null)
const confirmRef = ref(null)

async function askDelete() {
  deleteError.value = null
  confirming.value = true
  await nextTick()
  confirmRef.value?.focus()
}
async function onDelete() {
  if (deleting.value) return
  deleting.value = true
  deleteError.value = null
  try {
    await source.value.api.remove(postId.value)
    setPostFlash('게시글을 삭제했습니다.')
    await router.replace(listTo.value)
  } catch (err) {
    deleteError.value = err
    confirming.value = false
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <section class="post-detail" aria-labelledby="post-title">
    <p class="board-back"><RouterLink :to="listTo">← 목록으로</RouterLink></p>
    <p v-if="flash" class="notice" role="status">{{ flash }}</p>

    <EmptyState
      v-if="unavailable"
      title="게시판은 아직 연결되지 않았습니다"
      description="실제 게시글 API 연결은 준비 중입니다."
    />

    <AsyncContent
      v-else
      :status="status"
      :data="post"
      :error="error"
      loading-message="글을 불러오는 중입니다…"
      error-title="글을 불러오지 못했습니다"
      @retry="load"
    >
      <template #default="{ data: p }">
        <article class="panel post-article">
          <p class="post-card__meta">
            <span class="post-badge">{{ CATEGORY_LABELS[p.category] }}</span>
            <RouterLink v-if="p.item" :to="{ name: 'board', query: { itemId: String(p.item.itemId) } }">
              #{{ p.item.name }}
            </RouterLink>
          </p>
          <h1 id="post-title" class="page-title">{{ p.title }}</h1>
          <p class="post-card__meta">
            <span>{{ p.author.withdrawn ? '탈퇴한 회원' : p.author.nickname }}</span>
            <span>{{ formatPostDateTime(p.createdAt) }}</span>
            <span v-if="p.edited">수정됨 {{ formatPostDateTime(p.updatedAt) }}</span>
          </p>
          <p class="post-card__stats">조회 {{ p.viewCount }} · 좋아요 {{ p.likeCount }} · 댓글 {{ p.commentCount }}</p>
          <div class="post-content">{{ p.content }}</div>

          <div v-if="p.isMine || p.canDelete" class="toolbar post-actions">
            <RouterLink
              v-if="p.isMine"
              class="button button--secondary"
              :to="{ name: 'post-edit', params: { postId: p.postId }, query: listQuery }"
            >
              수정
            </RouterLink>
            <button v-if="p.canDelete && !confirming" type="button" class="button button--secondary" @click="askDelete">
              삭제
            </button>
          </div>
          <div
            v-if="confirming"
            ref="confirmRef"
            class="post-confirm"
            role="alertdialog"
            aria-labelledby="delete-confirm-text"
            tabindex="-1"
          >
            <p id="delete-confirm-text">이 글을 삭제할까요? 삭제한 글은 되돌릴 수 없습니다.</p>
            <div class="toolbar">
              <button type="button" class="button" :disabled="deleting" @click="onDelete">
                {{ deleting ? '삭제 중…' : '삭제' }}
              </button>
              <button type="button" class="button button--secondary" :disabled="deleting" @click="confirming = false">
                취소
              </button>
            </div>
          </div>
          <div v-if="deleteError" class="post-action-error">
            <ApiErrorState :error="deleteError" :retryable="false" />
          </div>
        </article>

        <nav class="post-siblings" aria-label="이전·다음 글">
          <RouterLink v-if="p.prevPost" class="post-sibling" :to="detailTo(p.prevPost.postId)">
            <span class="muted">이전 글</span> {{ p.prevPost.title }}
          </RouterLink>
          <span v-else class="post-sibling muted" aria-disabled="true">이전 글이 없습니다</span>
          <RouterLink v-if="p.nextPost" class="post-sibling" :to="detailTo(p.nextPost.postId)">
            <span class="muted">다음 글</span> {{ p.nextPost.title }}
          </RouterLink>
          <span v-else class="post-sibling muted" aria-disabled="true">다음 글이 없습니다</span>
        </nav>
      </template>
    </AsyncContent>

    <p v-if="status === 'error'" class="board-back">
      <RouterLink :to="listTo" class="button button--secondary">게시판 목록으로</RouterLink>
    </p>
  </section>
</template>
