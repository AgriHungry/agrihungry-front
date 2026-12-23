<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue'
import { isAbortError } from '@/api/ApiError'
import { WATCH_LIMITS, describeWatchError, trimmedCodePointCount, validateGroupName } from '@/features/watch/watchContract'
import FormSheet from '@/components/common/FormSheet.vue'

/**
 * 관찰 그룹 이름 입력 시트 (SCRUM-119). 새 그룹 만들기(WG-2, 빈 그룹)와 이름 바꾸기(WG-4)가 함께 쓴다.
 * save(name)는 부모가 넘기는 요청 함수다. 저장 중에는 다시 누를 수 없고 시트를 닫을 수 없다.
 * 이름 중복(409)·입력 오류(400)는 입력 칸 아래에, 그 밖의 실패는 시트 위쪽 알림에 보인다.
 * 그룹이 없어진 오류(404)처럼 화면 전체가 바뀌어야 하는 오류는 'error'로 부모에게 넘긴다.
 */
const props = defineProps({
  mode: { type: String, default: 'create' }, // create | rename
  initialName: { type: String, default: '' },
  save: { type: Function, required: true },
})
const emit = defineEmits(['saved', 'close', 'dirty', 'error'])

const ids = { name: useId(), hint: useId(), error: useId() }
const name = ref(props.initialName)
const busy = ref(false)
const fieldError = ref('')
const failure = ref(null)
const failureRef = ref(null)

const dirty = computed(() => name.value.trim() !== props.initialName.trim())
watch(dirty, (value) => emit('dirty', value), { immediate: true })
const count = computed(() => trimmedCodePointCount(name.value))
const title = props.mode === 'rename' ? '그룹 이름 바꾸기' : '새 그룹 만들기'

async function submit() {
  if (busy.value) return
  failure.value = null
  fieldError.value = validateGroupName(name.value) ?? ''
  if (fieldError.value) return
  busy.value = true
  try {
    const result = await props.save(name.value.trim())
    emit('dirty', false)
    emit('saved', result)
  } catch (error) {
    if (isAbortError(error)) return
    const info = describeWatchError(error)
    if (info.list || info.refresh) {
      emit('dirty', false)
      emit('error', error)
      return
    }
    if (info.field === 'name') {
      fieldError.value = info.code === 'INVALID_INPUT' ? `그룹 이름은 1~${WATCH_LIMITS.name}자로 입력해 주세요.` : `${info.title}. ${info.message}`
    } else {
      failure.value = info
      await nextTick()
      failureRef.value?.focus()
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <FormSheet :title="title" :subtitle="mode === 'create' ? '빈 그룹으로 만든 뒤 그룹 화면에서 작물을 담아요.' : ''" :busy="busy" fade @close="emit('close')">
    <form class="watch-form" novalidate @submit.prevent="submit">
      <div v-if="failure" ref="failureRef" class="form-error" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
      </div>
      <div class="v-field">
        <div class="v-label">
          <label :for="ids.name">그룹 이름 <span class="watch-field__req">필수</span></label>
          <span class="v-count">{{ count }}/{{ WATCH_LIMITS.name }}자</span>
        </div>
        <input
          :id="ids.name"
          v-model="name"
          type="text"
          class="v-input"
          autocomplete="off"
          placeholder="예: 12월 출하 예정"
          data-autofocus
          :aria-invalid="fieldError ? 'true' : undefined"
          :aria-describedby="[ids.hint, fieldError ? ids.error : null].filter(Boolean).join(' ')"
        />
        <p :id="ids.hint" class="v-help">{{ WATCH_LIMITS.name }}자 이하 · 내 그룹끼리는 이름이 겹칠 수 없어요.</p>
        <p v-if="fieldError" :id="ids.error" class="field-message field-message--error" role="alert">{{ fieldError }}</p>
      </div>
      <div class="v-actions">
        <button type="button" class="button v-button v-button--outline v-cancel" @click="emit('close')">취소</button>
        <button type="submit" class="button v-button" :aria-disabled="busy ? 'true' : undefined" data-testid="name-submit">
          {{ busy ? '저장하는 중…' : mode === 'rename' ? '이름 바꾸기' : '그룹 만들기' }}
        </button>
      </div>
    </form>
  </FormSheet>
</template>
