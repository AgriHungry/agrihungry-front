<script setup>
import { ref, useId } from 'vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useModalDialog } from '@/composables/useModalDialog'
import '@/styles/sheet.css'

/**
 * 입력·관리 시트 (v5.1 sheet, SCRUM-133). 출하 지켜보기와 챌린지가 함께 쓴다. 부모가 v-if로 열고 닫는다.
 * 767px 이하는 아래에서 올라오는 시트, 768px 이상은 같은 <dialog>가 가운데 대화상자가 된다(모양만 바뀐다, sheet.css).
 * 접근성: 모달 <dialog>, Tab은 안에서 돌고, Esc·X("닫기")·바깥 누름으로 닫는다. busy(저장 중)에는 닫지 않는다.
 * 첫 초점은 [data-autofocus] 요소, 없으면 첫 입력·버튼, 그것도 없으면 닫기 버튼이다. 닫힌 뒤 초점은 부모가 돌려놓는다.
 */
const props = defineProps({
  title: { type: String, required: true },
  /** 제목 아래 한 줄(어느 날·어느 그룹인지) */
  subtitle: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  /** 관리(고르기) 시트: PC에서 좁은 대화상자 */
  narrow: { type: Boolean, default: false },
  /** 열자마자 글 입력 칸에 초점이 가는 시트: 올라오지 않고 흐려짐만 쓴다(화면 키보드와 겹침, styles/motion-dialog.css) */
  fade: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

const titleId = useId()
const dialog = ref(null)
const body = ref(null)
const closeButton = ref(null)

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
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
    class="form-sheet"
    :class="{ 'form-sheet--narrow': narrow, 'form-sheet--fade': fade }"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    :aria-busy="busy ? 'true' : undefined"
    @cancel.prevent="close"
    @keydown.esc.prevent="close"
    @keydown.tab="onTab"
    @click.self="close"
  >
    <div class="form-sheet__body">
      <div class="form-sheet__head">
        <h2 :id="titleId" class="form-sheet__title">{{ title }}</h2>
        <button ref="closeButton" type="button" class="form-sheet__close" :aria-disabled="busy ? 'true' : undefined" @click="close">
          <UiIcon name="close" :stroke="2" /><span class="visually-hidden">닫기</span>
        </button>
      </div>
      <p v-if="subtitle" class="form-sheet__sub">{{ subtitle }}</p>
      <div ref="body" class="form-sheet__content">
        <slot />
      </div>
    </div>
  </dialog>
</template>
