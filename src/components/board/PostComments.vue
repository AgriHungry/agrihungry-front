<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { codePointLength, formatPostDateTime, normalizeNewlines } from '@/features/posts/postContract'
import {
  COMMENT_CONTENT_MAX,
  COMMENT_PAGE_SIZE,
  buildCommentBody,
  describeCommentError,
  insertMention,
  mentionQueryAt,
  validateCommentContent,
} from '@/features/posts/reactionContract'

/**
 * 게시글 댓글 (SCRUM-35, BE R-1~R-3·M-14).
 * - 목록 R-1: page 번호(1부터), createdAt 오름차순. 삭제 댓글은 자리만 남는다("삭제된 댓글입니다").
 * - 작성 R-2: D09(LF 정규화, 1~500 코드포인트, 공백만 거부). 실패해도 입력은 유지. 작성 뒤 마지막 페이지로 이동.
 * - 언급: `@접두어` 입력 중 M-14(회원 전용)로 후보를 찾아 고르면 `@닉네임 `을 넣고 mentionMemberIds에 담는다.
 *   본문에서 `@닉네임`을 지우면 보내지 않는다.
 * - 삭제 R-3: canDelete일 때만 버튼(확인 후). 최종 권한은 서버(403).
 */
const props = defineProps({
  api: { type: Object, required: true },
  postId: { type: Number, required: true },
  authenticated: { type: Boolean, default: false },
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
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    loadError.value = err
    status.value = 'error'
  }
}

onMounted(() => load(1))
watch(
  () => props.authenticated,
  () => load(), // isMine·canDelete가 viewer 기준
)

// ---- 작성
const content = ref('')
const contentError = ref('')
const submitError = shallowRef(null)
const submitting = ref(false)
const selectedMentions = ref([]) // [{ memberId, nickname }]
const textarea = ref(null)
const count = computed(() => codePointLength(normalizeNewlines(content.value)))

// 언급 자동완성 (M-14)
const mentionQuery = ref(null) // { start, prefix }
const mentionOptions = ref([])
const mentionStatus = ref('idle') // idle | loading | done | error
let mentionTimer = null
let mentionController = null

function closeMentions() {
  clearTimeout(mentionTimer)
  mentionController?.abort()
  mentionQuery.value = null
  mentionOptions.value = []
  mentionStatus.value = 'idle'
}

function onInput() {
  contentError.value = ''
  const el = textarea.value
  // v-model은 한글 등 IME 조합 중에는 갱신되지 않으므로 입력칸의 현재 값으로 찾는다.
  const query = el ? mentionQueryAt(el.value, el.selectionStart ?? el.value.length) : null
  if (!query) return closeMentions()
  mentionQuery.value = query
  clearTimeout(mentionTimer)
  mentionTimer = setTimeout(() => searchMentions(query.prefix), 250)
}

async function searchMentions(prefix) {
  mentionController?.abort()
  mentionController = new AbortController()
  const { signal } = mentionController
  mentionStatus.value = 'loading'
  try {
    const found = await props.api.searchMembers(prefix, { signal })
    if (signal.aborted) return
    mentionOptions.value = found
    mentionStatus.value = 'done'
  } catch (err) {
    if (signal.aborted || isAbortError(err)) return
    mentionOptions.value = []
    mentionStatus.value = 'error' // 자동완성 실패는 작성 자체를 막지 않는다
  }
}

async function pickMention(member) {
  const el = textarea.value
  const query = mentionQuery.value
  if (!query) return
  const next = insertMention(el?.value ?? content.value, query, member.nickname)
  if (!next) return closeMentions()
  content.value = next.text
  if (!selectedMentions.value.some((m) => m.memberId === member.memberId)) {
    selectedMentions.value = [...selectedMentions.value, { memberId: member.memberId, nickname: member.nickname }]
  }
  closeMentions()
  await nextTick()
  el?.focus()
  el?.setSelectionRange(next.caret, next.caret)
}

function removeMention(memberId) {
  selectedMentions.value = selectedMentions.value.filter((m) => m.memberId !== memberId)
}

const activeMentions = computed(() => buildCommentBody(content.value, selectedMentions.value).mentionMemberIds ?? [])

async function onSubmit() {
  if (submitting.value) return
  submitError.value = null
  contentError.value = validateCommentContent(content.value) ?? ''
  if (contentError.value) {
    textarea.value?.focus()
    return
  }
  submitting.value = true
  closeMentions()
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

// ---- 삭제
const confirmingId = ref(null)
const deletingId = ref(null)
const deleteError = shallowRef(null)
const deleteMessage = ref('')

async function onDelete(commentId) {
  if (deletingId.value) return
  deletingId.value = commentId
  deleteError.value = null
  deleteMessage.value = ''
  try {
    await props.api.deleteComment(props.postId, commentId)
    emit('count', -1)
    deleteMessage.value = '댓글을 삭제했습니다.'
  } catch (err) {
    if (err?.code === 'COMMENT_NOT_FOUND') deleteMessage.value = describeCommentError(err)
    else deleteError.value = err
  } finally {
    deletingId.value = null
    confirmingId.value = null
  }
  await load()
}

onBeforeUnmount(() => {
  listController?.abort()
  closeMentions()
})

const totalPages = computed(() => result.value?.totalPages ?? 0)
</script>

<template>
  <section class="panel post-comments" aria-labelledby="comments-title">
    <div class="post-comments__head">
      <h2 id="comments-title">댓글 <span v-if="result">({{ result.totalElements }})</span></h2>
      <span class="post-comments__order">등록순</span>
    </div>

    <p v-if="status === 'loading' && !result" class="muted" role="status">댓글을 불러오는 중입니다…</p>
    <div v-else-if="status === 'error'">
      <ApiErrorState :error="loadError" :retryable="true" @retry="load()" />
    </div>

    <template v-if="result">
      <p v-if="result.content.length === 0" class="muted post-comments__empty">아직 댓글이 없습니다.</p>
      <ol v-else class="post-comment-list" :aria-busy="status === 'loading'">
        <li v-for="c in result.content" :key="c.commentId" class="post-comment">
          <template v-if="c.deleted">
            <p class="muted">삭제된 댓글입니다.</p>
          </template>
          <template v-else>
            <p class="post-comment__meta">
              <strong>{{ c.author.withdrawn ? '탈퇴한 회원' : c.author.nickname }}</strong>
              <span>{{ formatPostDateTime(c.createdAt) }}</span>
            </p>
            <p class="post-comment__body">{{ c.content }}</p>
            <p v-if="c.mentions.length" class="field-hint">
              언급: <span v-for="(m, i) in c.mentions" :key="i">{{ i ? ', ' : '' }}@{{ m.nickname }}</span>
            </p>
            <div v-if="c.canDelete" class="toolbar">
              <template v-if="confirmingId === c.commentId">
                <span>이 댓글을 삭제할까요?</span>
                <button type="button" class="button" :disabled="deletingId !== null" @click="onDelete(c.commentId)">
                  {{ deletingId === c.commentId ? '삭제 중…' : '삭제' }}
                </button>
                <button type="button" class="button button--secondary" :disabled="deletingId !== null" @click="confirmingId = null">
                  취소
                </button>
              </template>
              <button v-else type="button" class="button button--secondary" @click="confirmingId = c.commentId">삭제</button>
            </div>
          </template>
        </li>
      </ol>
      <p v-if="deleteMessage" class="field-hint" role="status">{{ deleteMessage }}</p>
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

    <form v-if="authenticated" class="form" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <div v-if="submitError" class="post-action-error">
        <ApiErrorState :error="submitError" :retryable="false" />
        <p class="field-hint">입력한 댓글은 그대로 남아 있습니다.</p>
      </div>
      <div class="field">
        <label for="comment-content">댓글 쓰기</label>
        <textarea
          id="comment-content"
          ref="textarea"
          v-model="content"
          class="input"
          rows="3"
          :disabled="submitting"
          :aria-invalid="contentError ? 'true' : undefined"
          aria-describedby="comment-count comment-msg"
          aria-autocomplete="list"
          @input="onInput"
          @keydown.esc="closeMentions"
        ></textarea>
        <ul v-if="mentionQuery && mentionOptions.length" class="mention-options" aria-label="언급할 회원">
          <li v-for="m in mentionOptions" :key="m.memberId">
            <button type="button" @click="pickMention(m)">@{{ m.nickname }}</button>
          </li>
        </ul>
        <p v-else-if="mentionQuery && mentionStatus === 'done'" class="field-hint">일치하는 회원이 없습니다.</p>
        <p v-else-if="mentionQuery && mentionStatus === 'error'" class="field-hint">회원을 찾지 못했습니다. 그대로 쓸 수 있습니다.</p>
        <p id="comment-count" class="field-hint" :class="{ 'field-message--error': count > COMMENT_CONTENT_MAX }">
          {{ count }} / {{ COMMENT_CONTENT_MAX }}자 · @닉네임을 입력하면 회원을 언급할 수 있습니다.
        </p>
        <p id="comment-msg" class="field-message field-message--error">{{ contentError }}</p>
        <p v-if="selectedMentions.length" class="field-hint">
          언급할 회원:
          <template v-for="m in selectedMentions" :key="m.memberId">
            <span :class="{ muted: !activeMentions.includes(m.memberId) }">@{{ m.nickname }}</span>
            <button type="button" class="button button--secondary" :aria-label="`@${m.nickname} 언급 빼기`" @click="removeMention(m.memberId)">
              ×
            </button>
          </template>
        </p>
      </div>
      <div class="toolbar">
        <button class="button" type="submit" :disabled="submitting">{{ submitting ? '등록 중…' : '댓글 등록' }}</button>
      </div>
    </form>
    <p v-else class="muted">
      댓글을 쓰려면 <RouterLink :to="{ name: 'login' }">로그인</RouterLink>해 주세요.
    </p>
  </section>
</template>
