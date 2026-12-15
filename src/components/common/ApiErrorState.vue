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
  /** 다시 시도할 수 있는 오류의 제목만 화면의 말로 바꾼다. 원인 문장은 오류 종류를 그대로 따른다. */
  title: { type: String, default: undefined },
  /** 이 화면의 목록으로 돌아가는 링크 { to, label }. 오류가 홈 이동을 안내하거나 안내가 없을 때 그 자리에 둔다. */
  back: { type: Object, default: null },
})
const emit = defineEmits(['retry'])
const info = computed(() => describeApiError(props.error))
// 로그인으로 보내는 안내는 그대로 둔다.
const action = computed(() => {
  const own = info.value.action
  return props.back && (!own || own.to === '/') ? props.back : own
})
</script>

<template>
  <div class="api-error" :data-error-kind="info.kind" :data-error-status="info.status || undefined">
    <ErrorState
      :title="(info.retryable && title) || info.title"
      :message="info.message"
      :retryable="retryable && info.retryable"
      @retry="emit('retry')"
    >
      <RouterLink v-if="action" :to="action.to" class="button" :class="{ 'button--secondary': retryable && info.retryable }">
        {{ action.label }}
      </RouterLink>
    </ErrorState>
  </div>
</template>
