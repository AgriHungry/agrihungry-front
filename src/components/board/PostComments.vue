<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import CommentField from '@/components/board/CommentField.vue'
import { replaceComment, startCommentEdit, submitCommentEdit } from '@/features/posts/commentEditing'
import { formatPostDateTime } from '@/features/posts/postContract'
import {
  COMMENT_PAGE_SIZE,
  buildCommentBody,
  describeCommentError,
  validateCommentContent,
} from '@/features/posts/reactionContract'

/**
 * 게시글 댓글 (SCRUM-35, BE R-1~R-4·M-14).
 * - 목록 R-1: page 번호(1부터), createdAt 오름차순. 삭제 댓글은 자리만 남는다("삭제된 댓글입니다").
 * - 작성 R-2: D09(LF 정규화, 1~500 코드포인트, 공백만 거부). 실패해도 입력은 유지. 작성 뒤 마지막 페이지로 이동.
 * - 입력 칸·언급 자동완성(M-14)은 작성과 수정이 CommentField를 함께 쓴다. 본문에서 `@닉네임`을 지우면 그 언급은 보내지 않는다.
 * - 수정 R-4(SCRUM-87): canEdit일 때만 "수정하기"(없는 옛 응답이면 안 보임). 그 댓글 자리에서 열리고 한 번에 한 댓글만 열린다.
 *   저장하면 응답으로 그 댓글만 바꾼다(목록을 다시 불러오지 않는다). 동작 규칙은 commentEditing.js.
 * - 삭제 R-3: canDelete일 때만 버튼(확인 후, 글 삭제와 같은 확인 모양). 최종 권한은 서버(403).
 * - 제목의 댓글 수는 글 상세의 commentCount(삭제 제외)를 그대로 쓴다. 목록의 totalElements는 삭제 자리를 포함하므로 페이지 계산에만 쓴다.
 */
const props = defineProps({
  api: { type: Object, required: true },
  postId: { type: Number, required: true },
  authenticated: { type: Boolean, default: false },
  commentCount: { type: Number, required: true }, // 글의 commentCount (삭제된 댓글 제외)
})
const emit = defineEmits(['count'])

const page = ref(1)
const result = shallowRef(null)
const status = ref('idle') // idle | loading | success | error
const loadError = shallowRef(null)
let listController = null

async function load(target = page.value) {
  listController?.abort()
  listController = new AbortController()
  const { signal } = listController
  status.value = 'loading'
  loadError.value = null
  try {
    const data = await props.api.listComments(props.postId, { page: target, size: COMMENT_PAGE_SIZE, signal })
    if (signal.aborted) return
    // 삭제 등으로 마지막 페이지가 비면 실제 마지막 페이지로 다시 요청
    if (data.content.length === 0 && target > 1 && data.totalPages >= 1 && target > data.totalPages) {
      return load(data.totalPages)
    }
    page.value = target
    result.value = data
    status.value = 'success'
    // 수정하던 댓글이 새 목록에 없으면(페이지 이동·삭제) 수정 상태를 닫는다
    if (draft.value && !data.content.some((c) => c.commentId === draft.value.commentId && !c.deleted)) closeEdit()
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    loadError.value = err
    status.value = 'error'
  }
}

onMounted(() => load(1))
watch(
  () => props.authenticated,
  () => {
    closeEdit() // isMine·canDelete·canEdit가 viewer 기준이라 열린 수정 칸도 닫는다
    load()
  },
)

// ---- 작성
const content = ref('')
const contentError = ref('')
const submitError = shallowRef(null)
const submitting = ref(false)
const selectedMentions = ref([]) // [{ memberId, nickname }]
const createField = ref(null)

async function onSubmit() {
  if (submitting.value) return
  submitError.value = null
  contentError.value = validateCommentContent(content.value) ?? ''
  if (contentError.value) {
    createField.value?.focus()
    return
  }
  submitting.value = true
  createField.value?.closeMentions()
  try {
    await props.api.createComment(props.postId, buildCommentBody(content.value, selectedMentions.value))
    content.value = ''
    selectedMentions.value = []
    emit('count', 1)
    const total = (result.value?.totalElements ?? 0) + 1
    await load(Math.max(1, Math.ceil(total / COMMENT_PAGE_SIZE)))
  } catch (err) {
    const message = describeCommentError(err)
    if (message) contentError.value = message
    else submitError.value = err
  } finally {
    submitting.value = false
  }
}

// ---- 수정 (R-4). 한 번에 한 댓글만: draft가 있으면 그 댓글이 수정 상태다.
const draft = ref(null) // { commentId, content, selected, pinned, withdrawnMentions, original }
const editField = ref(null)
const editError = ref('')
const editFailure = shallowRef(null)
const saving = ref(false)
const editStatus = ref('') // 스크린리더용 결과 안내

const editPinnedActive = computed(
  () => draft.value?.selected.some((m) => draft.value.pinned.includes(m.memberId)) ?? false,
)

function focusEditButton(commentId) {
  nextTick(() => document.getElementById(`comment-edit-btn-${commentId}`)?.focus())
}

function closeEdit() {
  editField.value?.closeMentions()
  draft.value = null
  editError.value = ''
  editFailure.value = null
}

async function startEdit(comment) {
  if (saving.value || draft.value) return
  confirmingId.value = null
  editStatus.value = ''
  draft.value = { commentId: comment.commentId, ...startCommentEdit(comment) }
  editError.value = ''
  editFailure.value = null
  await nextTick()
  editField.value?.focus()
}

function cancelEdit() {
  if (saving.value || !draft.value) return
  const { commentId } = draft.value
  closeEdit()
  editStatus.value = '수정을 취소했습니다.'
  focusEditButton(commentId)
}

async function onSaveEdit() {
  const target = draft.value
  if (saving.value || !target) return
  const { commentId } = target
  editError.value = ''
  editFailure.value = null
  saving.value = true
  editField.value?.closeMentions()
  const outcome = await submitCommentEdit(props.api, props.postId, commentId, target)
  saving.value = false
  if (draft.value !== target) return // 응답 전에 수정 상태가 닫혔다(페이지 이동·로그인 변경)
  if (outcome.status === 'saved') {
    result.value = replaceComment(result.value, outcome.comment) // 그 댓글만 바꾼다
    closeEdit()
    editStatus.value = '댓글을 수정했습니다.'
    focusEditButton(commentId)
  } else if (outcome.status === 'unchanged') {
    closeEdit()
    editStatus.value = '변경한 내용이 없어 수정을 닫았습니다.'
    focusEditButton(commentId)
  } else if (outcome.status === 'gone') {
    closeEdit()
    notice.value = outcome.message
    await load() // 그 사이 삭제된 댓글: 안내 뒤 목록을 다시 불러온다
  } else if (outcome.status === 'error') {
    editFailure.value = outcome.error
  } else {
    editError.value = outcome.message // invalid·rejected: 입력은 그대로 둔다
    editField.value?.focus()
  }
}

// ---- 삭제 (글 삭제와 같은 확인 모양: 취소가 앞, 삭제하기는 위험 색)
const confirmingId = ref(null)
const deletingId = ref(null)
const deleteError = shallowRef(null)
const notice = ref('')
const confirmRef = ref(null)

async function askDelete(commentId) {
  confirmingId.value = commentId
  await nextTick()
  confirmRef.value?.focus()
}

function cancelDelete() {
  const commentId = confirmingId.value
  confirmingId.value = null
  nextTick(() => document.getElementById(`comment-delete-btn-${commentId}`)?.focus())
}

async function onDelete(commentId) {
  if (deletingId.value) return
  deletingId.value = commentId
  deleteError.value = null
  notice.value = ''
  try {
    await props.api.deleteComment(props.postId, commentId)
    emit('count', -1)
    notice.value = '댓글을 삭제했습니다.'
  } catch (err) {
    if (err?.code === 'COMMENT_NOT_FOUND') notice.value = describeCommentError(err)
    else deleteError.value = err
  } finally {
    deletingId.value = null
    confirmingId.value = null
  }
  await load()
}

onBeforeUnmount(() => {
  listController?.abort()
})

const totalPages = computed(() => result.value?.totalPages ?? 0)
const numberOf = (index) => (page.value - 1) * COMMENT_PAGE_SIZE + index + 1
</script>

<template>
  <section class="panel post-comments" aria-labelledby="comments-title">
    <div class="post-comments__head">
      <h2 id="comments-title">댓글 ({{ commentCount }})</h2>
      <span class="post-comments__order">등록순</span>
    </div>

    <p v-if="status === 'loading' && !result" class="muted" role="status">댓글을 불러오는 중입니다…</p>
    <div v-else-if="status === 'error'">
      <ApiErrorState :error="loadError" :retryable="true" @retry="load()" />
    </div>

    <template v-if="result">
      <p v-if="result.content.length === 0" class="muted post-comments__empty">아직 댓글이 없습니다.</p>
      <ol v-else class="post-comment-list" :aria-busy="status === 'loading'">
        <li v-for="(c, index) in result.content" :key="c.commentId" class="post-comment">
          <template v-if="c.deleted">
            <p class="muted">삭제된 댓글입니다.</p>
          </template>
          <template v-else>
            <div class="post-comment__head">
              <img
                v-if="c.author.profileImageUrl && !c.author.withdrawn"
                class="avatar avatar--small"
                :src="c.author.profileImageUrl"
                alt=""
              />
              <span v-else class="avatar avatar--small avatar--empty" aria-hidden="true">{{
                c.author.withdrawn ? '' : [...c.author.nickname][0]
              }}</span>
              <p class="post-comment__meta">
                <strong v-if="c.author.withdrawn || !c.author.memberId" class="post-comment__author">탈퇴한 회원</strong>
                <RouterLink
                  v-else
                  class="post-comment__author"
                  :to="{ name: 'member-profile', params: { memberId: c.author.memberId } }"
                >
                  {{ c.author.nickname }}
                </RouterLink>
                <span>{{ formatPostDateTime(c.createdAt) }}</span>
                <span v-if="c.edited">수정됨 {{ formatPostDateTime(c.updatedAt) }}</span>
              </p>
            </div>

            <form
              v-if="draft && draft.commentId === c.commentId"
              class="form post-comment__edit"
              novalidate
              :aria-busy="saving"
              @submit.prevent="onSaveEdit"
            >
              <div v-if="editFailure" class="post-action-error">
                <ApiErrorState :error="editFailure" :retryable="false" />
                <p class="field-hint">입력한 내용은 그대로 남아 있습니다.</p>
              </div>
              <CommentField
                :id="`comment-edit-${c.commentId}`"
                :ref="(el) => (editField = el)"
                v-model="draft.content"
                v-model:mentions="draft.selected"
                label="댓글 수정"
                :api="api"
                :pinned="draft.pinned"
                :error="editError"
                :disabled="saving"
                @input="editError = ''"
                @escape="cancelEdit"
              />
              <p v-if="editPinnedActive" class="field-hint">
                본문에 @표시가 없는 기존 언급도 그대로 유지됩니다. 빼려면 언급 옆의 ×를 누르세요.
              </p>
              <p v-if="draft.withdrawnMentions" class="field-hint">탈퇴한 회원의 언급은 저장하면 사라집니다.</p>
              <div class="toolbar post-comment__edit-buttons">
                <button class="button" type="submit" :disabled="saving">{{ saving ? '저장 중…' : '저장' }}</button>
                <button type="button" class="button button--secondary" :disabled="saving" @click="cancelEdit">취소</button>
              </div>
            </form>
            <template v-else>
              <p class="post-comment__body">{{ c.content }}</p>
              <p v-if="c.mentions.length" class="field-hint post-comment__mentions">
                언급:
                <template v-for="(m, i) in c.mentions" :key="i">
                  <template v-if="i">, </template>
                  <span v-if="m.memberId === null">@{{ m.nickname }}</span>
                  <RouterLink v-else :to="{ name: 'member-profile', params: { memberId: m.memberId } }">@{{ m.nickname }}</RouterLink>
                </template>
              </p>
              <div v-if="c.canEdit || c.canDelete" class="toolbar post-comment__actions">
                <template v-if="confirmingId === c.commentId">
                  <div
                    :ref="(el) => (confirmRef = el)"
                    class="post-confirm"
                    role="alertdialog"
                    :aria-labelledby="`comment-delete-text-${c.commentId}`"
                    tabindex="-1"
                  >
                    <div :id="`comment-delete-text-${c.commentId}`">
                      <p class="post-confirm__title">이 댓글을 삭제할까요?</p>
                      <p class="post-confirm__message">삭제한 댓글은 되돌릴 수 없습니다.</p>
                    </div>
                    <div class="post-confirm__buttons">
                      <button type="button" class="button button--secondary" :disabled="deletingId !== null" @click="cancelDelete">
                        취소
                      </button>
                      <button
                        type="button"
                        class="button button--danger-solid"
                        :disabled="deletingId !== null"
                        @click="onDelete(c.commentId)"
                      >
                        {{ deletingId === c.commentId ? '삭제 중…' : '삭제하기' }}
                      </button>
                    </div>
                  </div>
                </template>
                <template v-else>
                  <button
                    v-if="c.canEdit"
                    :id="`comment-edit-btn-${c.commentId}`"
                    type="button"
                    class="button button--secondary"
                    :aria-label="`${numberOf(index)}번째 댓글 수정하기`"
                    :disabled="draft !== null || saving"
                    @click="startEdit(c)"
                  >
                    수정하기
                  </button>
                  <button
                    v-if="c.canDelete"
                    :id="`comment-delete-btn-${c.commentId}`"
                    type="button"
                    class="button button--secondary"
                    :aria-label="`${numberOf(index)}번째 댓글 삭제`"
                    @click="askDelete(c.commentId)"
                  >
                    삭제
                  </button>
                </template>
              </div>
            </template>
          </template>
        </li>
      </ol>
      <p v-if="notice" class="field-hint" role="status">{{ notice }}</p>
      <div v-if="deleteError" class="post-action-error">
        <ApiErrorState :error="deleteError" :retryable="false" />
      </div>

      <nav v-if="totalPages > 1" class="toolbar board-pager" aria-label="댓글 페이지">
        <button type="button" class="button button--secondary" :disabled="page <= 1 || status === 'loading'" @click="load(page - 1)">
          이전
        </button>
        <span>{{ page }} / {{ totalPages }}</span>
        <button
          type="button"
          class="button button--secondary"
          :disabled="page >= totalPages || status === 'loading'"
          @click="load(page + 1)"
        >
          다음
        </button>
      </nav>
    </template>
    <p class="visually-hidden" role="status">{{ editStatus }}</p>

    <form v-if="authenticated" class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <div v-if="submitError" class="post-action-error">
        <ApiErrorState :error="submitError" :retryable="false" />
        <p class="field-hint">입력한 댓글은 그대로 남아 있습니다.</p>
      </div>
      <CommentField
        id="comment"
        ref="createField"
        v-model="content"
        v-model:mentions="selectedMentions"
        label="댓글 쓰기"
        :api="api"
        :error="contentError"
        :disabled="submitting"
        @input="contentError = ''"
      />
      <div class="toolbar">
        <button class="button" type="submit" :disabled="submitting">{{ submitting ? '등록 중…' : '댓글 등록' }}</button>
      </div>
    </form>
    <p v-else class="muted">
      댓글을 쓰려면 <RouterLink :to="{ name: 'login' }">로그인</RouterLink>해 주세요.
    </p>
  </section>
</template>
