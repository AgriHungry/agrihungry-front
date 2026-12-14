<script setup>
import { ref, useId } from 'vue'
import { useModalDialog } from '@/composables/useModalDialog'

/**
 * 출하 지켜보기의 시트 틀 (SCRUM-119). 부모가 v-if로 열고 닫는다. 바탕·머리는 품목 선택 시트(.item-sheet)와 같고,
 * 768px 이상에서는 가운데 카드로 보인다(watch.css). Figma 미확인: 기존 시트 패턴(ItemSheet·PostManageSheet)만 따른다.
 * 접근성: 모달 <dialog>, Tab은 안에서 돌고, Esc·"닫기"·바깥 누름으로 닫는다. busy(저장 중)에는 닫지 않는다.
 * 첫 초점은 [data-autofocus] 요소, 없으면 첫 입력·버튼, 그것도 없으면 닫기 버튼이다. 닫힌 뒤 초점은 부모가 돌려놓는다.
 */
const props = defineProps({
  title: { type: String, required: true },
  busy: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

const titleId = useId()
const dialog = ref(null)
const body = ref(null)
const closeButton = ref(null)

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const focusables = () => [...(body.value?.querySelectorAll(FOCUSABLE) ?? [])]

function close() {
  if (!props.busy) emit('close')
}

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => body.value?.querySelector('[data-autofocus]') ?? focusables()[0] ?? closeButton.value,
  edges: () => [closeButton.value, focusables().at(-1) ?? closeButton.value],
  onClose: close,
})
</script>

<template>
  <dialog
    ref="dialog"
    class="item-sheet watch-sheet"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-busy="busy ? 'true' : undefined"
    @cancel.prevent="close"
    @keydown.esc.prevent="close"
    @keydown.tab="onTab"
    @click.self="close"
  >
    <div class="item-sheet__body">
      <div class="item-sheet__head">
        <h2 :id="titleId" class="item-sheet__title">{{ title }}</h2>
        <button ref="closeButton" type="button" class="item-sheet__close" :aria-disabled="busy ? 'true' : undefined" @click="close">닫기</button>
      </div>
      <div ref="body" class="watch-sheet__content">
        <slot />
      </div>
    </div>
  </dialog>
</template>
