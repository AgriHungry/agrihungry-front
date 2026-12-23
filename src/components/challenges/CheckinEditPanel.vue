<script setup>
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import ConfirmDialog from '@/components/common/ConfirmDialog.vue'
import FormSheet from '@/components/common/FormSheet.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import CheckinPhoto from './CheckinPhoto.vue'
import {
  CHECKIN_PHOTO_ACCEPT,
  LIMITS,
  buildCheckinPatch,
  checkImageFile,
  checkMemo,
  describeChallengeError,
  formatDayLabel,
  formatMonthDay,
  lfCodePointCount,
} from '@/features/challenges/challengeContract'

/**
 * 인증 시트 (v5.1 checkin_sheet·checkin_dialog, SCRUM-133). 767px 이하는 아래 시트, 768px 이상은 가운데 대화상자다.
 * - mode 'create': "오늘 인증하기". 메모·사진은 선택이고 둘 다 없이 저장해도 인증된다(save({ memo, image }), CH-9).
 * - mode 'edit' | 'append': 남긴 기록의 메모 200자·사진 1장 올리기·바꾸기·빼기, 저장(바뀐 것만, CH-10), 인증 삭제(확인).
 * 저장하지 않은 변경이 있는지는 dirty로 부모에 알린다(부모가 작성 중 이탈 보호를 건다). 시트를 닫을 때도 버릴지 묻는다.
 * 서버 오류(409·404 등)는 error 이벤트로 올려 부모가 화면 상태를 서버 값으로 다시 맞춘다.
 */
const props = defineProps({
  checkin: { type: Object, required: true },
  round: { type: Number, required: true },
  mode: { type: String, default: 'edit' },
  challengeTitle: { type: String, default: '' },
  loadPhoto: { type: Function, default: null },
  /** 저장·삭제 요청. 부모가 API를 쥔다. */
  save: { type: Function, required: true },
  remove: { type: Function, default: null },
  goalAfterDelete: { type: String, default: '' },
})
const emit = defineEmits(['saved', 'removed', 'cancel', 'dirty', 'error'])

const creating = computed(() => props.mode === 'create')
const memo = ref(props.checkin.memo ?? '')
const newPhoto = ref(null) // File
const newPhotoUrl = ref('')
const removePhoto = ref(false)
const memoError = ref('')
const photoError = ref('')
const failure = ref(null)
const saving = ref(false)
const confirming = ref(false)
const discarding = ref(false)
const deleting = ref(false)
const fileInput = ref(null)
const textareaId = useId()
const memoHintId = useId()

const length = computed(() => lfCodePointCount(memo.value))
const remaining = computed(() => LIMITS.memo - length.value)
const hasPhoto = computed(() => newPhoto.value !== null || (Boolean(props.checkin.imageUrl) && !removePhoto.value))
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
  if (saving.value) return
  failure.value = null
  memoError.value = checkMemo(memo.value) ?? ''
  if (memoError.value) return
  const body = creating.value ? { memo: memo.value, image: newPhoto.value } : patchBody()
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
function onClose() {
  if (dirty.value) discarding.value = true
  else emit('cancel')
}
const dateLabel = computed(() => formatMonthDay(props.checkin.date))
const subtitle = computed(() => [formatDayLabel(props.checkin.date), props.challengeTitle].filter(Boolean).join(' · '))
</script>

<template>
  <FormSheet :title="`${round}회차 인증`" :subtitle="subtitle" :busy="saving || deleting" fade @close="onClose">
    <div class="ch-edit" data-testid="checkin-edit">
      <div v-if="failure" class="form-error" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
      </div>

      <div class="v-field">
        <label class="v-label" :for="textareaId">오늘 영농 메모 (선택)</label>
        <textarea
          :id="textareaId"
          v-model="memo"
          class="v-input ch-edit__memo"
          rows="4"
          autocomplete="off"
          placeholder="오늘 한 일을 짧게 적어 보세요"
          :aria-invalid="memoError || remaining < 0 ? 'true' : undefined"
          :aria-describedby="memoHintId"
          @input="memoError = ''"
        ></textarea>
        <p :id="memoHintId" class="v-help" :class="{ 'field-message--error': memoError || remaining < 0 }" aria-live="polite">
          <template v-if="memoError || remaining < 0">{{ memoError || `메모는 ${LIMITS.memo}자까지 적을 수 있어요. ${-remaining}자를 줄여 주세요.` }}</template>
          <template v-else>메모와 사진은 나만 볼 수 있어요. 남은 글자 {{ remaining }}</template>
        </p>
      </div>

      <div class="v-field ch-edit__photo">
        <span class="v-label" id="ch-photo-label">사진 1장 (선택)</span>
        <input ref="fileInput" type="file" class="visually-hidden" :accept="CHECKIN_PHOTO_ACCEPT" tabindex="-1" aria-hidden="true" @change="onPick" />
        <div class="v-photo-row" role="group" aria-labelledby="ch-photo-label">
          <img v-if="newPhoto" :src="newPhotoUrl" class="ch-edit__preview" :alt="`새로 고른 인증 사진: ${newPhoto.name}`" />
          <CheckinPhoto
            v-else-if="hasPhoto && loadPhoto"
            :load="loadPhoto"
            :version="checkin.updatedAt"
            :alt="`${dateLabel} ${round}회차 인증 사진`"
          />
          <button v-else type="button" class="v-photo-add" @click="fileInput.click()">
            <UiIcon name="camera" /><span aria-hidden="true">0 / 1</span><span class="visually-hidden">사진 1장 올리기</span>
          </button>
          <div v-if="hasPhoto" class="ch-edit__photo-actions">
            <button type="button" class="button v-button--outline" @click="fileInput.click()">사진 바꾸기</button>
            <button type="button" class="button v-button--outline" @click="onRemovePhoto">사진 빼기</button>
          </div>
          <p v-else class="v-help">JPEG, PNG 사진 1장, 20MB 이하</p>
        </div>
        <p v-if="photoError" class="field-message field-message--error" role="alert">{{ photoError }}</p>
      </div>

      <div class="v-actions ch-edit__actions">
        <button type="button" class="button v-button v-button--block ch-edit__save" :aria-disabled="saving ? 'true' : undefined" data-testid="checkin-save" @click="onSave">
          {{ saving ? '저장 중…' : '저장하기' }}
        </button>
        <button v-if="!creating" type="button" class="ch-edit__delete" @click="confirming = true">이 날짜의 인증 삭제하기</button>
      </div>
    </div>
  </FormSheet>

  <!-- 확인 창은 시트 밖에 둔다: 시트 안에 두면 Esc가 시트까지 닫는다. -->
  <ConfirmDialog
    v-if="confirming"
    :title="`${dateLabel} 인증을 삭제할까요?`"
    :message="`남긴 메모와 사진이 함께 지워지고, 내 달성도가 ${goalAfterDelete}로 줄어들어요.`"
    confirm-label="삭제하기"
    busy-label="삭제하는 중…"
    :busy="deleting"
    @cancel="confirming = false"
    @confirm="onDelete"
  />
  <ConfirmDialog
    v-if="discarding"
    title="적은 내용을 버릴까요?"
    message="닫으면 저장하지 않은 메모와 사진이 사라져요."
    cancel-label="계속 적기"
    confirm-label="버리기"
    @cancel="discarding = false"
    @confirm="emit('cancel')"
  />
</template>
