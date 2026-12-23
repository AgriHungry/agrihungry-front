<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import { loginLocation } from '@/auth/routeGuard'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import PostManageSheet from '@/components/board/PostManageSheet.vue'
import PostPhotoViewer from '@/components/board/PostPhotoViewer.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useWide } from '@/composables/useWide'
import { useRefreshIndicator } from '@/features/ui/heldView'
import { formatListDate } from '@/features/posts/listDate'
import FollowButton from '@/components/profile/FollowButton.vue'
import { loadProfileSource } from '@/features/profile/profileSource'
import AsyncContent from '@/components/common/AsyncContent.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import { useAuthStore } from '@/stores/auth'
import { waitForAuthSettled } from '@/features/posts/authReady'
import PostComments from '@/components/board/PostComments.vue'
import { applyCommentCountDelta, createCountSync, mergeCommentCount } from '@/features/posts/commentEditing'
import { CATEGORY_LABELS, DEFAULT_POST_SORT, formatPostDateTime, pickListQuery } from '@/features/posts/postContract'
import { createLikeController, shareToDevice } from '@/features/posts/reactionActions'
import { postShareUrl } from '@/features/posts/reactionContract'
import { loadPostSource, setPostFlash, takePostFlash } from '@/features/posts/postSource'
import { cameFromList } from '@/router/postBack'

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

// 위 줄 링크: 768px 이상의 글자는 "게시판"이므로 "뒤로"로 보이는 폭에서만 이력으로 돌아간다. 새 탭 열기 같은 누름은 링크에 맡긴다.
function onTopBack(event, navigate) {
  const modified = event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
  if (!modified && globalThis.matchMedia?.('(max-width: 767px)').matches && cameFromList(router)) {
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
const reloading = ref(false)
const refreshing = useRefreshIndicator(reloading)
let controller = null
let left = false // 화면을 떠났다: 진행 중인 요청을 취소하고 새로 읽지 않는다
onBeforeUnmount(() => {
  left = true
  controller?.abort()
})

// 좋아요 (P-7·P-8). P-8은 204라 개수는 화면에서 1 줄인다(다음 조회 때 서버 값으로 맞춰짐).
const likes = createLikeController({
  state: shallowReactive({ pending: false, message: '', error: null }),
  getPost: () => post.value,
  setPost: (next) => (post.value = next),
})
const isAuthenticated = computed(() => auth.status === 'authenticated')

// 눌러서 켜졌을 때만 하트가 반응한다(SCRUM-173). 처음 그리기·다시 조회·남이 누른 수의 변화는 여기를 거치지 않는다.
const popped = ref(false)
async function onLike() {
  const before = post.value
  if (!before || likes.state.pending) return
  const loadOfClick = controller
  popped.value = false
  await likes.toggle(source.value.api)
  if (loadOfClick === controller) popped.value = !before.isLiked && post.value?.isLiked === true
}

async function load() {
  if (left || !source.value) return
  countController?.abort() // 이전 글의 댓글 수 재조회 응답은 새로 읽는 글에 반영하지 않는다
  likes.reset() // 이전 화면에서 보낸 좋아요의 늦은 응답은 새로 읽는 화면에 반영하지 않는다
  popped.value = false
  controller?.abort()
  controller = new AbortController()
  const { signal } = controller
  // 보이는 글이 있으면(이전·다음 글, 로그인 상태 변화) 그대로 두고 응답이 온 뒤 한 번에 바꾼다. 첫 진입만 불러오는 중이다.
  if (post.value) reloading.value = true
  else status.value = 'loading'
  error.value = null
  try {
    const result = await source.value.api.get(postId.value, { signal })
    if (signal.aborted) return
    post.value = result
    status.value = 'success'
    reloading.value = false
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    reloading.value = false
    post.value = null
    error.value = err
    status.value = 'error'
  }
}

onMounted(async () => {
  const loaded = await loadPostSource()
  if (left) return
  if (!loaded) {
    unavailable.value = true
    return
  }
  await waitForAuthSettled(auth)
  if (left) return
  source.value = loaded
  load()
})

// 이전/다음 이동(같은 화면, postId만 바뀜)과 로그인 상태 변화(isMine·canDelete가 viewer 기준) 때 다시 불러온다.
watch(postId, () => {
  if (route.name !== 'post-detail') return
  flash.value = null // 저장·알림 안내는 도착한 그 글의 것이다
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
function onFollowChanged({ memberId, isFollowing, followerCount }) {
  if (post.value?.author.memberId !== memberId) return
  post.value = { ...post.value, author: { ...post.value.author, isFollowing } }
  if (writer.value?.memberId === memberId && Number.isSafeInteger(followerCount)) {
    writer.value = { ...writer.value, followerCount }
  }
}

// 1200px 이상의 오른쪽 열 (v5.1 PC): 작성자 카드(M-7의 작성 글·팔로워 수)와 같은 품목의 다른 글(P-1 itemId).
// 좁은 폭에서는 요청하지 않는다. 실패하면 그 값·카드만 빠진다.
const side = useWide('(min-width: 1200px)')
const writer = shallowRef(null)
const related = shallowRef([])
const authorId = computed(() => (post.value && !post.value.author.withdrawn ? post.value.author.memberId : null))
let sideController = null
watch(
  [side, authorId, () => post.value?.postId],
  async ([wide, memberId]) => {
    sideController?.abort()
    if (!wide || !post.value) return
    sideController = new AbortController()
    const { signal } = sideController
    const { postId: shown, item } = post.value
    if (writer.value?.memberId !== memberId) writer.value = null
    if (memberId) {
      loadProfileSource()
        .then(({ api }) => api.getMember(memberId, { signal }))
        .then((member) => !signal.aborted && (writer.value = member))
        .catch(() => {})
    }
    if (!item) return (related.value = [])
    try {
      const page = await source.value.api.list({
        filters: { itemId: item.itemId, sort: DEFAULT_POST_SORT, page: 1 },
        size: 4,
        signal,
      })
      if (!signal.aborted) related.value = page.content.filter((p) => p.postId !== shown).slice(0, 3)
    } catch {
      if (!signal.aborted) related.value = []
    }
  },
  { immediate: true },
)
onBeforeUnmount(() => sideController?.abort())

// 삭제 (P-6). ⋮의 관리 시트에서 확인 창을 연다.
const managing = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const deleteError = shallowRef(null)
const manageButton = ref(null)
const wide = useWide()
const canManage = computed(() => status.value === 'success' && Boolean(post.value?.isMine || post.value?.canDelete))
const manageLabel = computed(() => (post.value?.isMine ? '내 글 관리' : '글 관리'))

async function closeSheet() {
  managing.value = false
  await nextTick()
  manageButton.value?.focus()
}
function askDelete() {
  // 다른 글을 읽는 동안에는 앞 글이 남아 보인다. 삭제 대상은 주소의 글이므로 확인 창을 열지 않는다.
  if (post.value?.postId !== postId.value) return closeSheet()
  deleteError.value = null
  managing.value = false
  confirming.value = true
}
async function cancelDelete() {
  confirming.value = false
  await nextTick()
  manageButton.value?.focus()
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
  <section class="post-detail" :class="{ 'post-detail--side': side }" aria-labelledby="post-title">
    <!-- v5.1: 767px 이하는 흰 위 줄(뒤로 · 게시글 · ⋮)이 헤더를 대신한다. 768px 이상은 "게시판" 링크만 남는다. -->
    <div class="sub-bar">
      <p class="board-back">
        <RouterLink v-slot="{ href, navigate }" :to="listTo" custom>
          <a :href="href" @click="onTopBack($event, navigate)">
            <span class="only-wide"><UiIcon name="back" :size="20" :stroke="2" />게시판</span>
            <span class="only-narrow"><UiIcon name="back" :stroke="2" /><span class="visually-hidden">뒤로</span></span>
          </a>
        </RouterLink>
      </p>
      <p class="sub-bar__title only-narrow">게시글</p>
      <button
        v-if="canManage && !wide"
        ref="manageButton"
        type="button"
        class="icon-button sub-bar__action"
        aria-haspopup="dialog"
        @click="managing = true"
      >
        <UiIcon name="more" :stroke="2.4" /><span class="visually-hidden">{{ manageLabel }}</span>
      </button>
    </div>
    <p v-if="flash" class="notice notice--result" role="status">{{ flash }}</p>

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
      error-title="글을 불러오지 못했습니다"
      :error-back="{ to: listTo, label: '게시판 목록으로' }"
      @retry="load"
    >
      <template #loading>
        <SkeletonBlock variant="post-detail" label="글을 불러오는 중입니다…" :count="2" />
      </template>
      <template #default="{ data: p }">
        <div class="post-columns held" :class="{ 'is-refreshing': refreshing }" :aria-busy="reloading">
          <div class="post-main">
            <article class="list-card post-article">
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
                <button
                  v-if="canManage && wide"
                  ref="manageButton"
                  type="button"
                  class="icon-button post-article__more"
                  aria-haspopup="dialog"
                  @click="managing = true"
                >
                  <UiIcon name="more" :stroke="2.4" /><span class="visually-hidden">{{ manageLabel }}</span>
                </button>
                <h1 id="post-title" class="page-title">{{ p.title }}</h1>

                <div class="post-article__who">
                  <img
                    v-if="p.author.profileImageUrl && !p.author.withdrawn"
                    class="post-article__avatar"
                    :src="p.author.profileImageUrl"
                    alt=""
                  />
                  <span v-else class="post-article__avatar" aria-hidden="true"><UiIcon name="user" :size="20" /></span>
                  <div class="post-article__byline">
                    <span v-if="p.author.withdrawn || !p.author.memberId" class="post-article__author">탈퇴한 회원</span>
                    <RouterLink
                      v-else
                      class="post-article__author"
                      :to="{ name: 'member-profile', params: { memberId: p.author.memberId } }"
                    >
                      {{ p.author.nickname }}
                    </RouterLink>
                    <span class="post-article__date">
                      <time :datetime="p.createdAt" :title="formatPostDateTime(p.createdAt)">{{ formatListDate(p.createdAt) }}</time>
                      <span class="post-article__views">조회 {{ p.viewCount }}</span>
                    </span>
                    <span v-if="p.edited" class="post-article__date post-article__date--edited">수정됨 {{ formatPostDateTime(p.updatedAt) }}</span>
                  </div>
                  <FollowButton
                    v-if="!side && profileApi && canFollow(p)"
                    :key="`${p.postId}-${p.author.memberId}`"
                    class="post-article__follow"
                    :api="profileApi"
                    :member-id="p.author.memberId"
                    :nickname="p.author.nickname"
                    :following="p.author.isFollowing"
                    @changed="onFollowChanged"
                  />
                </div>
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
                  class="post-reaction post-like"
                  :class="{ 'is-popping': popped }"
                  :aria-pressed="p.isLiked ? 'true' : 'false'"
                  :disabled="likes.state.pending"
                  @click="onLike"
                  @animationend="popped = false"
                >
                  <UiIcon name="heart" :size="20" />좋아요 {{ p.likeCount }}
                </button>
                <RouterLink v-else class="post-reaction post-like" :to="loginLocation(route.fullPath)">
                  <UiIcon name="heart" :size="20" /><span class="visually-hidden">로그인하고 </span>좋아요 {{ p.likeCount }}
                </RouterLink>
                <span class="post-reaction post-reaction--count"><UiIcon name="comment" :size="20" />댓글 {{ p.commentCount }}</span>
                <span class="post-reactions__share">
                  <button type="button" class="icon-button post-share" title="주소 복사" @click="copyShareLink">
                    <UiIcon name="link" :size="20" /><span class="visually-hidden">공유 (주소 복사)</span>
                  </button>
                  <button v-if="canDeviceShare" type="button" class="icon-button post-share" title="기기로 공유" @click="shareWithDevice">
                    <UiIcon name="share" :size="20" /><span class="visually-hidden">기기로 공유</span>
                  </button>
                </span>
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
          </div>

          <aside v-if="side" class="post-side" aria-label="글쓴이와 관련 글">
            <div v-if="authorId" class="list-card post-writer">
              <img v-if="p.author.profileImageUrl" class="post-writer__avatar" :src="p.author.profileImageUrl" alt="" />
              <span v-else class="post-writer__avatar" aria-hidden="true"><UiIcon name="user" :size="28" /></span>
              <RouterLink class="post-writer__name" :to="{ name: 'member-profile', params: { memberId: authorId } }">
                {{ p.author.nickname }}
              </RouterLink>
              <p class="post-writer__stats">
                <template v-if="writer?.memberId === authorId">작성 글 {{ writer.postCount }} · 팔로워 {{ writer.followerCount }}</template>
              </p>
              <FollowButton
                v-if="profileApi && canFollow(p)"
                :key="`${p.postId}-${authorId}`"
                class="post-writer__follow"
                :api="profileApi"
                :member-id="authorId"
                :nickname="p.author.nickname"
                :following="p.author.isFollowing"
                @changed="onFollowChanged"
              />
            </div>
            <div v-if="p.item && related.length" class="list-card post-related">
              <h2>#{{ p.item.name }} 다른 글</h2>
              <ul>
                <li v-for="other in related" :key="other.postId">
                  <RouterLink :to="detailTo(other.postId)">{{ other.title }}</RouterLink>
                  <p>댓글 {{ other.commentCount }} · {{ formatListDate(other.createdAt) }}</p>
                </li>
              </ul>
            </div>
          </aside>
        </div>
      </template>
    </AsyncContent>

    <PostManageSheet
      v-if="managing && post"
      :edit-to="post.isMine ? { name: 'post-edit', params: { postId: post.postId }, query: listQuery } : null"
      :can-delete="post.canDelete"
      :title="post.isMine ? '내 게시글 관리' : '게시글 관리'"
      :subject="post.title"
      @delete="askDelete"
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

  </section>
</template>
