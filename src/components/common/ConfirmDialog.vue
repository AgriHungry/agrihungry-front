<script setup>
import { ref, useId } from 'vue'
import { useModalDialog } from '@/composables/useModalDialog'

/**
 * 가운데 확인 창 (시안 v2 C5, SCRUM-100). 게시글·댓글 삭제와 작성 화면 이탈이 함께 쓴다. 부모가 v-if로 열고 닫는다.
 * 기본 초점은 취소 버튼(기본 문구 "취소"). Esc·바깥 누름은 취소다. 요청 중(busy)에는 취소·확인을 받지 않는다.
 * disabled 대신 aria-disabled라 요청 중에도 초점을 잃지 않는다.
 */
const props = defineProps({
  title: { type: String, required: true },
  message: { type: String, required: true },
  cancelLabel: { type: String, default: '취소' },
  confirmLabel: { type: String, default: '삭제하기' },
  busyLabel: { type: String, default: '삭제 중…' },
  busy: { type: Boolean, default: false },
  /** 확인 버튼 모양. 기본은 삭제처럼 되돌리기 어려운 동작(붉은 버튼), false면 주색 */
  danger: { type: Boolean, default: true },
})
const emit = defineEmits(['cancel', 'confirm'])

const titleId = useId()
const messageId = useId()
const dialog = ref(null)
const cancelButton = ref(null)
const confirmButton = ref(null)

function cancel() {
  if (!props.busy) emit('cancel')
}
function confirm() {
  if (!props.busy) emit('confirm')
}

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => cancelButton.value,
  edges: () => [cancelButton.value, confirmButton.value],
})
</script>

<template>
  <dialog
    ref="dialog"
    class="confirm-dialog"
    role="alertdialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-describedby="messageId"
    @cancel.prevent="cancel"
    @keydown.esc.prevent="cancel"
    @keydown.tab="onTab"
    @click.self="cancel"
  >
    <div class="confirm-dialog__body">
      <h2 :id="titleId" class="post-confirm__title">{{ title }}</h2>
      <p :id="messageId" class="post-confirm__message">{{ message }}</p>
      <div class="post-confirm__buttons">
        <button
          ref="cancelButton"
          type="button"
          class="button button--secondary"
          :aria-disabled="busy ? 'true' : undefined"
          @click="cancel"
        >
          {{ cancelLabel }}
        </button>
        <button
          ref="confirmButton"
          type="button"
          :data-tone="danger ? undefined : 'primary'"
          class="button button--danger-solid"
          :aria-disabled="busy ? 'true' : undefined"
          @click="confirm"
        >
          {{ busy ? busyLabel : confirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
