<script setup>
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import CheckinPhoto from './CheckinPhoto.vue'
import {
  CHECKIN_PHOTO_ACCEPT,
  LIMITS,
  buildCheckinPatch,
  checkImageFile,
  checkMemo,
  describeChallengeError,
  formatMonthDay,
  textLength,
} from '@/features/challenges/challengeContract'

/**
 * 인증 메모·사진 덧붙이기·수정 (시안 CH-M7). 메모 200자(남은 글자 수), 사진 1장 올리기·바꾸기·빼기, 저장, 인증 삭제(확인).
 * 저장하지 않은 변경이 있는지는 dirty로 부모에 알린다(부모가 작성 중 이탈 보호를 건다).
 * 서버 오류(409·404 등)는 error 이벤트로 올려 부모가 화면 상태를 서버 값으로 다시 맞춘다.
 */
const props = defineProps({
  checkin: { type: Object, required: true },
  round: { type: Number, required: true },
  /** 덧붙이기(방금 한 인증)인지, 지난 기록 수정인지: 제목 문구만 다르다 */
  mode: { type: String, default: 'edit' },
  loadPhoto: { type: Function, required: true },
  /** 저장·삭제 요청. save(body) → 갱신된 인증, remove() → void. 부모가 API를 쥔다. */
  save: { type: Function, required: true },
  remove: { type: Function, required: true },
  goalAfterDelete: { type: String, default: '' },
})
const emit = defineEmits(['saved', 'removed', 'cancel', 'dirty', 'error'])

const memo = ref(props.checkin.memo ?? '')
const newPhoto = ref(null) // File
const newPhotoUrl = ref('')
const removePhoto = ref(false)
const memoError = ref('')
const photoError = ref('')
const failure = ref(null)
const saving = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const fileInput = ref(null)
const textareaId = useId()
const memoHintId = useId()

const length = computed(() => textLength(memo.value))
const remaining = computed(() => LIMITS.memo - length.value)
const hasPhoto = computed(() => newPhoto.value !== null || (props.checkin.imageUrl !== null && !removePhoto.value))
const patchBody = () => buildCheckinPatch({ original: props.checkin, memo: memo.value, image: newPhoto.value, removeImage: removePhoto.value })
const dirty = computed(() => patchBody() !== null)
watch(dirty, (value) => emit('dirty', value), { immediate: true })

function setPhoto(file) {
  if (newPhotoUrl.value) URL.revokeObjectURL(newPhotoUrl.value)
  newPhoto.value = file
  newPhotoUrl.value = file ? URL.createObjectURL(file) : ''
}
onBeforeUnmount(() => {
  if (newPhotoUrl.value) URL.revokeObjectURL(newPhotoUrl.value)
})

function onPick(event) {
  const file = event.target.files?.[0] ?? null
  event.target.value = ''
  if (!file) return
  const problem = checkImageFile(file, 'photo')
  photoError.value = problem ?? ''
  if (problem) return
  setPhoto(file)
  removePhoto.value = false
}
function onRemovePhoto() {
  photoError.value = ''
  if (newPhoto.value) setPhoto(null)
  else removePhoto.value = true
}

async function onSave() {
  failure.value = null
  memoError.value = checkMemo(memo.value) ?? ''
  if (memoError.value) return
  const body = patchBody()
  if (!body) {
    emit('cancel')
    return
  }
  saving.value = true
  try {
    emit('saved', await props.save(body))
  } catch (error) {
    failure.value = describeChallengeError(error)
    emit('error', error)
  } finally {
    saving.value = false
  }
}
async function onDelete() {
  deleting.value = true
  try {
    await props.remove()
    confirming.value = false
    emit('removed')
  } catch (error) {
    confirming.value = false
    failure.value = describeChallengeError(error)
    emit('error', error)
  } finally {
    deleting.value = false
  }
}
const title = computed(() => (props.mode === 'append' ? '메모·사진 덧붙이기' : `${props.round}회차 기록 고치기`))
const dateLabel = computed(() => formatMonthDay(props.checkin.date))
</script>

<template>
  <section class="ch-edit" aria-labelledby="ch-edit-title" data-testid="checkin-edit">
    <h3 id="ch-edit-title" class="ch-edit__title">{{ title }}<span class="ch-edit__date"> · {{ props.checkin.date.replaceAll('-', '.') }} · {{ round }}회차</span></h3>

    <div class="ch-edit__block">
      <div class="ch-edit__row">
        <label :for="textareaId" class="ch-edit__label">오늘 영농 메모 (선택)</label>
        <span class="ch-edit__count" :class="{ 'is-over': remaining < 0 }" aria-live="polite">{{ length }} / {{ LIMITS.memo }}자<span class="visually-hidden">, 남은 글자 {{ remaining }}자</span></span>
      </div>
      <textarea
        :id="textareaId"
        v-model="memo"
        class="input ch-edit__memo"
        rows="4"
        autocomplete="off"
        :aria-invalid="memoError || remaining < 0 ? 'true' : undefined"
        :aria-describedby="memoHintId"
        @input="memoError = ''"
      ></textarea>
      <p :id="memoHintId" class="field-hint" :class="{ 'field-message--error': memoError || remaining < 0 }">
        <template v-if="memoError || remaining < 0">{{ memoError || `메모는 ${LIMITS.memo}자까지 적을 수 있어요. ${-remaining}자를 줄여 주세요.` }}</template>
        <template v-else>메모와 사진은 나만 볼 수 있어요. 남은 글자 {{ remaining }}자</template>
      </p>
    </div>

    <div class="ch-edit__block">
      <div class="ch-edit__row">
        <span class="ch-edit__label" id="ch-photo-label">사진 1장 (선택)</span>
        <span v-if="hasPhoto" class="ch-badge ch-badge--ongoing">1장 첨부됨</span>
      </div>
      <img v-if="newPhoto" :src="newPhotoUrl" class="ch-edit__preview" :alt="`새로 고른 인증 사진: ${newPhoto.name}`" />
      <CheckinPhoto
        v-else-if="checkin.imageUrl && !removePhoto"
        :load="loadPhoto"
        :version="checkin.updatedAt"
        :alt="`${dateLabel} ${round}회차 인증 사진`"
        size="wide"
      />
      <p v-else class="field-hint">사진이 없어요. 아래 버튼으로 1장 올릴 수 있어요.</p>
      <input ref="fileInput" type="file" class="visually-hidden" :accept="CHECKIN_PHOTO_ACCEPT" tabindex="-1" aria-hidden="true" @change="onPick" />
      <div class="ch-edit__photo-actions" role="group" aria-labelledby="ch-photo-label">
        <button type="button" class="button button--secondary" @click="fileInput.click()">{{ hasPhoto ? '사진 바꾸기' : '사진 1장 올리기' }}</button>
        <button v-if="hasPhoto" type="button" class="button button--secondary" @click="onRemovePhoto">사진 빼기</button>
      </div>
      <p class="field-hint">JPEG, PNG 사진 1장, 20MB 이하</p>
      <p v-if="photoError" class="field-message field-message--error" role="alert">{{ photoError }}</p>
    </div>

    <div v-if="failure" class="form-error" role="alert" tabindex="-1">
      <strong>{{ failure.title }}</strong> {{ failure.message }}
    </div>

    <button type="button" class="button button--block ch-edit__save" :aria-disabled="saving ? 'true' : undefined" @click="!saving && onSave()">
      {{ saving ? '저장 중…' : '저장하기' }}
    </button>
    <button type="button" class="button button--secondary button--block" @click="emit('cancel')">닫기</button>
    <button type="button" class="button button--danger button--block" @click="confirming = true">이 날짜의 인증 삭제하기</button>

    <ConfirmDialog
      v-if="confirming"
      :title="`${dateLabel} 인증을 삭제할까요?`"
      :message="`남긴 메모와 사진이 함께 지워지고, 내 달성도가 ${goalAfterDelete}로 줄어들어요.`"
      confirm-label="인증 삭제"
      busy-label="삭제하는 중…"
      :busy="deleting"
      @cancel="confirming = false"
      @confirm="onDelete"
    />
  </section>
</template>
