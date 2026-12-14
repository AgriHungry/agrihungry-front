<script setup>
import { ref, useId } from 'vue'
import { useModalDialog } from '@/composables/useModalDialog'
import { formatPrice, isPriceValue } from '@/features/prices/priceFormat'

/**
 * 품목 선택 시트 (시안 v2 B3, SCRUM-99). 767px 이하의 "바꾸기"가 연다. 부모가 v-if로 열고 닫는다.
 * 가격은 이미 받은 최신 가격 응답(I-2)의 값만 보여 주고, 줄이나 값이 없으면 "기록 없음"이다.
 * 모달 <dialog>라 뒤 화면은 조작할 수 없다. Tab은 시트 안을 돌고, Esc·"닫기"·바깥 누름으로 닫는다.
 * 닫힌 뒤 "바꾸기"로 초점을 돌려놓는 일은 부모가 한다.
 * 출하 지켜보기(SCRUM-119)의 작물 추가도 이 시트를 쓴다: 넓은 화면에서도 열려 있어야 하므로 closeOnWide=false,
 * 최신 가격을 받지 못했으면 showPrice=false(가격 줄을 숨겨 "기록 없음"으로 잘못 보이지 않게).
 */
const props = defineProps({
  items: { type: Array, required: true },
  selectedId: { type: Number, default: null },
  /** I-2 items */
  rows: { type: Array, default: () => [] },
  currency: { type: String, default: 'KRW' },
  regionName: { type: String, default: '' },
  priceWord: { type: String, required: true },
  badge: { type: String, default: null },
  itemLabel: { type: Function, required: true },
  /** 768px 이상으로 넓어지면 닫는다(가격 화면은 넓은 화면에서 select를 쓴다) */
  closeOnWide: { type: Boolean, default: true },
  /** 품목마다 최신 가격 줄을 보인다 */
  showPrice: { type: Boolean, default: true },
})
const emit = defineEmits(['select', 'close'])

const titleId = useId()
const dialog = ref(null)
const closeButton = ref(null)
const list = ref(null)

const priceOf = (itemId) => {
  const price = props.rows.find((row) => row.item.itemId === itemId)?.price
  return isPriceValue(price) ? formatPrice(price, props.currency) : null
}
const options = () => [...(list.value?.querySelectorAll('button') ?? [])]

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => options()[props.items.findIndex((item) => item.itemId === props.selectedId)] ?? closeButton.value,
  edges: () => [closeButton.value, options().at(-1) ?? closeButton.value],
  onClose: () => emit('close'),
  closeOnWide: props.closeOnWide, // 가격 화면: 768px 이상은 select를 쓴다
})
</script>

<template>
  <dialog
    ref="dialog"
    class="item-sheet"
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
        <h2 :id="titleId" class="item-sheet__title">품목 선택 ({{ items.length }}종)</h2>
        <button ref="closeButton" type="button" class="item-sheet__close" @click="emit('close')">닫기</button>
      </div>
      <p v-if="regionName" class="item-sheet__note">{{ regionName }}에서 제공하는 품목만 보여요.</p>
      <ul ref="list" class="item-sheet__list">
        <li v-for="item in items" :key="item.itemId">
          <button
            type="button"
            class="item-option"
            :aria-current="item.itemId === selectedId ? 'true' : undefined"
            @click="emit('select', item.itemId)"
          >
            <span class="item-option__text">
              <span class="item-option__name">{{ itemLabel(item) }}</span>
              <span v-if="showPrice" class="item-option__price">
                {{ regionName }} 최신 {{ priceWord }}
                <template v-if="priceOf(item.itemId)">
                  <span v-if="badge" class="status-badge">{{ badge }}</span> {{ priceOf(item.itemId) }}
                </template>
                <template v-else>기록 없음</template>
              </span>
            </span>
            <span class="item-option__pick">{{ item.itemId === selectedId ? '✓ 선택됨' : '선택' }}</span>
          </button>
        </li>
      </ul>
    </div>
  </dialog>
</template>
