<script setup>
import { onBeforeUnmount, ref } from 'vue'
import AiIcon from './AiIcon.vue'

/** AI-M4 기다리는 상태. 서버가 진행 단계를 알려 주지 않으므로 단계를 지어내지 않고, 오래 걸리면 안내를 바꾼다. */
defineProps({
  label: { type: String, default: '답을 만들고 있어요' },
  note: { type: String, default: '이미 보낸 질문은 취소해도 횟수에 포함될 수 있어요.' },
})
const emit = defineEmits(['cancel'])

const slow = ref(false)
const timer = setTimeout(() => (slow.value = true), 12_000)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="ai-card ai-card--answer ai-waiting" data-testid="ai-waiting">
    <p class="ai-waiting__bar">
      <span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span>
      <strong>{{ label }}</strong>
    </p>
    <h2 class="ai-card__title">화면이 멈춘 것이 아니에요</h2>
    <p class="ai-card__text">
      {{ slow ? '평소보다 오래 걸리고 있어요. 최대 1분까지 기다린 뒤 알려 드릴게요.' : '잠시만 기다려 주세요.' }}
    </p>
    <button type="button" class="ai-button ai-button--plain" @click="emit('cancel')">
      <AiIcon name="close" />기다리지 않고 취소하기
    </button>
    <p class="ai-card__sub">{{ note }}</p>
  </div>
</template>
