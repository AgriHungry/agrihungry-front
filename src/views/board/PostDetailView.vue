<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import { useAuthState } from '@/auth/appSession'
import { waitForAuthSettled } from '@/features/posts/authReady'
import PostComments from '@/components/board/PostComments.vue'
import { applyCommentCountDelta, createCountSync, mergeCommentCount } from '@/features/posts/commentEditing'
import { CATEGORY_LABELS, formatPostDateTime, pickListQuery } from '@/features/posts/postContract'
import { createLikeController, shareToDevice } from '@/features/posts/reactionActions'
import { postShareUrl } from '@/features/posts/reactionContract'
import { loadPostSource, setPostFlash, takePostFlash } from '@/features/posts/postSource'

/**
 * C 게시글 상세 (P-2, 선택 인증). 이전 글 = 더 오래된 글, 다음 글 = 더 새로운 글 (없으면 비활성).
 * 목록 필터 query를 그대로 받아 목록 복귀·이전/다음 이동·수정 화면에 넘긴다.
 * 수정 링크는 isMine, 삭제 버튼은 canDelete일 때만 보인다. 최종 권한은 서버가 판단한다(403 AUTH_FORBIDDEN 표시).
 * SCRUM-35: 첨부 이미지(공개 /content 주소), 좋아요 P-7·P-8, 댓글 R-1~R-4(PostComments), 공유(주소 복사·기기 공유, BE API 없음).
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

// 좋아요 (P-7·P-8). P-8은 204라 개수는 화면에서 1 줄인다(다음 조회 때 서버 값으로 맞춰짐).
const likes = createLikeController({
  state: shallowReactive({ pending: false, message: '', error: null }),
  getPost: () => post.value,
  setPost: (next) => (post.value = next),
})
const isAuthenticated = computed(() => auth.value.status === 'authenticated')

async function load() {
  if (!source.value) return
  countController?.abort() // 이전 글의 댓글 수 재조회 응답은 새로 읽는 글에 반영하지 않는다
  likes.reset() // 이전 화면에서 보낸 좋아요의 늦은 응답은 새로 읽는 화면에 반영하지 않는다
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
  shareMessage.value = ''
  shareFallback.value = false
  load()
})

// 공유: 목록 필터 없이 상세 주소만 쓴다. 클립보드를 쓸 수 없으면 주소를 보여 주고 직접 복사하게 한다.
// 기기 공유(Web Share API)는 지원하는 브라우저에서만 버튼을 보이고, 실패하면 주소 복사로 넘어간다.
const shareMessage = ref('')
const shareUrl = computed(() => (post.value ? postShareUrl(window.location.origin, post.value.postId) : ''))
const shareFallback = ref(false)
async function copyShareLink() {
  shareFallback.value = false
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    shareMessage.value = '글 주소를 복사했습니다.'
  } catch {
    shareFallback.value = true
    shareMessage.value = '주소를 자동으로 복사하지 못했습니다. 아래 주소를 직접 복사해 주세요.'
  }
}

const canDeviceShare = typeof navigator.share === 'function'
async function shareWithDevice() {
  const target = post.value
  shareMessage.value = ''
  shareFallback.value = false
  const result = await shareToDevice((data) => navigator.share(data), { title: target.title, url: shareUrl.value })
  if (result === 'failed' && target.postId === postId.value) await copyShareLink()
}

/**
 * 댓글 작성(+1)·삭제(-1) 뒤 글의 댓글 수를 맞춘다. 댓글 제목의 수도 이 값을 그대로 쓴다.
 * 댓글 목록을 다시 불러올 때마다(페이지 이동·이미 삭제된 댓글·로그인 변경·작성·삭제 뒤) 서버의 현재 값과 다시 맞춘다:
 * R-1 응답에는 삭제를 뺀 수가 없어(totalElements는 삭제 자리 포함) 글(P-2)을 조용히 다시 읽어 commentCount만 바꾼다.
 * 화면 전체를 로딩으로 돌리지 않으므로 스크롤·초점이 유지된다. P-2의 조회 기록은 하루 한 번이라 조회수는 늘지 않는다.
 */
const countSync = createCountSync()
let countController = null
function onCommentCount(delta) {
  countSync.bump() // 나가 있던 재조회 응답은 이 +1·-1보다 낡았다
  post.value = applyCommentCountDelta(post.value, delta)
}
async function syncCommentCount() {
  const target = post.value?.postId
  if (!source.value || target === undefined) return
  countController?.abort()
  countController = new AbortController()
  const { signal } = countController
  const stamp = countSync.begin()
  try {
    const fresh = await source.value.api.get(target, { signal })
    if (signal.aborted || stamp.isStale()) return
    post.value = mergeCommentCount(post.value, fresh)
  } catch {
    // 조용히 넘긴다: 제목 수가 잠시 어긋날 수 있을 뿐이므로 화면을 오류로 바꾸지 않는다. 다음 재조회가 다시 맞춘다.
  }
}
onBeforeUnmount(() => countController?.abort())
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
    <p class="board-back"><RouterLink :to="listTo">← 게시판 목록으로</RouterLink></p>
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
          <div class="post-article__head">
            <p class="post-card__badges">
              <span class="post-badge" :data-category="p.category">{{ CATEGORY_LABELS[p.category] }}</span>
              <RouterLink
                v-if="p.item"
                class="post-badge post-badge--item"
                :to="{ name: 'board', query: { itemId: String(p.item.itemId) } }"
              >
                #{{ p.item.name }}
              </RouterLink>
            </p>
            <h1 id="post-title" class="page-title">{{ p.title }}</h1>

            <div class="post-article__who">
              <div class="post-article__byline">
                <span v-if="p.author.withdrawn || !p.author.memberId" class="post-article__author">탈퇴한 회원</span>
                <RouterLink
                  v-else
                  class="post-article__author"
                  :to="{ name: 'member-profile', params: { memberId: p.author.memberId } }"
                >
                  {{ p.author.nickname }}
                </RouterLink>
                <span class="post-article__date">{{ formatPostDateTime(p.createdAt) }}</span>
                <span v-if="p.edited" class="post-article__date">수정됨 {{ formatPostDateTime(p.updatedAt) }}</span>
              </div>
              <!-- 시안 C2·C3: 내 글이면 수정·삭제를 글쓴이 줄 옆에 둔다 (모바일 시안의 아래 시트 대신 화면 안에 그대로 보인다). -->
              <div v-if="p.isMine || p.canDelete" class="post-actions" role="group" aria-label="내 글 관리">
                <RouterLink
                  v-if="p.isMine"
                  class="button button--secondary"
                  :to="{ name: 'post-edit', params: { postId: p.postId }, query: listQuery }"
                >
                  수정하기
                </RouterLink>
                <button
                  v-if="p.canDelete && !confirming"
                  type="button"
                  class="button button--danger"
                  @click="askDelete"
                >
                  삭제하기
                </button>
              </div>
            </div>
            <p class="post-card__stats">조회 {{ p.viewCount }} · 좋아요 {{ p.likeCount }} · 댓글 {{ p.commentCount }}</p>
          </div>

          <div
            v-if="confirming"
            ref="confirmRef"
            class="post-confirm"
            role="alertdialog"
            aria-labelledby="delete-confirm-text"
            tabindex="-1"
          >
            <div id="delete-confirm-text">
              <p class="post-confirm__title">이 글을 삭제할까요?</p>
              <p class="post-confirm__message">삭제한 글은 되돌릴 수 없습니다.</p>
            </div>
            <div class="post-confirm__buttons">
              <button type="button" class="button button--secondary" :disabled="deleting" @click="confirming = false">
                취소
              </button>
              <button type="button" class="button button--danger-solid" :disabled="deleting" @click="onDelete">
                {{ deleting ? '삭제 중…' : '삭제하기' }}
              </button>
            </div>
          </div>
          <div v-if="deleteError" class="post-action-error">
            <ApiErrorState :error="deleteError" :retryable="false" />
          </div>

          <div class="post-content">{{ p.content }}</div>

          <ul v-if="p.images.length" class="post-gallery" aria-label="첨부 이미지">
            <li v-for="(img, i) in p.images" :key="img.imageId">
              <img v-if="img.url" :src="img.url" :alt="`첨부 이미지 ${i + 1}`" loading="lazy" />
              <span v-else class="muted">이미지를 표시할 수 없습니다</span>
            </li>
          </ul>

          <div class="post-reactions">
            <button
              v-if="isAuthenticated"
              type="button"
              class="button"
              :class="{ 'button--secondary': !p.isLiked }"
              :aria-pressed="p.isLiked ? 'true' : 'false'"
              :disabled="likes.state.pending"
              @click="likes.toggle(source.api)"
            >
              {{ p.isLiked ? '♥ 좋아요 취소' : '♡ 좋아요' }} ({{ p.likeCount }})
            </button>
            <RouterLink v-else class="button button--secondary" :to="{ name: 'login' }">
              로그인하고 좋아요
            </RouterLink>
            <button type="button" class="button button--secondary" @click="copyShareLink">공유 (주소 복사)</button>
            <button v-if="canDeviceShare" type="button" class="button button--secondary" @click="shareWithDevice">
              기기로 공유
            </button>
          </div>
          <p class="visually-hidden" role="status">{{ likes.state.message }}</p>
          <p v-if="shareMessage" class="field-hint post-share-message" role="status">{{ shareMessage }}</p>
          <input
            v-if="shareFallback"
            class="input"
            type="text"
            readonly
            :value="shareUrl"
            aria-label="공유할 글 주소"
            @focus="$event.target.select()"
          />
          <div v-if="likes.state.error" class="post-action-error">
            <ApiErrorState :error="likes.state.error" :retryable="false" />
          </div>
        </article>

        <PostComments
          :key="p.postId"
          :api="source.api"
          :post-id="p.postId"
          :comment-count="p.commentCount"
          :authenticated="isAuthenticated"
          @count="onCommentCount"
          @sync-count="syncCommentCount"
        />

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
