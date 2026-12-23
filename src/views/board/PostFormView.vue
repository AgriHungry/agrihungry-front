<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ApiError, isApiError, isSaveOutcomeUnknown } from '@/api/ApiError'
import PostImageAttachments from '@/components/board/PostImageAttachments.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import ErrorState from '@/components/common/ErrorState.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { createAttachmentManager } from '@/features/images/attachmentManager'
import { IMAGE_MESSAGES } from '@/features/images/imageContract'
import EmptyState from '@/components/common/EmptyState.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useAuthStore } from '@/stores/auth'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { hasUnsavedPostInput } from '@/features/posts/draftInput'
import { createKeyedSend } from '@/features/posts/idempotencyKey'
import {
  CATEGORY_LABELS,
  POST_CATEGORIES,
  POST_CONTENT_MAX,
  POST_TITLE_MAX,
  buildCreateBody,
  buildPatchBody,
  codePointLength,
  normalizeNewlines,
  parseListQuery,
  pickListQuery,
  validatePostForm,
} from '@/features/posts/postContract'
import { loadPostSource, setPostFlash } from '@/features/posts/postSource'
import { vSegSlider } from '@/features/ui/segmentSlider'

/**
 * C 게시글 작성(P-4)·수정(P-5). 로그인 필수. 수정은 본인 글(isMine)만 폼을 연다. 최종 판단은 서버(401·403·404).
 * 제목·본문은 D09 규칙(줄바꿈 LF 정규화, 코드포인트 기준 제목 1~100·본문 1~5000, 공백만 거부)으로 먼저 확인한다.
 * 서버 오류 원문은 표시하지 않고 정해진 문구만 쓴다.
 * 이미지(SCRUM-35): 고르면 바로 임시 업로드(P-3) → 미리보기(Bearer, Blob) → 저장 때 imageIds(화면 순서)로 첨부.
 * 업로드 중에는 저장을 막는다. 저장하지 않고 화면을 떠나면 임시 업로드를 취소(P-9, 최선 노력)하고 object URL을 해제한다.
 * 저장 응답 전에 떠나면 취소는 저장이 실패한 경우에만 하고, 늦은 성공이 화면을 다시 옮기지 않는다.
 * SCRUM-175: 새 글 저장의 결과를 알 수 없으면(isSaveOutcomeUnknown) 다시 저장하라고 하지 않고 게시판에서 먼저 확인하게 한다.
 * SCRUM-100: 저장하지 않은 입력이 있으면 떠나기 전에 확인한다. 필드 오류는 그 필드를 유효하게 고치면 지운다.
 */
const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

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
// 새 글 전용: 'unknown'(저장됐는지 모름) | 'maybe-saved'(그 뒤 다시 보냈더니 사진이 없음 = 앞선 글에 붙었을 수 있음)
const saveNotice = ref(null)
const SAVE_NOTICES = {
  unknown: {
    title: '글이 저장됐는지 확인하지 못했습니다',
    message: '다시 저장하기 전에 게시판에서 글이 올라갔는지 먼저 확인해 주세요. 입력한 내용은 그대로 남아 있습니다.',
  },
  'maybe-saved': {
    title: '앞서 보낸 글이 이미 저장됐을 수 있습니다',
    message: '게시판에서 글이 올라갔는지 확인해 주세요. 입력한 내용은 그대로 남아 있습니다. 게시판에 글이 없으면 사진을 빼고 다시 올려 주세요.',
  },
}
let outcomeWasUnknown = false // 이 화면에서 결과를 알 수 없는 새 글 저장이 한 번이라도 있었는가
const sendCreate = createKeyedSend() // 새 글 전용(SCRUM-176): Idempotency-Key 규칙은 idempotencyKey.js

const anonymous = computed(() => auth.status === 'anonymous')
// SCRUM-90: 쓰던 중(저장 요청 포함) 세션이 끝나면 폼과 입력을 그대로 두고 화면 안에 안내만 더한다. 다시 로그인하면(다른 탭 포함) 이어서 저장할 수 있다.
const keepForm = ref(false)
watch(
  () => auth.status,
  (status) => {
    if (status === 'anonymous') keepForm.value = phase.value === 'ready' && hasUnsavedInput()
    else keepForm.value = false
  },
)
const sessionLost = computed(() => anonymous.value && keepForm.value)
const UNAUTHORIZED = new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED', problem: true })
const FORBIDDEN = new ApiError({ kind: 'http', status: 403, code: 'AUTH_FORBIDDEN', problem: true })
const notMine = computed(() => isEdit.value && original.value && !original.value.isMine)
const saveLabel = computed(() => (submitting.value ? '저장 중…' : isEdit.value ? '수정 저장' : '등록하기'))

const titleCount = computed(() => codePointLength(normalizeNewlines(form.title)))
const contentCount = computed(() => codePointLength(normalizeNewlines(form.content)))

/** 이미지 첨부 (source를 얻은 뒤 만든다) */
const attachments = shallowRef(null)
let saved = false
let unmounted = false
// 주소 `?itemId=`로 미리 고른 품목 (가격 화면의 "관련 글 쓰러 가기"). 목록에 없는 값이면 고르지 않는다.
let presetItemId = null

// SCRUM-90: 입력이 남아 있는 동안 세션이 끝나도 라우터가 로그인 화면으로 옮기지 않게 알린다(입력을 말없이 버리지 않음).
// 저장이 끝난 뒤에만 "입력 없음"이다. 저장 중(제출 직후 만료가 드러나는 순간)에도 입력은 지킨다 (규칙: features/posts/draftInput.js).
function hasUnsavedInput() {
  return hasUnsavedPostInput({ saved, isEdit: isEdit.value, original: original.value, form, attachments: attachments.value, presetItemId })
}
const unregisterUnsavedInput = registerUnsavedInput(hasUnsavedInput)
// 세션 종료 보호와 같은 규칙으로 묻는다: 가드가 옮기지 않는 입력이 곧 떠나기 전에 확인할 입력이다.
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(hasUnsavedInput)
onBeforeUnmount(() => {
  unmounted = true
  unregisterUnsavedInput()
  attachments.value?.dispose({ cancelTemporaries: !saved })
})

onMounted(async () => {
  const loaded = await loadPostSource()
  if (unmounted) return
  if (!loaded) {
    phase.value = 'unavailable'
    return
  }
  source.value = loaded
  attachments.value = createAttachmentManager({
    api: loaded.api.images,
    state: reactive({ items: [], notice: null }),
  })
  await waitForAuthSettled(auth)
  const itemsPromise = loaded.api.getItems().then(
    (list) => (items.value = list),
    () => (itemsFailed.value = true),
  )
  if (isEdit.value && !anonymous.value && !(await loadOriginal())) return
  await itemsPromise
  if (!isEdit.value) presetItem()
  phase.value = 'ready'
})

/** 새 글: 주소의 itemId가 품목 목록에 있으면 그 품목을 미리 고른다. 사용자가 이미 고른 품목이 있으면 건드리지 않는다. */
function presetItem() {
  const wanted = parseListQuery(route.query).itemId
  if (wanted === null || form.itemId !== null || !items.value.some((i) => i.itemId === wanted)) return
  presetItemId = wanted
  form.itemId = wanted
}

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
    attachments.value?.setExisting(detail.images)
    return true
  } catch (err) {
    loadError.value = err
    phase.value = 'load-error'
    return false
  }
}

// 비로그인으로 연 수정 화면에서 (다른 탭 등으로) 로그인되면 그때 수정 대상을 불러온다.
watch(
  () => auth.status,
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
  imageIds: '첨부 이미지를 확인해 주세요. 최대 5장, 같은 이미지는 한 번만 첨부할 수 있습니다.',
}

function clearErrors() {
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key]
  submitError.value = null
  saveNotice.value = null
}

/** 지금 첨부 상태로는 저장할 수 없는 이유. 없으면 null. */
function imageProblem() {
  const att = attachments.value
  if (att?.isBusy()) return '이미지를 올리는 중입니다. 끝난 뒤 저장해 주세요.'
  if (att?.hasFailed()) return '올리지 못한 이미지가 있습니다. 목록에서 지운 뒤 저장해 주세요.'
  if (att && att.imageIds().length > 5) return IMAGE_MESSAGES.limit
  return null
}

// 표시된 필드 오류(화면 검사·서버 응답)는 그 필드를 고쳐 화면 검사를 통과하면 바로 지운다. 새 오류는 제출할 때만 만든다.
for (const field of ['category', 'itemId', 'title', 'content']) {
  watch(
    () => form[field],
    () => {
      if (fieldErrors[field] && !validatePostForm(form)[field]) delete fieldErrors[field]
    },
  )
}
watch(
  () => attachments.value?.state.items.map((i) => `${i.key}:${i.status}`).join(),
  () => {
    if (fieldErrors.imageIds && !imageProblem()) delete fieldErrors.imageIds
  },
)

async function focusFirstError() {
  await nextTick()
  const first = ['category', 'itemId', 'title', 'content', 'imageIds'].find((f) => fieldErrors[f])
  if (first === 'imageIds') document.getElementById('post-images-input')?.focus()
  else if (first) document.getElementById(`post-${first}`)?.focus()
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
  // P-4/P-5 imageIds 중 만료(24시간)·취소·남의 이미지가 있으면 글 변경 전체가 롤백된다.
  if (isApiError(err) && err.status === 404 && err.code === 'IMAGE_NOT_FOUND') {
    if (outcomeWasUnknown) {
      saveNotice.value = 'maybe-saved'
      return
    }
    fieldErrors.imageIds =
      '첨부 이미지 중 만료되었거나 찾을 수 없는 이미지가 있어 저장하지 못했습니다. 해당 이미지를 빼고 다시 올려 주세요.'
    return
  }
  if (!isEdit.value && isSaveOutcomeUnknown(err)) {
    outcomeWasUnknown = true
    saveNotice.value = 'unknown'
    return
  }
  submitError.value = err
}

async function onSubmit() {
  if (submitting.value) return
  clearErrors()
  Object.assign(fieldErrors, validatePostForm(form))
  const att = attachments.value
  const problem = imageProblem()
  if (problem) fieldErrors.imageIds = problem
  if (Object.keys(fieldErrors).length) {
    await focusFirstError()
    return
  }
  const imageIds = att ? att.imageIds() : []
  let body = null
  if (isEdit.value) {
    body = buildPatchBody(original.value, form, att ? imageIds : null)
    if (Object.keys(body).length === 0) {
      setPostFlash('변경된 내용이 없습니다.')
      await router.replace(cancelTo.value)
      return
    }
  } else {
    body = buildCreateBody(form, imageIds)
  }
  submitting.value = true
  const finishSave = att?.beginSave()
  try {
    const result = isEdit.value
      ? await source.value.api.update(postId.value, body)
      : await sendCreate(body, (idempotencyKey) => source.value.api.create(body, { idempotencyKey }))
    saved = true // 첨부가 확정됨: 화면을 떠나도 임시 업로드를 취소하지 않는다
    finishSave?.(true)
    if (unmounted) return // 응답 전에 다른 화면으로 갔으면 끌어오지 않는다
    setPostFlash(isEdit.value ? '게시글을 수정했습니다.' : '게시글을 등록했습니다.')
    await router.replace({ name: 'post-detail', params: { postId: result.postId }, query: listQuery.value })
  } catch (err) {
    if (!saved) finishSave?.(false)
    if (unmounted) return
    // 요청이 거절되기 전에 세션 종료가 먼저 알려진 경우(만료): 오류 화면 대신 폼 위의 안내(post-session-lost)가 보인다.
    if (isApiError(err) && err.status === 401 && keepForm.value && anonymous.value) {
      await nextTick()
      document.getElementById('post-session-lost')?.focus()
      return
    }
    applyServerError(err)
    await focusFirstError()
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="post-form" aria-labelledby="post-form-title">
    <!-- v5.1: 767px 이하는 흰 위 줄(뒤로 · 제목)이 헤더를 대신하고, 저장은 카드 아래 버튼이 맡는다. -->
    <div class="sub-bar">
      <p class="board-back">
        <RouterLink :to="cancelTo">
          <UiIcon name="back" :stroke="2" /><span class="visually-hidden">{{ isEdit ? '글로 돌아가기' : '목록으로' }}</span>
        </RouterLink>
      </p>
      <h1 id="post-form-title" class="page-title sub-bar__title">{{ isEdit ? '글 수정' : '글쓰기' }}</h1>
    </div>

    <SkeletonBlock v-if="phase === 'checking'" variant="post-form" label="준비하는 중입니다…" />
    <EmptyState
      v-else-if="phase === 'unavailable'"
      title="게시판은 아직 연결되지 않았습니다"
      description="실제 게시글 API 연결은 준비 중입니다."
    />
    <ApiErrorState v-else-if="anonymous && !keepForm" :error="UNAUTHORIZED" :retryable="false" />
    <ApiErrorState v-else-if="phase === 'load-error'" :error="loadError" :retryable="false" />
    <ApiErrorState v-else-if="notMine" :error="FORBIDDEN" :retryable="false" />
    <SkeletonBlock v-else-if="isEdit && !original" variant="post-form" label="글을 불러오는 중입니다…" />

    <form v-else id="post-editor" class="form list-card post-editor" novalidate :aria-busy="submitting" @submit.prevent="onSubmit">
      <div v-if="sessionLost" id="post-session-lost" class="notice" role="alert" tabindex="-1" data-testid="post-session-lost">
        <p>로그인이 끝났습니다. 쓰던 내용은 이 화면에 그대로 있습니다.</p>
        <p>
          <RouterLink :to="{ name: 'login' }" target="_blank" rel="noopener">새 창에서 로그인</RouterLink>한 뒤 이 화면으로 돌아와
          {{ isEdit ? '수정 저장' : '등록하기' }}를 눌러 주세요.
        </p>
      </div>
      <div v-if="saveNotice" id="post-submit-error" class="post-action-error post-save-unknown" tabindex="-1" data-testid="post-save-unknown">
        <ErrorState :title="SAVE_NOTICES[saveNotice].title" :message="SAVE_NOTICES[saveNotice].message" :retryable="false">
          <RouterLink class="button button--secondary" :to="{ name: 'board' }" target="_blank" rel="noopener">
            게시판에서 확인하기 (새 창)
          </RouterLink>
        </ErrorState>
      </div>
      <div v-else-if="submitError" id="post-submit-error" class="post-action-error" tabindex="-1">
        <ApiErrorState :error="submitError" :retryable="false" />
        <p class="field-hint">입력한 내용은 그대로 남아 있습니다. 다시 저장해 주세요.</p>
      </div>

      <fieldset class="form-fields" :disabled="submitting">
        <div class="post-form__pickers">
          <fieldset class="field choice-field" aria-describedby="post-category-msg">
            <legend>분류 선택 (필수)</legend>
            <div v-seg-slider class="seg">
              <label
                v-for="(c, index) in POST_CATEGORIES"
                :key="c"
                class="seg__item"
                :class="{ 'is-active': form.category === c }"
              >
                <input
                  :id="index === 0 ? 'post-category' : undefined"
                  v-model="form.category"
                  class="visually-hidden"
                  type="radio"
                  name="category"
                  :value="c"
                  :aria-invalid="fieldErrors.category ? 'true' : undefined"
                  aria-describedby="post-category-msg"
                />
                <span>{{ CATEGORY_LABELS[c] }}</span>
              </label>
            </div>
            <p id="post-category-msg" class="field-message field-message--error">{{ fieldErrors.category }}</p>
          </fieldset>

          <div class="field">
            <label for="post-itemId">품목 태그 (선택)</label>
            <span class="pick pick--form">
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
            </span>
            <p id="post-itemId-msg" class="field-message field-message--error">
              {{ fieldErrors.itemId || (itemsFailed ? '품목 목록을 불러오지 못했습니다. 품목 없이 저장할 수 있습니다.' : '') }}
            </p>
          </div>
        </div>

        <div class="field">
          <label for="post-title">제목 (필수)</label>
          <input
            id="post-title"
            v-model="form.title"
            class="input"
            type="text"
            autocomplete="off"
            placeholder="제목을 입력하세요"
            :aria-invalid="fieldErrors.title ? 'true' : undefined"
            aria-describedby="post-title-count post-title-msg"
          />
          <p id="post-title-count" class="field-hint field-count" :class="{ 'field-message--error': titleCount > POST_TITLE_MAX }">
            {{ titleCount }} / {{ POST_TITLE_MAX }}자
          </p>
          <p id="post-title-msg" class="field-message field-message--error">{{ fieldErrors.title }}</p>
        </div>

        <div class="field post-form__content">
          <label for="post-content">본문 (필수)</label>
          <textarea
            id="post-content"
            v-model="form.content"
            class="input post-textarea"
            rows="7"
            placeholder="밭 상황, 궁금한 점을 적어 주세요"
            :aria-invalid="fieldErrors.content ? 'true' : undefined"
            aria-describedby="post-content-count post-content-msg"
          ></textarea>
          <p
            id="post-content-count"
            class="field-hint field-count"
            :class="{ 'field-message--error': contentCount > POST_CONTENT_MAX }"
          >
            {{ contentCount }} / {{ POST_CONTENT_MAX }}자 (줄바꿈은 1자)
          </p>
          <p id="post-content-msg" class="field-message field-message--error">{{ fieldErrors.content }}</p>
        </div>

        <PostImageAttachments
          v-if="attachments"
          :manager="attachments"
          :disabled="submitting"
          :error="fieldErrors.imageIds || ''"
        />
      </fieldset>

      <div class="post-form__actions">
        <RouterLink class="button button--secondary post-form__cancel" :to="cancelTo">취소</RouterLink>
        <button class="button post-form__submit" type="submit" :disabled="submitting || sessionLost || attachments?.isBusy()">
          {{ saveLabel }}
        </button>
      </div>
      <p v-if="attachments" id="post-images-hint" class="field-hint post-form__hint">
        사진은 JPEG·PNG·WebP, 한 장 20MB(20,000,000바이트) 이하이며 형식은 서버가 최종 확인합니다. 올린 사진은 글을 저장할 때까지 24시간
        보관됩니다. 남은 자리 {{ attachments.remaining() }}장.
      </p>
    </form>

    <ConfirmDialog
      v-if="leaveAsking"
      title="작성 중인 내용을 버릴까요?"
      message="이 화면을 나가면 저장하지 않은 내용이 사라집니다."
      cancel-label="계속 작성"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
