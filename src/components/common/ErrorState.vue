<script setup>
import { onMounted, ref } from 'vue'
import { canTakeFocus } from '@/utils/focus'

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
const root = ref(null)
const retryButton = ref(null)

// 늦게 도착한 오류가 사용자가 조작 중인 다른 컨트롤(예: 시나리오 링크)의 포커스를 빼앗지 않도록,
// 포커스가 비어 있거나 이 오류가 속한 비동기 영역(.async-region) 안에 있을 때만 재시도 버튼으로 옮긴다.
onMounted(() => {
  if (!props.retryable || !props.autofocus) return
  const scope = root.value?.closest('.async-region') ?? root.value
  if (canTakeFocus(scope)) retryButton.value?.focus()
})
</script>

<template>
  <!-- state--retry: 다시 시도할 수 있는 오류(연결 문제 등)는 시안 E4의 보조색(테라코타) 아이콘·버튼으로 보여 준다. -->
  <div ref="root" class="state state--error" :class="{ 'state--retry': retryable }" :role="alert ? 'alert' : undefined" data-state="error">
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
