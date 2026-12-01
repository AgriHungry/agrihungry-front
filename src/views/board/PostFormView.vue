<script setup>
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ApiError, isApiError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import { useAuthState } from '@/auth/appSession'
import { waitForAuthSettled } from '@/features/posts/authReady'
import {
  CATEGORY_LABELS,
  POST_CATEGORIES,
  POST_CONTENT_MAX,
  POST_TITLE_MAX,
  buildCreateBody,
  buildPatchBody,
  codePointLength,
  normalizeNewlines,
  pickListQuery,
  validatePostForm,
} from '@/features/posts/postContract'
import { loadPostSource, setPostFlash } from '@/features/posts/postSource'

/**
 * C 게시글 작성(P-4)·수정(P-5). 로그인 필수. 수정은 본인 글(isMine)만 폼을 연다. 최종 판단은 서버(401·403·404).
 * 제목·본문은 D09 규칙(줄바꿈 LF 정규화, 코드포인트 기준 제목 1~100·본문 1~5000, 공백만 거부)으로 먼저 확인한다.
 * 서버 오류 원문은 표시하지 않고 정해진 문구만 쓴다. 이미지 첨부는 이 화면 범위 밖이다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthState()

const isEdit = computed(() => route.name === 'post-edit')
const postId = computed(() => (isEdit.value ? Number(route.params.postId) : null))
const listQuery = computed(() => pickListQuery(route.query))
const cancelTo = computed(() =>
  isEdit.value
    ? { name: 'post-detail', params: { postId: postId.value }, query: listQuery.value }
    : { name: 'board', query: listQuery.value },
)

const source = shallowRef(null)
const phase = ref('checking') // checking | unavailable | ready | load-error
const loadError = shallowRef(null)
const original = shallowRef(null)
const items = ref([])
const itemsFailed = ref(false)

const form = reactive({ category: '', itemId: null, title: '', content: '' })
const fieldErrors = reactive({})
const submitError = shallowRef(null)
const submitting = ref(false)

const anonymous = computed(() => auth.value.status === 'anonymous')
const UNAUTHORIZED = new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED', problem: true })
const FORBIDDEN = new ApiError({ kind: 'http', status: 403, code: 'AUTH_FORBIDDEN', problem: true })
const notMine = computed(() => isEdit.value && original.value && !original.value.isMine)

const titleCount = computed(() => codePointLength(normalizeNewlines(form.title)))
const contentCount = computed(() => codePointLength(normalizeNewlines(form.content)))

onMounted(async () => {
  const loaded = await loadPostSource()
  if (!loaded) {
    phase.value = 'unavailable'
    return
  }
  source.value = loaded
  await waitForAuthSettled(auth)
  const itemsPromise = loaded.api.getItems().then(
    (list) => (items.value = list),
    () => (itemsFailed.value = true),
  )
  if (isEdit.value && !anonymous.value && !(await loadOriginal())) return
  await itemsPromise
  phase.value = 'ready'
})

/** 수정 대상(P-2)을 불러와 폼을 채운다. 실패하면 오류 화면. */
async function loadOriginal() {
  try {
    const detail = await source.value.api.get(postId.value)
    original.value = detail
    Object.assign(form, {
      category: detail.category,
      itemId: detail.item?.itemId ?? null,
      title: detail.title,
      content: detail.content,
    })
    return true
  } catch (err) {
    loadError.value = err
    phase.value = 'load-error'
    return false
  }
}

// 비로그인으로 연 수정 화면에서 (다른 탭 등으로) 로그인되면 그때 수정 대상을 불러온다.
watch(
  () => auth.value.status,
  async (status) => {
    if (status !== 'authenticated' || !isEdit.value || original.value || phase.value !== 'ready') return
    phase.value = 'checking'
    if (await loadOriginal()) phase.value = 'ready'
  },
)

const itemOptions = computed(() => {
  const current = original.value?.item
  return current && !items.value.some((i) => i.itemId === current.itemId) ? [current, ...items.value] : items.value
})

// 서버 검증 실패(400 errors[])는 필드에 정해진 문구로 연결한다 (서버 message 원문 미표시).
const SERVER_FIELD_MESSAGES = {
  category: '카테고리를 다시 선택해 주세요.',
  itemId: '품목을 다시 선택해 주세요.',
  title: `제목을 확인해 주세요. 공백만 입력할 수 없고 ${POST_TITLE_MAX}자 이하여야 합니다.`,
  content: `본문을 확인해 주세요. 공백만 입력할 수 없고 ${POST_CONTENT_MAX}자 이하여야 합니다.`,
}

function clearErrors() {
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
  submitError.value = null
}

async function focusFirstError() {
  await nextTick()
  const first = ['category', 'itemId', 'title', 'content'].find((f) => fieldErrors[f])
  if (first) document.getElementById(`post-${first}`)?.focus()
  else document.getElementById('post-submit-error')?.focus()
}

function applyServerError(err) {
  if (isApiError(err) && err.status === 400 && err.errors.length) {
    for (const { field } of err.errors) {
      if (SERVER_FIELD_MESSAGES[field]) fieldErrors[field] = SERVER_FIELD_MESSAGES[field]
    }
    if (Object.keys(fieldErrors).length) return
  }
  if (isApiError(err) && err.status === 404 && err.code === 'ITEM_NOT_FOUND') {
    fieldErrors.itemId = '선택한 품목을 찾을 수 없습니다. 다른 품목을 선택해 주세요.'
    return
  }
  submitError.value = err
}

async function onSubmit() {
  if (submitting.value) return
  clearErrors()
  Object.assign(fieldErrors, validatePostForm(form))
  if (Object.keys(fieldErrors).length) {
    await focusFirstError()
    return
  }
  let body = null
  if (isEdit.value) {
    body = buildPatchBody(original.value, form)
    if (Object.keys(body).length === 0) {
      setPostFlash('변경된 내용이 없습니다.')
      await router.replace(cancelTo.value)
      return
    }
  }
  submitting.value = true
  try {
    const saved = isEdit.value
      ? await source.value.api.update(postId.value, body)
      : await source.value.api.create(buildCreateBody(form))
    setPostFlash(isEdit.value ? '게시글을 수정했습니다.' : '게시글을 등록했습니다.')
    await router.replace({ name: 'post-detail', params: { postId: saved.postId }, query: listQuery.value })
  } catch (err) {
    applyServerError(err)
    await focusFirstError()
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="post-form" aria-labelledby="post-form-title">
    <p class="board-back"><RouterLink :to="cancelTo">← {{ isEdit ? '글로 돌아가기' : '목록으로' }}</RouterLink></p>
    <h1 id="post-form-title" class="page-title">{{ isEdit ? '글 수정' : '글쓰기' }}</h1>

    <LoadingState v-if="phase === 'checking'" message="준비하는 중입니다…" />
    <EmptyState
      v-else-if="phase === 'unavailable'"
      title="게시판은 아직 연결되지 않았습니다"
      description="실제 게시글 API 연결은 준비 중입니다."
    />
    <ApiErrorState v-else-if="anonymous" :error="UNAUTHORIZED" :retryable="false" />
    <ApiErrorState v-else-if="phase === 'load-error'" :error="loadError" :retryable="false" />
    <ApiErrorState v-else-if="notMine" :error="FORBIDDEN" :retryable="false" />
    <LoadingState v-else-if="isEdit && !original" message="글을 불러오는 중입니다…" />

    <form v-else class="form panel" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <div v-if="submitError" id="post-submit-error" class="post-action-error" tabindex="-1">
        <ApiErrorState :error="submitError" :retryable="false" />
        <p class="field-hint">입력한 내용은 그대로 남아 있습니다. 다시 저장해 주세요.</p>
      </div>

      <fieldset class="form-fields" :disabled="submitting">
        <div class="field">
          <label for="post-category">카테고리 (필수)</label>
          <select
            id="post-category"
            v-model="form.category"
            class="input"
            :aria-invalid="fieldErrors.category ? 'true' : undefined"
            aria-describedby="post-category-msg"
          >
            <option value="" disabled>선택해 주세요</option>
            <option v-for="c in POST_CATEGORIES" :key="c" :value="c">{{ CATEGORY_LABELS[c] }}</option>
          </select>
          <p id="post-category-msg" class="field-message field-message--error">{{ fieldErrors.category }}</p>
        </div>

        <div class="field">
          <label for="post-itemId">품목 (선택)</label>
          <select
            id="post-itemId"
            v-model="form.itemId"
            class="input"
            :aria-invalid="fieldErrors.itemId ? 'true' : undefined"
            aria-describedby="post-itemId-msg"
          >
            <option :value="null">선택 안 함</option>
            <option v-for="i in itemOptions" :key="i.itemId" :value="i.itemId">{{ i.name }}</option>
          </select>
          <p id="post-itemId-msg" class="field-message field-message--error">
            {{ fieldErrors.itemId || (itemsFailed ? '품목 목록을 불러오지 못했습니다. 품목 없이 저장할 수 있습니다.' : '') }}
          </p>
        </div>

        <div class="field">
          <label for="post-title">제목 (필수)</label>
          <input
            id="post-title"
            v-model="form.title"
            class="input"
            type="text"
            autocomplete="off"
            :aria-invalid="fieldErrors.title ? 'true' : undefined"
            aria-describedby="post-title-count post-title-msg"
          />
          <p id="post-title-count" class="field-hint" :class="{ 'field-message--error': titleCount > POST_TITLE_MAX }">
            {{ titleCount }} / {{ POST_TITLE_MAX }}자
          </p>
          <p id="post-title-msg" class="field-message field-message--error">{{ fieldErrors.title }}</p>
        </div>

        <div class="field">
          <label for="post-content">본문 (필수)</label>
          <textarea
            id="post-content"
            v-model="form.content"
            class="input post-textarea"
            rows="12"
            :aria-invalid="fieldErrors.content ? 'true' : undefined"
            aria-describedby="post-content-count post-content-msg"
          ></textarea>
          <p
            id="post-content-count"
            class="field-hint"
            :class="{ 'field-message--error': contentCount > POST_CONTENT_MAX }"
          >
            {{ contentCount }} / {{ POST_CONTENT_MAX }}자 (줄바꿈은 1자)
          </p>
          <p id="post-content-msg" class="field-message field-message--error">{{ fieldErrors.content }}</p>
        </div>
      </fieldset>

      <div class="toolbar">
        <button class="button" type="submit" :disabled="submitting">
          {{ submitting ? '저장 중…' : isEdit ? '수정 저장' : '등록' }}
        </button>
        <RouterLink class="button button--secondary" :to="cancelTo">취소</RouterLink>
      </div>
    </form>
  </section>
</template>
