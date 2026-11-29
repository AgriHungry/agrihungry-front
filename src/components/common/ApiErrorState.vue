<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { describeApiError } from '@/api/errorPresentation'
import ErrorState from './ErrorState.vue'

/**
 * API 오류용 공통 상태 화면. 401/403/404/503 등을 구분해 정해진 문구만 보여준다.
 * 서버의 detail·title 원문은 표시하지 않는다. 재시도 버튼 포커스 동작은 ErrorState를 그대로 쓴다.
 */
const props = defineProps({
  error: { type: null, required: true },
  /** 재시도 버튼 대신 같은 영역 밖 동작만 제공하고 싶을 때 false */
  retryable: { type: Boolean, default: true },
})
const emit = defineEmits(['retry'])
const info = computed(() => describeApiError(props.error))
</script>

<template>
  <div class="api-error" :data-error-kind="info.kind" :data-error-status="info.status || undefined">
    <ErrorState
      :title="info.title"
      :message="info.message"
      :retryable="retryable && info.retryable"
      @retry="emit('retry')"
    >
      <RouterLink v-if="info.action" :to="info.action.to" class="button button--secondary">
        {{ info.action.label }}
      </RouterLink>
    </ErrorState>
  </div>
</template>
