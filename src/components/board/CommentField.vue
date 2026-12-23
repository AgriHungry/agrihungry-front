<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { isAbortError } from '@/api/ApiError'
import { escapeAction, removeMentionFrom } from '@/features/posts/commentEditing'
import { codePointLength, normalizeNewlines } from '@/features/posts/postContract'
import {
  COMMENT_CONTENT_MAX,
  COMMENT_MENTION_LIMIT_MESSAGE,
  COMMENT_MENTION_MAX,
  buildCommentBody,
  insertMention,
  mentionIdsIn,
  mentionQueryAt,
} from '@/features/posts/reactionContract'

/**
 * 댓글 입력 칸 (작성 폼과 수정 폼이 함께 쓴다, SCRUM-87).
 * 입력 칸 + 글자 수(D09, 500자) + 오류 문구 + `@` 언급 자동완성(M-14) + 선택한 언급 목록.
 * - 값은 부모가 가진다: v-model(본문), v-model:mentions(선택한 언급 [{ memberId, nickname }]).
 * - 보낼 언급이 상한(10명)이면 새 회원은 후보에서 빼고 그 자리에 안내를 둔다. 이미 보낼 회원은 다시 고를 수 있다(SCRUM-175).
 * - pinned: 본문에 토큰이 없어도 보내는 기존 언급 memberId (수정 화면). 선택에서 빼면 보내지 않는다.
 * - Esc: 언급 후보가 실제로 보이면 후보만 닫는다. 아니면(250ms 대기·불러오는 중 포함) 대기 중인 검색만 접고 이벤트를 그대로 위로 보낸다 —
 *   수정 화면이 폼 전체에서 Esc를 받아 취소한다(저장·취소 버튼에 초점이 있어도). 한글 조합 중에는 무시한다.
 * - v-model:pinned: 고정된 언급을 ×로 빼면 고정도 풀린다(다시 골라도 본문에 토큰이 있어야 보낸다).
 * - action 슬롯: 입력 칸 옆(767px 이하) 또는 아래에 두는 버튼 (SCRUM-100).
 */
const props = defineProps({
  api: { type: Object, required: true },
  id: { type: String, required: true }, // 요소 id 접두어(작성 'comment', 수정 'comment-edit-<id>')
  label: { type: String, required: true },
  modelValue: { type: String, default: '' },
  mentions: { type: Array, default: () => [] },
  pinned: { type: Array, default: () => [] },
  error: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  rows: { type: Number, default: 3 },
  placeholder: { type: String, default: undefined },
})
const emit = defineEmits(['update:modelValue', 'update:mentions', 'update:pinned', 'input'])

// v-model은 한글 등 IME 조합 중에는 값을 내보내지 않는다(조합이 끝나면 내보낸다).
const text = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

const textarea = ref(null)
const count = computed(() => codePointLength(normalizeNewlines(props.modelValue)))
const activeMentions = computed(() => buildCommentBody(props.modelValue, props.mentions, props.pinned).mentionMemberIds ?? [])

// 언급 자동완성 (M-14)
const mentionQuery = ref(null) // { start, prefix, text(검색을 시작한 입력값) }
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
  emit('input')
  // 조합 중에는 text가 갱신되지 않으므로 입력칸의 현재 값으로 찾는다.
  const el = textarea.value
  const query = el ? mentionQueryAt(el.value, el.selectionStart ?? el.value.length) : null
  if (!query) return closeMentions()
  mentionQuery.value = { ...query, text: el.value }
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

const withMention = (member) =>
  props.mentions.some((m) => m.memberId === member.memberId)
    ? props.mentions
    : [...props.mentions, { memberId: member.memberId, nickname: member.nickname }]

/** 고른 뒤 보낼 언급이 상한 안인가 */
function canPick(text, query, member) {
  const next = insertMention(text, query, member.nickname)
  return !next || mentionIdsIn(next.text, withMention(member), props.pinned).length <= COMMENT_MENTION_MAX
}

// 입력 중인 `@접두어`를 뺀 본문으로 이미 상한인지 본다
const mentionLimitReached = computed(() => {
  const query = mentionQuery.value
  if (!query) return false
  const rest = query.text.slice(0, query.start) + query.text.slice(query.start + 1 + query.prefix.length)
  return mentionIdsIn(rest, props.mentions, props.pinned).length >= COMMENT_MENTION_MAX
})
const pickableOptions = computed(() => {
  const query = mentionQuery.value
  return query ? mentionOptions.value.filter((m) => canPick(query.text, query, m)) : []
})

async function pickMention(member) {
  const el = textarea.value
  const query = mentionQuery.value
  if (!query) return
  const next = insertMention(el?.value ?? props.modelValue, query, member.nickname)
  if (!next) return closeMentions()
  const mentions = withMention(member)
  if (mentionIdsIn(next.text, mentions, props.pinned).length > COMMENT_MENTION_MAX) return // 안내가 이미 보인다
  emit('update:modelValue', next.text)
  if (mentions !== props.mentions) emit('update:mentions', mentions)
  closeMentions()
  await nextTick()
  el?.focus()
  el?.setSelectionRange(next.caret, next.caret)
}

function removeMention(memberId) {
  const next = removeMentionFrom({ selected: props.mentions, pinned: props.pinned }, memberId)
  emit('update:mentions', next.selected)
  if (next.pinned.length !== props.pinned.length) emit('update:pinned', next.pinned)
}

// 후보 목록이나 안내 문구가 실제로 화면에 있는가(템플릿의 조건과 같다)
const candidatesVisible = computed(
  () =>
    !!mentionQuery.value &&
    (mentionLimitReached.value || mentionOptions.value.length > 0 || mentionStatus.value === 'done' || mentionStatus.value === 'error'),
)

function onEscape(event) {
  const action = escapeAction({ composing: event.isComposing, candidatesVisible: candidatesVisible.value })
  if (action === 'ignore') return
  if (action === 'close-candidates') {
    // 후보만 닫는다. 수정 화면의 취소로 번지지 않게 하고, 후보 버튼에서 눌렀어도 입력 칸으로 돌아온다.
    event.stopPropagation()
    closeMentions()
    textarea.value?.focus()
    return
  }
  closeMentions() // 보이지 않는 대기·검색은 접고, 취소는 위(수정 폼)가 이어서 처리한다
}

onBeforeUnmount(closeMentions)
defineExpose({ focus: () => textarea.value?.focus(), closeMentions })
</script>

<template>
  <div class="field comment-field" :class="{ 'has-value': count > 0 }" @keydown.esc="onEscape">
    <label :for="`${id}-content`">{{ label }}</label>
    <div class="comment-field__row">
      <textarea
        :id="`${id}-content`"
        ref="textarea"
        v-model="text"
        class="input"
        :rows="rows"
        :placeholder="placeholder"
        :disabled="disabled"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="`${id}-count ${id}-msg`"
        aria-autocomplete="list"
        @input="onInput"
      ></textarea>
      <slot name="action" />
    </div>
    <p v-if="mentionLimitReached" class="field-hint" role="status" data-testid="mention-limit">{{ COMMENT_MENTION_LIMIT_MESSAGE }}</p>
    <ul v-if="mentionQuery && pickableOptions.length" class="mention-options" aria-label="언급할 회원">
      <li v-for="m in pickableOptions" :key="m.memberId">
        <button type="button" @click="pickMention(m)">@{{ m.nickname }}</button>
      </li>
    </ul>
    <p v-else-if="!mentionLimitReached && mentionQuery && mentionStatus === 'done'" class="field-hint">일치하는 회원이 없습니다.</p>
    <p v-else-if="!mentionLimitReached && mentionQuery && mentionStatus === 'error'" class="field-hint">회원을 찾지 못했습니다. 그대로 쓸 수 있습니다.</p>
    <p :id="`${id}-count`" class="field-hint comment-field__count" :class="{ 'field-message--error': count > COMMENT_CONTENT_MAX }">
      {{ count }} / {{ COMMENT_CONTENT_MAX }}자 · @닉네임을 입력하면 회원을 언급할 수 있습니다.
    </p>
    <p :id="`${id}-msg`" class="field-message field-message--error">{{ error }}</p>
    <p v-if="mentions.length" class="field-hint">
      언급할 회원:
      <template v-for="m in mentions" :key="m.memberId">
        <span :class="{ muted: !activeMentions.includes(m.memberId) }">@{{ m.nickname }}</span>
        <button type="button" class="button button--secondary" :aria-label="`@${m.nickname} 언급 빼기`" @click="removeMention(m.memberId)">
          ×
        </button>
      </template>
    </p>
  </div>
</template>
