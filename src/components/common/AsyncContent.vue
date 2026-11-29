<script setup>
import { ref, watch } from 'vue'
import EmptyState from './EmptyState.vue'
import ErrorState from './ErrorState.vue'
import LoadingState from './LoadingState.vue'

/**
 * useAsyncData의 status에 맞춰 로딩/빈/오류/정상 화면을 전환한다.
 * 정상 데이터는 default slot(`#default="{ data }"`)으로 렌더링한다.
 */
const props = defineProps({
  status: { type: String, required: true },
  data: { type: null, default: null },
  error: { type: null, default: null },
  loadingMessage: { type: String, default: undefined },
  emptyTitle: { type: String, default: undefined },
  emptyDescription: { type: String, default: undefined },
  errorTitle: { type: String, default: undefined },
})
const emit = defineEmits(['retry'])

// 오류 화면의 "다시 시도" 버튼은 재시도 시 사라지므로, 포커스를 영역 컨테이너로 옮겨 잃지 않게 한다.
const region = ref(null)
watch(
  () => props.status,
  (next, prev) => {
    if (prev === 'error' && next !== 'error') region.value?.focus()
  },
  { flush: 'pre' },
)
</script>

<template>
  <div ref="region" class="async-region" tabindex="-1">
    <LoadingState v-if="status === 'loading' || status === 'idle'" :message="loadingMessage" />
    <ErrorState
      v-else-if="status === 'error'"
      :title="errorTitle"
      :message="error?.message || undefined"
      @retry="emit('retry')"
    />
    <EmptyState v-else-if="status === 'empty'" :title="emptyTitle" :description="emptyDescription">
      <slot name="empty-actions" />
    </EmptyState>
    <slot v-else :data="data" />
  </div>
</template>
