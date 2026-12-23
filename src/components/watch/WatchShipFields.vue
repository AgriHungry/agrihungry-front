<script setup>
import { computed, ref, useId } from 'vue'
import { WATCH_LIMITS, shipDateBounds, trimmedCodePointCount } from '@/features/watch/watchContract'
import { formatDate } from '@/features/prices/priceFormat'
import { openDatePicker } from '@/features/watch/openDatePicker'

/**
 * 출하 예정일(필수, 오늘~+365일)과 메모(선택, 20자) 입력 (SCRUM-119). 검증 문구는 부모가 errors로 넘긴다.
 * 날짜는 브라우저 date 입력(min·max)을 쓴다. 범위 밖 값은 브라우저가 막지 못할 때도 부모 검증이 잡는다.
 * 칸 어디를 눌러도 달력이 열린다(SCRUM-167): showPicker가 있는 브라우저에서만 부르고, 막히면(예외) 조용히 넘어간다. 직접 입력은 그대로다.
 */
const shipDate = defineModel('shipDate', { type: String, default: '' })
const label = defineModel('label', { type: String, default: '' })
const props = defineProps({
  today: { type: String, required: true },
  errors: { type: Object, default: () => ({}) },
  disabled: { type: Boolean, default: false },
  autofocus: { type: Boolean, default: false },
})

const shipInput = ref(null)
const ids = { ship: useId(), shipHint: useId(), shipError: useId(), label: useId(), labelHint: useId(), labelError: useId() }
const bounds = computed(() => shipDateBounds(props.today))
const labelCount = computed(() => trimmedCodePointCount(label.value))
const openCalendar = () => openDatePicker(shipInput.value, props.disabled)
const describedBy = (hint, error, hasError) => [hint, hasError ? error : null].filter(Boolean).join(' ')
</script>

<template>
  <div class="watch-fields">
    <div class="v-field">
      <label :for="ids.ship" class="v-label"><span>출하 예정일 <span class="watch-field__req">필수</span></span></label>
      <input
        :id="ids.ship"
        ref="shipInput"
        v-model="shipDate"
        type="date"
        class="v-input"
        :min="bounds.min"
        :max="bounds.max"
        :disabled="disabled"
        :data-autofocus="autofocus ? '' : undefined"
        :aria-invalid="errors.shipDate ? 'true' : undefined"
        :aria-describedby="describedBy(ids.shipHint, ids.shipError, Boolean(errors.shipDate))"
        required
        @click="openCalendar"
      />
      <p :id="ids.shipHint" class="v-help">
        오늘부터 1년 안으로 골라 주세요.<span class="visually-hidden"> {{ formatDate(bounds.min) }}부터 {{ formatDate(bounds.max) }}까지예요.</span>
      </p>
      <p v-if="errors.shipDate" :id="ids.shipError" class="field-message field-message--error" role="alert">{{ errors.shipDate }}</p>
    </div>
    <div class="v-field">
      <div class="v-label">
        <label :for="ids.label">메모 <span class="watch-field__opt">선택</span></label>
        <span class="v-count">{{ labelCount }}/{{ WATCH_LIMITS.label }}자</span>
      </div>
      <input
        :id="ids.label"
        v-model="label"
        type="text"
        class="v-input"
        autocomplete="off"
        placeholder="예: 1차, 저장고 출하"
        :disabled="disabled"
        :aria-invalid="errors.label ? 'true' : undefined"
        :aria-describedby="describedBy(ids.labelHint, ids.labelError, Boolean(errors.label))"
      />
      <p :id="ids.labelHint" class="v-help">같은 작물의 여러 출하 건을 구분할 때 써요.</p>
      <p v-if="errors.label" :id="ids.labelError" class="field-message field-message--error" role="alert">{{ errors.label }}</p>
    </div>
  </div>
</template>
