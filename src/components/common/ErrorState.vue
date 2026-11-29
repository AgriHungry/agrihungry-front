<script setup>
import { onMounted, ref } from 'vue'

const props = defineProps({
  title: { type: String, default: '문제가 발생했습니다' },
  message: { type: String, default: '잠시 후 다시 시도해 주세요.' },
  retryable: { type: Boolean, default: true },
  retryLabel: { type: String, default: '다시 시도' },
  /** 표시될 때 재시도 버튼으로 포커스를 이동할지 여부 (키보드 사용자용) */
  autofocus: { type: Boolean, default: true },
  /** false면 role="alert" 즉시 안내를 끈다 (화면 전환 안내와 중복될 때) */
  alert: { type: Boolean, default: true },
})
const emit = defineEmits(['retry'])
const retryButton = ref(null)

onMounted(() => {
  if (props.retryable && props.autofocus) retryButton.value?.focus()
})
</script>

<template>
  <div class="state state--error" :role="alert ? 'alert' : undefined" data-state="error">
    <p class="state-title">{{ title }}</p>
    <p class="state-message">{{ message }}</p>
    <div class="state-actions">
      <button v-if="retryable" ref="retryButton" type="button" class="button" @click="emit('retry')">
        {{ retryLabel }}
      </button>
      <slot />
    </div>
  </div>
</template>
