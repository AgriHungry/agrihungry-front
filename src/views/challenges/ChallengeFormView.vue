<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import EmptyState from '@/components/common/EmptyState.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import { useLeaveConfirm } from '@/composables/useLeaveConfirm'
import { registerUnsavedInput } from '@/router/unsavedInput'
import { useAuthStore } from '@/stores/auth'
import { useUserStore } from '@/stores/user'
import { waitForAuthSettled } from '@/features/posts/authReady'
import {
  COVER_ACCEPT,
  LIMITS,
  buildChallengeForm,
  checkImageFile,
  describeChallengeError,
  mapServerFieldErrors,
  textLength,
  todayKst,
  validateChallengeForm,
} from '@/features/challenges/challengeContract'
import { loadChallengeSource, setChallengeFlash } from '@/features/challenges/challengeSource'
import '@/styles/challenge.css'

/**
 * 관리자 챌린지 등록 (CH-1, 시안 CH-M9). 관리자(M-1 role ADMIN)만 쓸 수 있다: 일반 회원에게는 권한 안내만 보인다.
 * 입력 오류는 필드 옆에 보이고, 서버의 필드 오류(errors)도 같은 자리에 보인다. 등록한 뒤에는 상세로 간다.
 * 등록한 뒤에는 수정할 수 없다(수정 기능 없음). 입력 중 이탈은 작성 중 이탈 보호가 확인한다.
 */
const router = useRouter()
const auth = useAuthStore()
const user = useUserStore()

const source = shallowRef(null)
const ready = ref(false)
const today = todayKst()

const form = reactive({ title: '', description: '', startDate: '', endDate: '', goalCount: '', image: null })
const imageUrl = ref('')
const errors = ref({})
const submitted = ref(false)
const submitting = ref(false)
const saved = ref(false)
const failure = ref(null)
const failureRef = ref(null)
const fileInput = ref(null)
const fields = { title: ref(null), description: ref(null), image: ref(null), startDate: ref(null), endDate: ref(null), goalCount: ref(null) }

const isAdmin = computed(() => user.profile?.role === 'ADMIN')
const dirty = () => !saved.value && Boolean(form.title || form.description || form.startDate || form.endDate || form.goalCount || form.image)
const unregisterUnsaved = registerUnsavedInput(dirty)
const { asking: leaveAsking, stay, leave } = useLeaveConfirm(dirty)

onMounted(async () => {
  source.value = await loadChallengeSource()
  await waitForAuthSettled(auth)
  await user.ensureLoaded()
  ready.value = true
})
onBeforeUnmount(() => {
  unregisterUnsaved()
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
})

const titleCount = computed(() => textLength(form.title))
const descriptionCount = computed(() => textLength(form.description))

// 제출을 한 번 시도한 뒤에는 고치는 즉시 오류를 다시 계산한다(서버 오류는 그 필드를 고칠 때까지 남는다).
const serverFields = ref({})
watch(
  () => ({ ...form }),
  (now, before) => {
    for (const name of Object.keys(serverFields.value)) if (now[name] !== before?.[name]) delete serverFields.value[name]
    if (submitted.value) revalidate()
  },
)
function revalidate() {
  errors.value = { ...validateChallengeForm(form, today), ...serverFields.value }
}

function onPick(event) {
  const file = event.target.files?.[0] ?? null
  event.target.value = ''
  if (!file) return
  const problem = checkImageFile(file, 'cover')
  if (problem) {
    errors.value = { ...errors.value, image: problem }
    return
  }
  setImage(file)
  const { image: _drop, ...rest } = errors.value
  errors.value = rest
}
function setImage(file) {
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  form.image = file
  imageUrl.value = file ? URL.createObjectURL(file) : ''
}

async function focusFirstError() {
  await nextTick()
  const order = ['title', 'description', 'image', 'startDate', 'endDate', 'goalCount']
  const first = order.find((name) => errors.value[name])
  fields[first]?.value?.focus?.()
}

async function onSubmit() {
  if (submitting.value) return
  submitted.value = true
  failure.value = null
  serverFields.value = {}
  errors.value = validateChallengeForm(form, today)
  if (Object.keys(errors.value).length > 0) {
    await focusFirstError()
    return
  }
  submitting.value = true
  try {
    const created = await source.value.api.create(buildChallengeForm(form))
    saved.value = true
    setChallengeFlash('챌린지를 등록했어요.')
    await router.replace({ name: 'challenge-detail', params: { challengeId: created.challengeId } })
  } catch (error) {
    if (isAbortError(error)) return
    const info = describeChallengeError(error)
    const { fields: server, other } = mapServerFieldErrors(error)
    if (info.code === 'INVALID_IMAGE' || info.code === 'IMAGE_TOO_LARGE' || info.status === 413) server.image = `${info.title}. ${info.message}`
    serverFields.value = server
    errors.value = { ...errors.value, ...server }
    if (Object.keys(server).length === 0 || other.length > 0 || info.code !== 'INVALID_INPUT') failure.value = info
    await nextTick()
    if (Object.keys(server).length > 0) await focusFirstError()
    else failureRef.value?.focus()
  } finally {
    submitting.value = false
  }
}
const describedBy = (name) => (errors.value[name] ? `ch-form-${name}-error` : undefined)
</script>

<template>
  <section class="page ch-page ch-form" aria-labelledby="ch-form-title" data-page="challenge-new">
    <p class="board-back"><RouterLink :to="{ name: 'challenges' }">← 챌린지 목록으로</RouterLink></p>
    <div class="ch-head">
      <h1 id="ch-form-title" class="page-title">챌린지 등록</h1>
      <span v-if="isAdmin" class="ch-badge ch-badge--admin">관리자</span>
    </div>

    <LoadingState v-if="!ready || user.status === 'loading' || user.status === 'idle'" message="권한을 확인하는 중이에요…" />
    <ApiErrorState v-else-if="user.status === 'error'" :error="user.error" @retry="user.load()" />
    <EmptyState v-else-if="!isAdmin" title="관리자만 챌린지를 등록할 수 있어요" description="챌린지 등록은 관리자 계정만 쓸 수 있어요. 챌린지 목록으로 돌아가 주세요.">
      <RouterLink :to="{ name: 'challenges' }" class="button">챌린지 목록으로</RouterLink>
    </EmptyState>

    <template v-else>
      <p v-if="source?.notice" class="notice notice--sample">{{ source.notice }}</p>
      <p class="ch-warning" role="note">등록한 뒤에는 수정할 수 없어요. 시작일·종료일과 목표 횟수를 꼭 확인해 주세요.</p>

      <form class="form ch-form__body" novalidate @submit.prevent="onSubmit">
        <div class="form-fields">
          <div class="field">
            <span class="ch-form__label">챌린지 유형</span>
            <span class="ch-badge ch-badge--ongoing ch-form__type">영농 인증 챌린지</span>
          </div>

          <div class="field" :class="{ 'is-invalid': errors.title }">
            <label for="ch-title">제목 (필수)</label>
            <input id="ch-title" :ref="fields.title" v-model="form.title" class="input" type="text" autocomplete="off" :aria-invalid="errors.title ? 'true' : undefined" :aria-describedby="describedBy('title')" />
            <p class="field-hint">{{ titleCount }} / {{ LIMITS.title }}자</p>
            <p v-if="errors.title" id="ch-form-title-error" class="field-message field-message--error" role="alert">{{ errors.title }}</p>
          </div>

          <div class="field" :class="{ 'is-invalid': errors.description }">
            <label for="ch-description">설명 (필수)</label>
            <textarea id="ch-description" :ref="fields.description" v-model="form.description" class="input ch-form__textarea" rows="4" :aria-invalid="errors.description ? 'true' : undefined" :aria-describedby="describedBy('description')"></textarea>
            <p class="field-hint">{{ descriptionCount }} / {{ LIMITS.description }}자</p>
            <p v-if="errors.description" id="ch-form-description-error" class="field-message field-message--error" role="alert">{{ errors.description }}</p>
          </div>

          <div class="field">
            <span id="ch-image-label" class="ch-form__label">대표 이미지 (선택 · 1장)</span>
            <img v-if="form.image" :src="imageUrl" class="ch-edit__preview" :alt="`선택한 대표 이미지: ${form.image.name}`" />
            <input ref="fileInput" type="file" class="visually-hidden" :accept="COVER_ACCEPT" tabindex="-1" aria-hidden="true" @change="onPick" />
            <div class="ch-edit__photo-actions" role="group" aria-labelledby="ch-image-label">
              <button :ref="fields.image" type="button" class="button button--secondary" :aria-describedby="describedBy('image')" @click="fileInput.click()">{{ form.image ? '대표 이미지 바꾸기' : '대표 이미지 1장 선택하기' }}</button>
              <button v-if="form.image" type="button" class="button button--secondary" @click="setImage(null)">이미지 빼기</button>
            </div>
            <p class="field-hint">JPEG, PNG, WebP 이미지 1장, 20MB 이하. 없으면 기본 그림이 보여요.</p>
            <p v-if="errors.image" id="ch-form-image-error" class="field-message field-message--error" role="alert">{{ errors.image }}</p>
          </div>

          <div class="field" :class="{ 'is-invalid': errors.startDate }">
            <label for="ch-start">시작일 (필수)</label>
            <input id="ch-start" :ref="fields.startDate" v-model="form.startDate" class="input" type="date" :min="today" :aria-invalid="errors.startDate ? 'true' : undefined" :aria-describedby="describedBy('startDate')" />
            <p class="field-hint">오늘({{ today }}) 이후 날짜로 골라 주세요.</p>
            <p v-if="errors.startDate" id="ch-form-startDate-error" class="field-message field-message--error" role="alert">{{ errors.startDate }}</p>
          </div>

          <div class="field" :class="{ 'is-invalid': errors.endDate }">
            <label for="ch-end">종료일 (필수)</label>
            <input id="ch-end" :ref="fields.endDate" v-model="form.endDate" class="input" type="date" :min="form.startDate || today" :aria-invalid="errors.endDate ? 'true' : undefined" :aria-describedby="describedBy('endDate')" />
            <p class="field-hint">시작일 이후이고 기간은 최대 {{ LIMITS.periodMaxDays }}일이에요.</p>
            <p v-if="errors.endDate" id="ch-form-endDate-error" class="field-message field-message--error" role="alert">{{ errors.endDate }}</p>
          </div>

          <div class="field" :class="{ 'is-invalid': errors.goalCount }">
            <label for="ch-goal">목표 인증 횟수 (필수)</label>
            <input id="ch-goal" :ref="fields.goalCount" v-model="form.goalCount" class="input" type="text" inputmode="numeric" autocomplete="off" :aria-invalid="errors.goalCount ? 'true' : undefined" :aria-describedby="describedBy('goalCount')" />
            <p class="field-hint">1회 이상, 기간의 날 수 이하로 적어 주세요. 하루에 한 번만 인증할 수 있어요.</p>
            <p v-if="errors.goalCount" id="ch-form-goalCount-error" class="field-message field-message--error" role="alert">{{ errors.goalCount }}</p>
          </div>
        </div>

        <div v-if="failure" ref="failureRef" class="form-error" role="alert" tabindex="-1">
          <strong>{{ failure.title }}</strong> {{ failure.message }}
        </div>

        <button type="submit" class="button button--block ch-form__submit" :aria-disabled="submitting ? 'true' : undefined">
          {{ submitting ? '등록하는 중…' : '챌린지 등록하기' }}
        </button>
      </form>
    </template>

    <ConfirmDialog
      v-if="leaveAsking"
      title="작성 중인 내용을 버릴까요?"
      message="이 화면을 나가면 입력한 내용이 사라져요."
      cancel-label="계속 작성"
      confirm-label="나가기"
      @cancel="stay"
      @confirm="leave"
    />
  </section>
</template>
