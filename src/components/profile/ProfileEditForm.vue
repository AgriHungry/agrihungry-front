<script setup>
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { isApiError } from '@/api/ApiError'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { codePointLength, normalizeNewlines } from '@/features/posts/postContract'
import { BIO_MAX, buildProfilePatch, validateProfilePatch } from '@/features/profile/profileContract'

/** M-2 내 정보(닉네임·자기소개) 수정. 실패해도 입력은 그대로 둔다. */
const props = defineProps({
  api: { type: Object, required: true },
  profile: { type: Object, required: true },
})
const emit = defineEmits(['saved'])

const form = reactive({ nickname: props.profile.nickname, bio: props.profile.bio ?? '' })
const errors = ref({})
const apiError = shallowRef(null)
const message = ref('')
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

async function onSubmit() {
  if (busy.value || !changed.value) return
  message.value = ''
  apiError.value = null
  const body = buildProfilePatch(props.profile, form)
  errors.value = validateProfilePatch(body)
  if (Object.keys(errors.value).length) return
  busy.value = true
  try {
    emit('saved', await props.api.updateMe(body))
    message.value = '내 정보를 저장했습니다.'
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
}
</script>

<template>
  <section class="panel" aria-labelledby="profile-edit-title">
    <h2 id="profile-edit-title" class="section-title">내 정보 수정</h2>
    <form class="form" novalidate @submit.prevent="onSubmit">
      <div class="field">
        <label for="profile-nickname">닉네임</label>
        <input
          id="profile-nickname"
          v-model="form.nickname"
          class="input"
          autocomplete="nickname"
          :readonly="busy"
          :aria-invalid="errors.nickname ? 'true' : undefined"
          aria-describedby="profile-nickname-msg"
        />
        <p id="profile-nickname-msg" class="field-message field-message--error" role="status">{{ errors.nickname }}</p>
      </div>
      <div class="field">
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
        <p id="profile-bio-hint" class="field-hint">{{ bioLength }} / {{ BIO_MAX }}자. 비우면 지워집니다.</p>
        <p id="profile-bio-msg" class="field-message field-message--error" role="status">{{ errors.bio }}</p>
      </div>
      <div>
        <button type="submit" class="button" :disabled="!changed || busy">{{ busy ? '저장 중…' : '저장' }}</button>
      </div>
      <p v-if="message" class="field-hint" role="status">{{ message }}</p>
      <ApiErrorState v-if="apiError" :error="apiError" :retryable="false" />
    </form>
  </section>
</template>
