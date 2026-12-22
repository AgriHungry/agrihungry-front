<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { isApiError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { codePointLength, normalizeNewlines } from '@/features/posts/postContract'
import { BIO_MAX, buildProfilePatch, validateProfilePatch } from '@/features/profile/profileContract'

/**
 * M-2 내 정보(닉네임·자기소개) 수정. 실패해도 입력은 그대로 둔다.
 * "저장" 하나로 고른 사진(M-3)까지 저장한다: 화면 검증 → 사진 올리기 → 별명·소개 저장. 어느 단계든 실패하면 거기서 멈춘다.
 * changed는 이탈 확인이 읽는다. 모두 성공하면 saved(별명·소개를 안 바꿨으면 null), "취소"는 cancel을 알린다(닫기는 부모가 한다).
 */
const props = defineProps({
  api: { type: Object, required: true },
  profile: { type: Object, required: true },
  locked: { type: Boolean, default: false }, // 사진 요청이 진행 중
  photoPicked: { type: Boolean, default: false }, // 골라 두고 아직 올리지 않은 사진이 있다
  uploadPhoto: { type: Function, default: null }, // 고른 사진을 올리고 성공 여부를 돌려준다(오류 표시는 사진 부품이 한다)
})
const emit = defineEmits(['saved', 'cancel'])

const form = reactive({ nickname: props.profile.nickname, bio: props.profile.bio ?? '' })
const errors = ref({})
const apiError = shallowRef(null)
const busy = ref(false)

// 저장된 값이 바뀐 칸만 맞춘다 (통계만 다시 받은 때에는 입력 중인 값을 지우지 않음).
watch(
  () => props.profile.nickname,
  (next) => {
    form.nickname = next
  },
)
watch(
  () => props.profile.bio,
  (next) => {
    form.bio = next ?? ''
  },
)

const bioLength = computed(() => codePointLength(normalizeNewlines(form.bio)))
const changed = computed(() => Object.keys(buildProfilePatch(props.profile, form)).length > 0)

const formRef = ref(null)
const nicknameInput = ref(null)
defineExpose({ changed, busy, focus: () => nicknameInput.value?.focus() })
/** 아래 "저장"으로 보냈을 때 오류가 화면 밖에 남지 않게 첫 오류 칸으로 초점을 옮긴다. */
async function focusFirstError() {
  await nextTick()
  formRef.value?.querySelector('[aria-invalid="true"]')?.focus()
}

// 사진을 올리는 동안 이 폼이 사라지면(다른 계정·화면을 떠남) 남은 저장 요청을 보내지 않는다.
let gone = false
onBeforeUnmount(() => (gone = true))

async function onSubmit() {
  if (busy.value || props.locked || (!changed.value && !props.photoPicked)) return
  apiError.value = null
  const body = changed.value ? buildProfilePatch(props.profile, form) : null
  errors.value = body ? validateProfilePatch(body) : {}
  if (Object.keys(errors.value).length) return focusFirstError()
  busy.value = true
  try {
    if (props.photoPicked && !(await props.uploadPhoto())) return
    if (gone) return
    emit('saved', body ? await props.api.updateMe(body) : null)
  } catch (err) {
    const fields = isApiError(err) && err.code === 'INVALID_INPUT' ? err.errors.filter((e) => e.field in form) : []
    if (isApiError(err) && err.code === 'NICKNAME_DUPLICATED') {
      errors.value = { nickname: '이미 사용 중인 닉네임입니다.' }
    } else if (fields.length) {
      // 서버 message 원문 대신 정해진 문구를 쓴다.
      errors.value = Object.fromEntries(fields.map((e) => [e.field, '입력 값을 확인해 주세요.']))
    } else {
      apiError.value = err
    }
  } finally {
    busy.value = false
  }
  if (Object.keys(errors.value).length) await focusFirstError()
}
</script>

<template>
  <form id="profile-edit-form" ref="formRef" class="profile-edit form" novalidate @submit.prevent="onSubmit">
    <div class="field profile-edit__nickname">
      <label for="profile-nickname">별명 (닉네임)</label>
      <input
        id="profile-nickname"
        ref="nicknameInput"
        v-model="form.nickname"
        class="input"
        autocomplete="nickname"
        :readonly="busy"
        :aria-invalid="errors.nickname ? 'true' : undefined"
        aria-describedby="profile-nickname-hint profile-nickname-msg"
      />
      <p id="profile-nickname-hint" class="field-hint">한글·영문·숫자 2~12자</p>
      <p id="profile-nickname-msg" class="field-message field-message--error" role="status">{{ errors.nickname }}</p>
    </div>
    <div class="field profile-edit__bio">
      <label for="profile-bio">자기소개</label>
      <textarea
        id="profile-bio"
        v-model="form.bio"
        class="input post-textarea"
        rows="3"
        :readonly="busy"
        :aria-invalid="errors.bio ? 'true' : undefined"
        aria-describedby="profile-bio-hint profile-bio-msg"
      ></textarea>
      <p id="profile-bio-hint" class="field-hint">{{ BIO_MAX }}자 이하. 비우면 지워집니다. ({{ bioLength }}자)</p>
      <p id="profile-bio-msg" class="field-message field-message--error" role="status">{{ errors.bio }}</p>
    </div>
    <div class="profile-edit__actions">
      <button type="button" class="button button--secondary" :disabled="busy || locked" @click="emit('cancel')">취소</button>
      <button type="submit" class="button" :disabled="(!changed && !photoPicked) || busy || locked">{{ busy ? '저장 중…' : '저장' }}</button>
    </div>
    <ApiErrorState v-if="apiError" :error="apiError" :retryable="false" />
  </form>
</template>
