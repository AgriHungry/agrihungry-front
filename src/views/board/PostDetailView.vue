<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import PostManageSheet from '@/components/board/PostManageSheet.vue'
import PostPhotoViewer from '@/components/board/PostPhotoViewer.vue'
import FollowButton from '@/components/profile/FollowButton.vue'
import { loadProfileSource } from '@/features/profile/profileSource'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import { useAuthStore } from '@/stores/auth'
import { waitForAuthSettled } from '@/features/posts/authReady'
import PostComments from '@/components/board/PostComments.vue'
import { applyCommentCountDelta, createCountSync, mergeCommentCount } from '@/features/posts/commentEditing'
import { CATEGORY_LABELS, formatPostDateTime, pickListQuery } from '@/features/posts/postContract'
import { createLikeController, shareToDevice } from '@/features/posts/reactionActions'
import { postShareUrl } from '@/features/posts/reactionContract'
import { loadPostSource, setPostFlash, takePostFlash } from '@/features/posts/postSource'
import { cameFromNotifications } from '@/router/postBack'

/**
 * C 게시글 상세 (P-2, 선택 인증). 이전 글 = 더 오래된 글, 다음 글 = 더 새로운 글 (없으면 비활성).
 * 목록 필터 query를 그대로 받아 목록 복귀·이전/다음 이동·수정 화면에 넘긴다.
 * 수정 링크는 isMine, 삭제 버튼은 canDelete일 때만 보인다. 최종 권한은 서버가 판단한다(403 AUTH_FORBIDDEN 표시).
 * SCRUM-100: 767px 이하의 내 글은 위 줄의 "내 글 관리" 시트에서 수정·삭제한다. 삭제는 어느 폭에서나 가운데 확인 창을 거친다.
 * 팔로우(M-12·M-13)는 로그인 상태에서 탈퇴하지 않은 다른 회원의 글에만 보이고, 초기 상태는 P-2 author.isFollowing이다.
 * SCRUM-105: 767px 이하의 "← 뒤로"는 알림 목록에서 온 경우에만 알림 목록으로 돌아간다. 그 밖은 게시판 목록이다.
 * SCRUM-35: 첨부 이미지(공개 /content 주소), 좋아요 P-7·P-8, 댓글 R-1~R-4(PostComments), 공유(주소 복사·기기 공유, BE API 없음).
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const postId = computed(() => Number(route.params.postId))
const listQuery = computed(() => pickListQuery(route.query))
const listTo = computed(() => ({ name: 'board', query: listQuery.value }))
const detailTo = (id) => ({ name: 'post-detail', params: { postId: id }, query: listQuery.value })

// 위 줄 링크: 768px 이상의 글자는 "게시판 목록으로"이므로 "← 뒤로"로 보이는 폭에서만 이력으로 돌아간다. 새 탭 열기 같은 누름은 링크에 맡긴다.
function onTopBack(event, navigate) {
  const modified = event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
  if (!modified && globalThis.matchMedia?.('(max-width: 767px)').matches && cameFromNotifications(router)) {
    event.preventDefault()
    return router.back()
  }
  return navigate(event)
}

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
const isAuthenticated = computed(() => auth.status === 'authenticated')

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
  managing.value = false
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
  () => auth.status,
  (next, prev) => {
    if (prev !== 'initializing' && next !== 'initializing' && next !== prev) {
      // isMine·canDelete가 바뀌므로 열린 시트·확인 창은 닫는다.
      managing.value = false
      if (!deleting.value) confirming.value = false
      load()
    }
  },
)

// 팔로우: 프로필 화면과 같은 FollowButton·데이터 소스를 쓴다. 비로그인·내 글·탈퇴한 작성자, 값이 없으면 그리지 않는다.
const profileApi = shallowRef(null)
const canFollow = (p) =>
  isAuthenticated.value &&
  !p.isMine &&
  !p.author.withdrawn &&
  Boolean(p.author.memberId) &&
  typeof p.author.isFollowing === 'boolean'
watch(
  () => Boolean(post.value && canFollow(post.value)),
  async (needed) => {
    if (needed && !profileApi.value) profileApi.value = (await loadProfileSource()).api
  },
)
function onFollowChanged({ memberId, isFollowing }) {
  if (post.value?.author.memberId !== memberId) return
  post.value = { ...post.value, author: { ...post.value.author, isFollowing } }
}

// 삭제 (P-6). 767px 이하는 "내 글 관리" 시트에서, 768px 이상은 화면 안의 버튼에서 확인 창을 연다.
const managing = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const deleteError = shallowRef(null)
const manageButton = ref(null)
let opener = null // 확인 창을 닫은 뒤 초점을 돌려놓을 버튼

async function closeSheet() {
  managing.value = false
  await nextTick()
  manageButton.value?.focus()
}
function askDelete(from) {
  deleteError.value = null
  opener = from ?? manageButton.value
  managing.value = false
  confirming.value = true
}
async function cancelDelete() {
  confirming.value = false
  await nextTick()
  opener?.focus()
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
    await cancelDelete()
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <section class="post-detail" aria-labelledby="post-title">
    <!-- 시안 C2·C3의 위 줄. 768px 이상에서는 "← 게시판 목록으로" 링크만 보인다. -->
    <div class="post-topbar">
      <p class="board-back">
        <RouterLink v-slot="{ href, navigate }" :to="listTo" custom>
          <a :href="href" @click="onTopBack($event, navigate)">
            <span class="only-wide">← 게시판 목록으로</span><span class="only-narrow">← 뒤로</span>
          </a>
        </RouterLink>
      </p>
      <p class="post-topbar__title only-narrow">게시글 보기</p>
      <button
        v-if="status === 'success' && post?.isMine"
        ref="manageButton"
        type="button"
        class="button post-topbar__action only-narrow"
        aria-haspopup="dialog"
        @click="managing = true"
      >
        내 글 관리
      </button>
    </div>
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
              <img
                v-if="p.author.profileImageUrl && !p.author.withdrawn"
                class="avatar avatar--small"
                :src="p.author.profileImageUrl"
                alt=""
              />
              <span v-else class="avatar avatar--small avatar--empty" aria-hidden="true">{{
                p.author.withdrawn ? '' : [...p.author.nickname][0]
              }}</span>
              <div class="post-article__byline">
                <span v-if="p.author.withdrawn || !p.author.memberId" class="post-article__author">탈퇴한 회원</span>
                <RouterLink
                  v-else
                  class="post-article__author"
                  :to="{ name: 'member-profile', params: { memberId: p.author.memberId } }"
                >
                  {{ p.author.nickname }}
                </RouterLink>
                <span class="post-article__date">{{ formatPostDateTime(p.createdAt) }}<span class="only-narrow"> · 조회 {{ p.viewCount }}</span></span>
                <span v-if="p.edited" class="post-article__date">수정됨 {{ formatPostDateTime(p.updatedAt) }}</span>
              </div>
              <FollowButton
                v-if="profileApi && canFollow(p)"
                :key="`${p.postId}-${p.author.memberId}`"
                class="post-article__follow"
                :api="profileApi"
                :member-id="p.author.memberId"
                :nickname="p.author.nickname"
                :following="p.author.isFollowing"
                @changed="onFollowChanged"
              />
              <!-- 768px 이상의 수정·삭제. 767px 이하의 내 글은 위 줄의 "내 글 관리" 시트를 쓴다(남의 글을 지울 수 있는 경우는 여기 남는다). -->
              <div
                v-if="p.isMine || p.canDelete"
                class="post-actions"
                :class="{ 'post-actions--mine': p.isMine }"
                role="group"
                :aria-label="p.isMine ? '내 글 관리' : '글 관리'"
              >
                <RouterLink
                  v-if="p.isMine"
                  class="button button--secondary"
                  :to="{ name: 'post-edit', params: { postId: p.postId }, query: listQuery }"
                >
                  수정하기
                </RouterLink>
                <button
                  v-if="p.canDelete"
                  type="button"
                  class="button button--danger"
                  aria-haspopup="dialog"
                  @click="askDelete($event.currentTarget)"
                >
                  삭제하기
                </button>
              </div>
            </div>
            <p class="post-card__stats post-article__stats">
              조회 {{ p.viewCount }}<span class="post-article__counts"> · 좋아요 {{ p.likeCount }} · 댓글 {{ p.commentCount }}</span>
            </p>
          </div>

          <div v-if="deleteError" class="post-action-error">
            <ApiErrorState :error="deleteError" :retryable="false" />
          </div>

          <div class="post-content">{{ p.content }}</div>

          <PostPhotoViewer v-if="p.images.length" :key="p.postId" :images="p.images" />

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

    <PostManageSheet
      v-if="managing && post"
      :edit-to="post.isMine ? { name: 'post-edit', params: { postId: post.postId }, query: listQuery } : null"
      :can-delete="post.canDelete"
      @delete="askDelete()"
      @close="closeSheet"
    />
    <ConfirmDialog
      v-if="confirming"
      title="이 게시글을 삭제할까요?"
      message="삭제하면 게시판에서 사라지며 다시 되돌릴 수 없어요."
      :busy="deleting"
      @cancel="cancelDelete"
      @confirm="onDelete"
    />

    <p v-if="status === 'error'" class="board-back">
      <RouterLink :to="listTo" class="button button--secondary">게시판 목록으로</RouterLink>
    </p>
  </section>
</template>
