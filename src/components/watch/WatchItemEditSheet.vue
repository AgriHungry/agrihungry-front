<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { isAbortError } from '@/api/ApiError'
import { buildItemPatch, describeWatchError, itemTitle, validateLabel, validateShipDate } from '@/features/watch/watchContract'
import FormSheet from '@/components/common/FormSheet.vue'
import WatchShipFields from './WatchShipFields.vue'

/**
 * 출하일·메모 고치기 (SCRUM-119, WG-7). 바뀐 필드만 보내고, 기준가는 서버가 그대로 둔다(안내 문구로 알린다).
 * 이미 지난 출하일은 그대로 둘 수 있지만, 바꿀 때는 오늘~+365일이어야 한다(계약 4장).
 * save(patch)는 부모의 요청 함수다. 항목·그룹이 없어진 오류는 'error'로 부모에게 넘긴다.
 */
const props = defineProps({
  item: { type: Object, required: true },
  today: { type: String, required: true },
  save: { type: Function, required: true },
})
const emit = defineEmits(['saved', 'close', 'dirty', 'error'])

const shipDate = ref(props.item.shipDate)
const label = ref(props.item.label ?? '')
const errors = ref({})
const busy = ref(false)
const failure = ref(null)
const failureRef = ref(null)

const patch = computed(() => buildItemPatch(props.item, { shipDate: shipDate.value, label: label.value }))
watch(() => patch.value !== null, (value) => emit('dirty', value), { immediate: true })

async function submit() {
  if (busy.value) return
  failure.value = null
  if (!patch.value) {
    emit('close')
    return
  }
  const next = {
    // 출하일을 바꾸지 않았으면 지난 날짜여도 검사하지 않는다(메모만 고칠 수 있게).
    shipDate: 'shipDate' in patch.value ? validateShipDate(shipDate.value, props.today) : null,
    label: validateLabel(label.value),
  }
  errors.value = next
  if (next.shipDate || next.label) return
  busy.value = true
  try {
    const updated = await props.save(patch.value)
    emit('dirty', false)
    emit('saved', updated)
  } catch (error) {
    if (isAbortError(error)) return
    const info = describeWatchError(error)
    if (info.list || info.refresh) {
      emit('dirty', false)
      emit('error', error)
      return
    }
    if (info.field === 'shipDate' || info.field === 'label') {
      errors.value = { [info.field]: info.code === 'INVALID_INPUT' ? '입력한 값을 확인해 주세요.' : `${info.title}. ${info.message}` }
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
  <FormSheet title="출하일·메모 고치기" :subtitle="`${itemTitle(item.item)} · ${item.region.name}`" :busy="busy" @close="emit('close')">
    <form class="watch-form" novalidate @submit.prevent="submit">
      <div v-if="failure" ref="failureRef" class="form-error" role="alert" tabindex="-1">
        <strong>{{ failure.title }}</strong> {{ failure.message }}
      </div>
      <WatchShipFields v-model:ship-date="shipDate" v-model:label="label" :today="today" :errors="errors" autofocus />
      <p class="v-note">출하일·메모를 고쳐도 등록할 때 정한 기준가는 바뀌지 않아요.</p>
      <div class="v-actions">
        <button type="button" class="button v-button v-button--outline v-cancel" @click="emit('close')">취소</button>
        <button type="submit" class="button v-button" :aria-disabled="busy ? 'true' : undefined" data-testid="edit-submit">
          {{ busy ? '저장하는 중…' : '저장하기' }}
        </button>
      </div>
    </form>
  </FormSheet>
</template>
