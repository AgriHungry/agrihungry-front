<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { isAbortError, isSaveOutcomeUnknown } from '@/api/ApiError'
import { loginLocation } from '@/auth/routeGuard'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import CommentField from '@/components/board/CommentField.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { createIdempotencyKey } from '@/features/posts/idempotencyKey'
import { formatListDate } from '@/features/posts/listDate'
import {
  createListSync,
  editOutcomeEffects,
  guardLeave,
  isEditDirty,
  settleDeleteConfirm,
  startCommentEdit,
  submitCommentEdit,
} from '@/features/posts/commentEditing'
import { formatPostDateTime } from '@/features/posts/postContract'
import {
  COMMENT_PAGE_SIZE,
  buildCommentBody,
  describeCommentError,
  splitCommentContent,
  validateCommentContent,
  validateMentionCount,
} from '@/features/posts/reactionContract'

/**
 * 게시글 댓글 (SCRUM-35, BE R-1~R-4·M-14).
 * - 목록 R-1: page 번호(1부터), createdAt 오름차순. 삭제 댓글은 자리만 남는다("삭제된 댓글입니다").
 * - 작성 R-2: D09(LF 정규화, 1~500 코드포인트, 공백만 거부). 실패해도 입력은 유지. 작성 뒤 마지막 페이지로 이동.
 *   결과를 알 수 없이 실패하면(isSaveOutcomeUnknown) 입력을 둔 채 마지막 페이지를 조용히 다시 읽고 중복 등록을 말린다(SCRUM-175).
 * - 입력 칸·언급 자동완성(M-14)은 작성과 수정이 CommentField를 함께 쓴다. 본문에서 `@닉네임`을 지우면 그 언급은 보내지 않는다.
 * - 수정 R-4(SCRUM-87): canEdit일 때만 "수정하기"(없는 옛 응답이면 안 보임). 그 댓글 자리에서 열리고 한 번에 한 댓글만 열린다.
 *   저장하면 응답으로 그 댓글만 바꾼다(목록을 다시 불러오지 않는다). 동작 규칙은 commentEditing.js.
 * - 삭제 R-3: canDelete일 때만 버튼(글 삭제와 같은 가운데 확인 창 ConfirmDialog를 거친다). 최종 권한은 서버(403).
 * - 작성 칸은 어느 폭에서나 목록 위다(v5.1, SCRUM-132). 읽기·초점 순서가 보이는 순서와 같다.
 * - 답글은 R-2 계약에 없어 두지 않는다. 첫 불러오기만 스켈레톤이고 그 뒤에는 이전 목록을 둔 채 바꾼다.
 * - 제목의 댓글 수는 글 상세의 commentCount(삭제 제외)를 그대로 쓴다. 목록의 totalElements는 삭제 자리를 포함하므로 페이지 계산에만 쓴다.
 *   목록을 다시 불러온 뒤에는 `sync-count`로 글을 조용히 다시 읽게 해 서버의 현재 값과 맞춘다(처음 불러올 때는 글을 방금 읽었으므로 생략).
 * - 수정 중 입력 보호: 입력이 바뀐 상태에서 페이지 이동·새 댓글 등록을 하면 화면 안 확인(계속 수정 / 버리고 진행)을 받는다.
 *   저장 요청 중에는 목록을 바꾸는 동작(이동·작성·삭제·다른 수정)을 막는다. 규칙은 commentEditing.js(guardLeave).
 * - 저장 결과는 목록 재조회가 어느 순서로 끝나도 옛 값으로 덮이지 않는다(createListSync).
 */
const props = defineProps({
  api: { type: Object, required: true },
  postId: { type: Number, required: true },
  authenticated: { type: Boolean, default: false },
  commentCount: { type: Number, required: true }, // 글의 commentCount (삭제된 댓글 제외)
})
const emit = defineEmits(['count', 'sync-count'])
const route = useRoute()

const page = ref(1)
const result = shallowRef(null)
const status = ref('idle') // idle | loading | success | error
const loadError = shallowRef(null)
let listController = null
const listSync = createListSync()

// quiet: 이전 목록·상태를 둔 채 읽고, 실패해도 새 오류를 띄우지 않는다. target보다 뒤에 쪽이 있으면 마지막 쪽까지 간다.
async function load(target = page.value, { sync = true, quiet = false } = {}) {
  listController?.abort()
  listController = new AbortController()
  const { signal } = listController
  const token = listSync.begin()
  if (!quiet) {
    status.value = 'loading'
    loadError.value = null
  }
  try {
    const data = await props.api.listComments(props.postId, { page: target, size: COMMENT_PAGE_SIZE, signal })
    if (signal.aborted) return
    // 삭제 등으로 마지막 페이지가 비면 실제 마지막 페이지로 다시 요청
    if (data.content.length === 0 && target > 1 && data.totalPages >= 1 && target > data.totalPages) {
      return load(data.totalPages, { sync, quiet })
    }
    if (quiet && data.totalPages > target) return load(data.totalPages, { sync, quiet })
    page.value = target
    result.value = listSync.apply(data, token) // PATCH 반영 전에 만들어진 응답이면 저장한 댓글을 다시 얹는다
    status.value = 'success'
    loadError.value = null
    // 수정하던 댓글이 새 목록에 없으면(그 사이 삭제) 수정 상태를 닫는다. 쓰던 내용이 있었다면 말없이 닫지 않고 알린다.
    if (draft.value && !data.content.some((c) => c.commentId === draft.value.commentId && !c.deleted)) {
      const hadInput = isEditDirty(draft.value)
      closeEdit()
      if (hadInput) notice.value = '수정하던 댓글이 목록에서 없어져 수정을 닫았습니다.'
      focusHeading()
    }
    if (sync) emit('sync-count') // 제목의 수를 서버의 현재 값과 맞춘다
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    if (quiet) {
      // 조용한 읽기가 진행 중이던 읽기를 끊은 경우에만 상태를 마무리한다(불러오는 중에 멈추지 않게).
      if (status.value !== 'loading') return
      if (result.value) return void (status.value = 'success')
    }
    loadError.value = err
    status.value = 'error'
  }
}

onMounted(() => load(1, { sync: false })) // 글은 방금 읽었으므로 수를 다시 맞추지 않는다

watch(
  () => props.authenticated,
  () => {
    // isMine·canDelete·canEdit가 viewer 기준이라 열린 수정 칸도 닫는다. 쓰던 내용이 있었다면 알린다.
    if (isEditDirty(draft.value)) notice.value = '로그인 상태가 바뀌어 수정을 닫았습니다.'
    closeEdit()
    if (deletingId.value === null) confirmingId.value = null // canDelete가 바뀌므로 확인 창도 닫는다
    load()
  },
)

// ---- 작성
const content = ref('')
const contentError = ref('')
const submitError = shallowRef(null)
const submitting = ref(false)
const outcomeUnknown = ref(false) // 등록 요청의 결과를 알 수 없었다
const selectedMentions = ref([]) // [{ memberId, nickname }]
const createField = ref(null)
// SCRUM-176: 입력 한 건에 키 하나. 실패 뒤 다시 보낼 때는 같은 키, 저장에 성공하거나 글이 바뀌면 새 키.
let createKey = createIdempotencyKey()
watch(
  () => props.postId,
  () => {
    createKey = createIdempotencyKey()
  },
)

function onSubmit() {
  if (submitting.value || saving.value) return
  submitError.value = null
  outcomeUnknown.value = false
  contentError.value =
    validateCommentContent(content.value) ?? validateMentionCount(content.value, selectedMentions.value) ?? ''
  if (contentError.value) {
    createField.value?.focus()
    return
  }
  // 등록하면 마지막 페이지로 넘어가 수정 칸이 사라질 수 있다 — 쓰던 수정이 있으면 먼저 확인
  requestLeave(createComment)
}

async function createComment() {
  notice.value = ''
  submitting.value = true
  createField.value?.closeMentions()
  try {
    const body = buildCommentBody(content.value, selectedMentions.value)
    await props.api.createComment(props.postId, body, { idempotencyKey: createKey })
    createKey = createIdempotencyKey()
    content.value = ''
    selectedMentions.value = []
    emit('count', 1)
    const total = (result.value?.totalElements ?? 0) + 1
    await load(Math.max(1, Math.ceil(total / COMMENT_PAGE_SIZE)))
    // 작성 칸이 목록 위에 있으므로 새 댓글(마지막 줄)이 화면 밖일 수 있어 보이게 한다.
    await nextTick()
    document.querySelector?.('.post-comment:last-child')?.scrollIntoView?.({ block: 'nearest' })
  } catch (err) {
    const message = describeCommentError(err)
    if (message) contentError.value = message
    else if (isSaveOutcomeUnknown(err)) {
      outcomeUnknown.value = true
      const total = (result.value?.totalElements ?? 0) + 1
      // 기다리지 않는다: 통신이 멈춰 있으면 안내가 뜬 뒤에도 입력 칸과 버튼이 재조회 제한 시간만큼 꺼져 있게 된다.
      void load(Math.max(1, Math.ceil(total / COMMENT_PAGE_SIZE)), { quiet: true })
    } else submitError.value = err
  } finally {
    submitting.value = false
  }
}

/** 본문 안의 `@닉네임`을 링크 조각으로 나눈 표시 값(SCRUM-148). 본문에서 못 찾은 언급만 unmatched로 남아 "언급:" 줄에 나온다. */
function commentView(c) {
  return splitCommentContent(c.content, c.mentions)
}

// ---- 수정 (R-4). 한 번에 한 댓글만: draft가 있으면 그 댓글이 수정 상태다.
const draft = ref(null) // { commentId, content, selected, pinned, withdrawnMentions, original }
const editField = ref(null)
const editError = ref('')
const editFailure = shallowRef(null)
const saving = ref(false)
const editStatus = ref('') // 스크린리더용 결과 안내
const leaveConfirm = ref(false) // 수정 중인 입력을 버리고 진행할지 묻는 화면 안 확인
const leaveRef = ref(null)
let pendingLeave = null

const editPinnedActive = computed(
  () => draft.value?.selected.some((m) => draft.value.pinned.includes(m.memberId)) ?? false,
)

function focusEditButton(commentId) {
  nextTick(() => document.getElementById(`comment-edit-btn-${commentId}`)?.focus())
}

function focusHeading() {
  nextTick(() => document.getElementById('comments-title')?.focus())
}

function closeEdit() {
  editField.value?.closeMentions()
  draft.value = null
  editError.value = ''
  editFailure.value = null
  leaveConfirm.value = false
  pendingLeave = null
}

/**
 * 목록을 바꾸는 동작(페이지 이동·새 댓글 등록)을 입력을 버리지 않고 진행한다.
 * 저장 요청 중이면 하지 않고, 입력이 바뀐 수정 중이면 확인을 받은 뒤에 한다.
 */
function requestLeave(action) {
  const verdict = guardLeave(draft.value, saving.value)
  if (verdict === 'block') return
  if (verdict === 'confirm') {
    pendingLeave = action
    leaveConfirm.value = true
    nextTick(() => leaveRef.value?.focus())
    return
  }
  if (draft.value) closeEdit() // 바뀐 것이 없으면 그냥 닫고 진행
  action()
}

function keepEditing() {
  leaveConfirm.value = false
  pendingLeave = null
  editField.value?.focus()
}

function discardAndLeave() {
  const action = pendingLeave
  closeEdit()
  action?.()
}

function goPage(target) {
  notice.value = ''
  requestLeave(() => load(target))
}

async function startEdit(comment) {
  if (saving.value || submitting.value || draft.value) return
  confirmingId.value = null
  notice.value = ''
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
  leaveConfirm.value = false
  notice.value = ''
  saving.value = true
  editField.value?.closeMentions()
  const outcome = await submitCommentEdit(props.api, props.postId, commentId, target)
  saving.value = false
  const effects = editOutcomeEffects(outcome)
  if (effects.comment) {
    // 저장된 댓글은 수정 칸이 그 사이 닫혔어도(로그인 변경) 목록에 반영한다. 진행 중이던 재조회가 옛 값을 가져와도 덮이지 않는다.
    listSync.recordSaved(effects.comment)
    result.value = listSync.apply(result.value)
  }
  if (draft.value !== target) {
    if (effects.comment) editStatus.value = effects.announce
    return // 수정 칸은 이미 닫혔다(로그인 변경)
  }
  if (effects.close) closeEdit()
  if (effects.announce) editStatus.value = effects.announce
  if (effects.notice) notice.value = effects.notice
  if (effects.failure) editFailure.value = effects.failure
  if (effects.fieldError) editError.value = effects.fieldError // 입력은 그대로 둔다
  if (effects.focus === 'edit-button') focusEditButton(commentId)
  else if (effects.focus === 'heading') focusHeading()
  else nextTick(() => editField.value?.focus())
  if (effects.reload) await load() // 그 사이 삭제된 댓글: 안내 뒤 목록과 제목 수를 다시 맞춘다
}

// 수정 폼 어디서든 Esc로 취소(저장·취소 버튼에 초점이 있어도). 언급 후보가 보이면 CommentField가 후보만 닫고 여기까지 오지 않는다.
function onEditKeydownEsc(event) {
  if (event.isComposing) return
  cancelEdit()
}

// ---- 삭제 (글 삭제와 같은 확인 창: 취소가 앞이고 기본 초점, 삭제하기는 위험 색)
const confirmingId = ref(null)
const deletingId = ref(null)
const deleteError = shallowRef(null)
const notice = ref('')

function askDelete(commentId) {
  if (saving.value) return
  confirmingId.value = commentId
}

function focusDeleteButton(commentId) {
  nextTick(() => document.getElementById(`comment-delete-btn-${commentId}`)?.focus())
}

function cancelDelete() {
  const commentId = confirmingId.value
  confirmingId.value = null
  focusDeleteButton(commentId)
}

async function onDelete(commentId) {
  if (deletingId.value || saving.value) return
  deletingId.value = commentId
  deleteError.value = null
  notice.value = ''
  let failed = false
  try {
    await props.api.deleteComment(props.postId, commentId)
    emit('count', -1)
    notice.value = '댓글을 삭제했습니다.'
  } catch (err) {
    if (err?.code === 'COMMENT_NOT_FOUND') notice.value = describeCommentError(err)
    else {
      deleteError.value = err
      failed = true
    }
  } finally {
    deletingId.value = null
    confirmingId.value = settleDeleteConfirm(confirmingId.value, commentId) // 그 사이 다른 댓글의 확인을 열었다면 닫지 않는다
  }
  // 확인 창이 닫힌 자리: 실패하면 그 댓글의 삭제 버튼, 지워졌으면 댓글 제목으로 초점을 옮긴다.
  if (failed) focusDeleteButton(commentId)
  else focusHeading()
  await load()
}

onBeforeUnmount(() => {
  listController?.abort()
})

const totalPages = computed(() => result.value?.totalPages ?? 0)
// 살아 있는 댓글이 하나도 없으면(글의 commentCount 0) 삭제 자리만 있는 목록과 쪽 이동 대신 빈 상태를 보인다 (SCRUM-174, D12의 예외).
const noneLeft = computed(() => props.commentCount === 0 && (result.value?.content.every((c) => c.deleted) ?? false))
const numberOf = (index) => (page.value - 1) * COMMENT_PAGE_SIZE + index + 1
</script>

<template>
  <section class="list-card post-comments" aria-labelledby="comments-title">
    <div class="post-comments__head">
      <h2 id="comments-title" tabindex="-1">댓글 {{ commentCount }}</h2>
    </div>

    <div class="post-comments__write">
      <form v-if="authenticated" class="form post-comment-create" :class="{ 'is-submitting': submitting }" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
        <div v-if="submitError" class="post-action-error">
          <ApiErrorState :error="submitError" :retryable="false" />
          <p class="field-hint">입력한 댓글은 그대로 남아 있습니다.</p>
        </div>
        <CommentField
          id="comment"
          :ref="(el) => (createField = el)"
          v-model="content"
          v-model:mentions="selectedMentions"
          label="댓글 쓰기"
          placeholder="댓글을 입력하세요"
          :rows="1"
          :api="api"
          :error="contentError"
          :disabled="submitting"
          @input="contentError = ''"
        >
          <template #action>
            <button class="button comment-submit" type="submit" :disabled="submitting || saving">
              {{ submitting ? '등록 중…' : '등록' }}
            </button>
          </template>
        </CommentField>
        <p v-if="outcomeUnknown" class="field-message field-message--error" role="alert" data-testid="comment-save-unknown">
          댓글이 등록됐는지 확인하지 못했습니다. 아래 목록에 방금 쓴 댓글이 보이면 다시 등록하지 마세요.
        </p>
      </form>
      <p v-else class="comment-login">
        댓글을 쓰려면 <RouterLink :to="loginLocation(route?.fullPath)">로그인</RouterLink>해 주세요.
      </p>
    </div>
    <div class="post-comments__list">
      <SkeletonBlock v-if="status === 'loading' && !result" variant="comments" label="댓글을 불러오는 중입니다…" :count="2" />
      <div v-else-if="status === 'error'">
        <ApiErrorState :error="loadError" :retryable="true" @retry="load()" />
      </div>

      <template v-if="result">
        <p v-if="result.content.length === 0 || noneLeft" class="post-comments__empty">아직 댓글이 없습니다.</p>
        <ol v-else class="post-comment-list" :aria-busy="status === 'loading'">
          <li v-for="(c, index) in result.content" :key="c.commentId" class="post-comment">
            <template v-if="c.deleted">
              <p class="muted">삭제된 댓글입니다.</p>
            </template>
            <template v-else>
              <p class="post-comment__meta">
                <strong v-if="c.author.withdrawn || !c.author.memberId" class="post-comment__author">탈퇴한 회원</strong>
                <RouterLink
                  v-else
                  class="post-comment__author"
                  :to="{ name: 'member-profile', params: { memberId: c.author.memberId } }"
                >
                  {{ c.author.nickname }}
                </RouterLink>
                <time :datetime="c.createdAt" :title="formatPostDateTime(c.createdAt)">{{ formatListDate(c.createdAt) }}</time>
                <span v-if="c.edited">수정됨 {{ formatPostDateTime(c.updatedAt) }}</span>
              </p>

              <form
                v-if="draft && draft.commentId === c.commentId"
                class="form post-comment__edit"
                novalidate
                :aria-busy="saving"
                @submit.prevent="onSaveEdit"
                @keydown.esc="onEditKeydownEsc"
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
                  v-model:pinned="draft.pinned"
                  label="댓글 수정"
                  :api="api"
                  :pinned="draft.pinned"
                  :error="editError"
                  :disabled="saving"
                  @input="editError = ''"
                />
                <p v-if="editPinnedActive" class="field-hint">
                  본문에 @표시가 없는 기존 언급도 그대로 유지됩니다. 빼려면 언급 옆의 ×를 누르세요.
                </p>
                <p v-if="draft.withdrawnMentions" class="field-hint">탈퇴한 회원의 언급은 저장하면 사라집니다.</p>
                <div class="toolbar post-comment__edit-buttons">
                  <button class="button" type="submit" :disabled="saving">{{ saving ? '저장 중…' : '저장' }}</button>
                  <button type="button" class="button button--secondary" :disabled="saving" @click="cancelEdit">취소</button>
                </div>
                <div
                  v-if="leaveConfirm"
                  :ref="(el) => (leaveRef = el)"
                  class="post-confirm"
                  role="alertdialog"
                  :aria-labelledby="`comment-leave-text-${c.commentId}`"
                  tabindex="-1"
                >
                  <div :id="`comment-leave-text-${c.commentId}`">
                    <p class="post-confirm__title">쓰던 수정 내용이 사라집니다.</p>
                    <p class="post-confirm__message">저장하지 않은 수정 내용을 버리고 계속할까요?</p>
                  </div>
                  <div class="post-confirm__buttons">
                    <button type="button" class="button button--secondary" @click="keepEditing">계속 수정</button>
                    <button type="button" class="button button--danger-solid" @click="discardAndLeave">버리고 계속</button>
                  </div>
                </div>
              </form>
              <template v-else>
                <template v-for="view in [commentView(c)]" :key="c.commentId">
                  <p class="post-comment__body">
                    <template v-for="(part, i) in view.parts" :key="i">
                      <template v-if="part.type === 'text'">{{ part.text }}</template>
                      <span v-else-if="part.memberId === null" class="post-comment__mention">{{ part.text }}</span>
                      <RouterLink
                        v-else
                        class="post-comment__mention"
                        :to="{ name: 'member-profile', params: { memberId: part.memberId } }"
                        >{{ part.text }}</RouterLink
                      >
                    </template>
                  </p>
                  <p v-if="view.unmatched.length" class="field-hint post-comment__mentions">
                    언급:
                    <template v-for="(m, i) in view.unmatched" :key="i">
                      <template v-if="i">, </template>
                      <span v-if="m.memberId === null">@{{ m.nickname }}</span>
                      <RouterLink v-else :to="{ name: 'member-profile', params: { memberId: m.memberId } }">@{{ m.nickname }}</RouterLink>
                    </template>
                  </p>
                </template>
                <div v-if="c.canEdit || c.canDelete" class="post-comment__actions">
                  <button
                    v-if="c.canEdit"
                    :id="`comment-edit-btn-${c.commentId}`"
                    type="button"
                    class="post-comment__action"
                    :aria-label="`${numberOf(index)}번째 댓글 수정하기`"
                    :disabled="draft !== null || saving || submitting"
                    @click="startEdit(c)"
                  >
                    수정하기
                  </button>
                  <button
                    v-if="c.canDelete"
                    :id="`comment-delete-btn-${c.commentId}`"
                    type="button"
                    aria-haspopup="dialog"
                    class="post-comment__action"
                    :aria-label="`${numberOf(index)}번째 댓글 삭제`"
                    :disabled="saving"
                    @click="askDelete(c.commentId)"
                  >
                    삭제
                  </button>
                </div>
              </template>
            </template>
          </li>
        </ol>
        <p v-if="notice" class="field-hint" role="status">{{ notice }}</p>
        <div v-if="deleteError" class="post-action-error">
          <ApiErrorState :error="deleteError" :retryable="false" />
        </div>

        <nav v-if="totalPages > 1 && !noneLeft" class="toolbar board-pager" aria-label="댓글 페이지">
          <button type="button" class="button button--secondary" :disabled="page <= 1 || status === 'loading' || saving" @click="goPage(page - 1)">
            이전
          </button>
          <span>{{ page }} / {{ totalPages }}</span>
          <button
            type="button"
            class="button button--secondary"
            :disabled="page >= totalPages || status === 'loading' || saving"
            @click="goPage(page + 1)"
          >
            다음
          </button>
        </nav>
      </template>
    </div>
    <p class="visually-hidden" role="status">{{ editStatus }}</p>
    <ConfirmDialog
      v-if="confirmingId !== null"
      title="이 댓글을 삭제할까요?"
      message="삭제한 댓글은 되돌릴 수 없습니다."
      :busy="deletingId !== null"
      @cancel="cancelDelete"
      @confirm="onDelete(confirmingId)"
    />
  </section>
</template>
