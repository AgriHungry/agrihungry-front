<script setup>
import { ref, useId } from 'vue'
import { useModalDialog } from '@/composables/useModalDialog'

/**
 * 지역 선택 (v5.1 수정 시안, SCRUM-156 "B안"). 767px 이하는 아래에서 올라오는 시트, 768px 이상은 가운데 대화상자다(모양은 품목 선택과 같은 item-picker, base.css).
 * 부모(RegionPicker)가 v-if로 열고 닫는다. 지역 목록과 순서는 I-0 응답 그대로이고 코드·이름을 이 파일에 적지 않는다.
 * 모달 <dialog>라 뒤 화면은 조작할 수 없다. Tab은 안을 돌고, Esc·"닫기"·바깥 누름으로 닫는다. 닫힌 뒤 초점은 부모가 연 버튼으로 돌려놓는다.
 */
const props = defineProps({
  regions: { type: Array, required: true },
  selected: { type: String, default: null },
})
const emit = defineEmits(['select', 'close'])

const titleId = useId()
const dialog = ref(null)
const closeButton = ref(null)
const list = ref(null)
const options = () => [...(list.value?.querySelectorAll('button') ?? [])]

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => options()[props.regions.findIndex((r) => r.regionCode === props.selected)] ?? closeButton.value,
  edges: () => [closeButton.value, options().at(-1) ?? closeButton.value],
  onClose: () => emit('close'),
  closeOnWide: false,
})
</script>

<template>
  <dialog
    ref="dialog"
    class="item-sheet item-picker region-sheet"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @keydown.esc.prevent="emit('close')"
    @keydown.tab="onTab"
    @click.self="emit('close')"
  >
    <div class="item-sheet__body">
      <div class="item-sheet__head item-sheet__head--sticky">
        <h2 :id="titleId" class="item-sheet__title">지역 선택</h2>
        <button ref="closeButton" type="button" class="item-sheet__close" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
          <span class="visually-hidden">닫기</span>
        </button>
      </div>
      <p class="item-sheet__note">가격을 볼 지역을 골라 주세요</p>
      <ul ref="list" class="item-sheet__list">
        <li v-for="r in regions" :key="r.regionCode">
          <button
            type="button"
            class="item-option region-option"
            :aria-current="r.regionCode === selected ? 'true' : undefined"
            @click="emit('select', r.regionCode)"
          >
            <span class="item-option__text"><span class="item-option__name">{{ r.name }}</span></span>
            <span v-if="r.regionCode === selected" class="item-option__pick">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                <path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="visually-hidden">선택됨</span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  </dialog>
</template>
