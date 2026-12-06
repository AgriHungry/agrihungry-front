<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { isAbortError } from '@/api/ApiError'
import { codePointLength, normalizeNewlines } from '@/features/posts/postContract'
import {
  COMMENT_CONTENT_MAX,
  buildCommentBody,
  insertMention,
  mentionQueryAt,
} from '@/features/posts/reactionContract'

/**
 * 댓글 입력 칸 (작성 폼과 수정 폼이 함께 쓴다, SCRUM-87).
 * 입력 칸 + 글자 수(D09, 500자) + 오류 문구 + `@` 언급 자동완성(M-14) + 선택한 언급 목록.
 * - 값은 부모가 가진다: v-model(본문), v-model:mentions(선택한 언급 [{ memberId, nickname }]).
 * - pinned: 본문에 토큰이 없어도 보내는 기존 언급 memberId (수정 화면). 선택에서 빼면 보내지 않는다.
 * - Esc: 언급 후보가 열려 있으면 후보만 닫고, 아니면 `escape`를 알린다(수정 화면은 취소로 쓴다). 한글 조합 중에는 무시한다.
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
})
const emit = defineEmits(['update:modelValue', 'update:mentions', 'input', 'escape'])

// v-model은 한글 등 IME 조합 중에는 값을 내보내지 않는다(조합이 끝나면 내보낸다).
const text = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
})

const textarea = ref(null)
const count = computed(() => codePointLength(normalizeNewlines(props.modelValue)))
const activeMentions = computed(() => buildCommentBody(props.modelValue, props.mentions, props.pinned).mentionMemberIds ?? [])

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
  emit('input')
  // 조합 중에는 text가 갱신되지 않으므로 입력칸의 현재 값으로 찾는다.
  const el = textarea.value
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
  const next = insertMention(el?.value ?? props.modelValue, query, member.nickname)
  if (!next) return closeMentions()
  emit('update:modelValue', next.text)
  if (!props.mentions.some((m) => m.memberId === member.memberId)) {
    emit('update:mentions', [...props.mentions, { memberId: member.memberId, nickname: member.nickname }])
  }
  closeMentions()
  await nextTick()
  el?.focus()
  el?.setSelectionRange(next.caret, next.caret)
}

function removeMention(memberId) {
  emit('update:mentions', props.mentions.filter((m) => m.memberId !== memberId))
}

function onEscape(event) {
  if (event.isComposing) return
  if (mentionQuery.value) {
    // 후보만 닫는다. 수정 화면의 취소로 번지지 않게 하고, 후보 버튼에서 눌렀어도 입력 칸으로 돌아온다.
    event.stopPropagation()
    closeMentions()
    textarea.value?.focus()
    return
  }
  emit('escape')
}

onBeforeUnmount(closeMentions)
defineExpose({ focus: () => textarea.value?.focus(), closeMentions })
</script>

<template>
  <div class="field comment-field" @keydown.esc="onEscape">
    <label :for="`${id}-content`">{{ label }}</label>
    <textarea
      :id="`${id}-content`"
      ref="textarea"
      v-model="text"
      class="input"
      :rows="rows"
      :disabled="disabled"
      :aria-invalid="error ? 'true' : undefined"
      :aria-describedby="`${id}-count ${id}-msg`"
      aria-autocomplete="list"
      @input="onInput"
    ></textarea>
    <ul v-if="mentionQuery && mentionOptions.length" class="mention-options" aria-label="언급할 회원">
      <li v-for="m in mentionOptions" :key="m.memberId">
        <button type="button" @click="pickMention(m)">@{{ m.nickname }}</button>
      </li>
    </ul>
    <p v-else-if="mentionQuery && mentionStatus === 'done'" class="field-hint">일치하는 회원이 없습니다.</p>
    <p v-else-if="mentionQuery && mentionStatus === 'error'" class="field-hint">회원을 찾지 못했습니다. 그대로 쓸 수 있습니다.</p>
    <p :id="`${id}-count`" class="field-hint" :class="{ 'field-message--error': count > COMMENT_CONTENT_MAX }">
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
