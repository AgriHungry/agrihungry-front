<script setup>
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { isApiError } from '@/api/ApiError'
import ApiErrorState from './ApiErrorState.vue'
import EmptyState from './EmptyState.vue'
import ErrorState from './ErrorState.vue'
import LoadingState from './LoadingState.vue'
import { canTakeFocus, hasFocusWithin, isFocusLost } from '@/utils/focus'

/**
 * useAsyncData의 status에 맞춰 로딩/빈/오류/정상 화면을 전환한다.
 * 정상 데이터는 default slot(`#default="{ data }"`)으로 렌더링한다.
 * error가 ApiError이면 ApiErrorState(401/403/404/503 구분, 서버 원문 미노출)를 사용한다.
 */
const props = defineProps({
  status: { type: String, required: true },
  data: { type: null, default: null },
  error: { type: null, default: null },
  loadingMessage: { type: String, default: undefined },
  emptyTitle: { type: String, default: undefined },
  emptyDescription: { type: String, default: undefined },
  /** 검색·필터 결과가 없는 빈 상태면 "?" 아이콘 (시안 E3) */
  emptySearch: { type: Boolean, default: false },
  errorTitle: { type: String, default: undefined },
  /** API 오류 중 다시 시도할 수 있는 것의 제목(가격 화면) */
  apiErrorTitle: { type: String, default: undefined },
  /** 오류 카드 안의 "목록으로" 링크 { to, label } */
  errorBack: { type: Object, default: null },
})
const emit = defineEmits(['retry'])

// 포커스 복구: 상태 전환으로 영역 안의 포커스된 컨트롤(예: "다시 시도" 버튼)이 사라질 때만
// 영역 컨테이너로 포커스를 옮긴다. 영역 밖 컨트롤(시나리오 링크 등)에 있는 포커스는 건드리지 않는다.
const region = ref(null)
let focusWasInside = false
// 마우스 클릭 시 버튼에 포커스를 주지 않는 브라우저(Safari, macOS Firefox)에서도
// "다시 시도"를 누른 사용자는 이 영역을 조작 중인 것으로 본다 (다른 컨트롤에 포커스가 있으면 제외).
let retryActivated = false
function onRetry() {
  retryActivated = canTakeFocus(region.value)
  emit('retry')
}
watch(
  () => props.status,
  () => {
    // flush: 'pre' — DOM이 바뀌기 전, 포커스가 영역 안 컨트롤에 있었는지 기록
    focusWasInside = hasFocusWithin(region.value) || retryActivated
    retryActivated = false
  },
  { flush: 'pre' },
)
watch(
  () => props.status,
  () => {
    // flush: 'post' — DOM 갱신 후, 그 컨트롤이 사라져 포커스가 비었을 때만 복구
    if (focusWasInside && isFocusLost()) region.value?.focus()
    focusWasInside = false
  },
  { flush: 'post' },
)
</script>

<template>
  <div ref="region" class="async-region" tabindex="-1">
    <template v-if="status === 'loading' || status === 'idle'">
      <!-- loading 슬롯을 주면 그 모양(스켈레톤)을 그린다. 없으면 지금의 안내 문구다 (SCRUM-128). -->
      <slot v-if="$slots.loading" name="loading" />
      <LoadingState v-else :message="loadingMessage" />
    </template>
    <ApiErrorState v-else-if="status === 'error' && isApiError(error)" :error="error" :back="errorBack" :title="apiErrorTitle" @retry="onRetry" />
    <ErrorState
      v-else-if="status === 'error'"
      :title="errorTitle"
      :message="error?.message || undefined"
      @retry="onRetry"
    >
      <RouterLink v-if="errorBack" :to="errorBack.to" class="button button--secondary">{{ errorBack.label }}</RouterLink>
    </ErrorState>
    <EmptyState
      v-else-if="status === 'empty'"
      :class="{ 'state--search': emptySearch }"
      :title="emptyTitle"
      :description="emptyDescription"
    >
      <slot name="empty-actions" />
    </EmptyState>
    <slot v-else :data="data" />
  </div>
</template>
