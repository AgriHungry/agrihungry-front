<script setup>
import { ref, useId } from 'vue'
import { RouterLink } from 'vue-router'
import { useModalDialog } from '@/composables/useModalDialog'

/**
 * 내 글 관리 시트 (시안 v2 C3, SCRUM-100). 767px 이하의 "내 글 관리"가 연다. 부모가 v-if로 열고 닫는다.
 * 접근성 규칙은 품목 선택 시트와 같다(useModalDialog): 모달 <dialog>, Tab은 안에서 돌고, Esc·"닫기"·바깥 누름으로 닫는다.
 * 수정은 editTo가 있을 때(isMine), 삭제는 canDelete일 때만 보인다. 최종 권한은 서버가 판단한다.
 */
defineProps({
  editTo: { type: Object, default: null },
  canDelete: { type: Boolean, default: false },
})
const emit = defineEmits(['delete', 'close'])

const titleId = useId()
const dialog = ref(null)
const list = ref(null)
const closeButton = ref(null)

const first = () => list.value?.querySelector('.post-sheet__option') ?? closeButton.value

const { onTab } = useModalDialog({
  dialog,
  initialFocus: first,
  edges: () => [first(), closeButton.value],
  onClose: () => emit('close'),
  closeOnWide: true, // 768px 이상은 화면 안의 수정·삭제 버튼을 쓴다
})
</script>

<template>
  <dialog
    ref="dialog"
    class="item-sheet post-sheet"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @keydown.esc.prevent="emit('close')"
    @keydown.tab="onTab"
    @click.self="emit('close')"
  >
    <div class="item-sheet__body">
      <h2 :id="titleId" class="item-sheet__title">내 게시글 관리</h2>
      <div ref="list" class="post-sheet__list">
        <RouterLink v-if="editTo" class="post-sheet__option" :to="editTo">게시글 수정하기</RouterLink>
        <button v-if="canDelete" type="button" class="post-sheet__option post-sheet__option--danger" @click="emit('delete')">
          게시글 삭제하기
        </button>
        <button ref="closeButton" type="button" class="post-sheet__close" @click="emit('close')">닫기</button>
      </div>
    </div>
  </dialog>
</template>
