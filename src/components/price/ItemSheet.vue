<script setup>
import { ref, useId } from 'vue'
import { useModalDialog } from '@/composables/useModalDialog'
import { formatPrice, isPriceValue } from '@/features/prices/priceFormat'

/**
 * 품목 선택 (v5.1, SCRUM-131). 767px 이하는 아래에서 올라오는 시트, 768px 이상은 가운데 3열 대화상자다(모양은 base.css).
 * 부모가 v-if로 열고 닫는다. 가격은 이미 받은 최신 가격 응답(I-2)의 값만 쓴다.
 * 모달 <dialog>라 뒤 화면은 조작할 수 없다. Tab은 안을 돌고, Esc·"닫기"·바깥 누름으로 닫는다.
 * 닫힌 뒤 연 버튼으로 초점을 돌려놓는 일은 부모가 한다.
 * 출하 지켜보기(SCRUM-119)의 작물 추가도 이것을 쓴다: showPrice면 품목마다 최신 가격 줄이 있고, 가격을 받지 못했으면 숨긴다.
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
  /** 768px 이상으로 넓어지면 닫는다 */
  closeOnWide: { type: Boolean, default: false },
  /** 품목마다 최신 가격 줄을 보인다 */
  showPrice: { type: Boolean, default: true },
  /** 가격이 없는 품목은 흐리게 "이 지역 자료 없음"으로 보인다(고를 수는 있다) */
  dimMissing: { type: Boolean, default: false },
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
const missing = (itemId) => props.dimMissing && priceOf(itemId) === null
function parts(item) {
  const [name, ...rest] = props.itemLabel(item).split(' · ')
  return { name, meta: rest.join(' · ') }
}
const options = () => [...(list.value?.querySelectorAll('button') ?? [])]

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => options()[props.items.findIndex((item) => item.itemId === props.selectedId)] ?? closeButton.value,
  edges: () => [closeButton.value, options().at(-1) ?? closeButton.value],
  onClose: () => emit('close'),
  closeOnWide: props.closeOnWide,
})
</script>

<template>
  <dialog
    ref="dialog"
    class="item-sheet item-picker"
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
        <h2 :id="titleId" class="item-sheet__title">품목 선택<span class="visually-hidden"> ({{ items.length }}종)</span></h2>
        <button ref="closeButton" type="button" class="item-sheet__close" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
          <span class="visually-hidden">닫기</span>
        </button>
      </div>
      <p v-if="regionName" class="item-sheet__note">{{ regionName }}에서 볼 수 있는 품목이에요</p>
      <ul ref="list" class="item-sheet__list">
        <li v-for="item in items" :key="item.itemId">
          <button
            type="button"
            class="item-option"
            :class="{ 'is-missing': missing(item.itemId) }"
            :aria-current="item.itemId === selectedId ? 'true' : undefined"
            @click="emit('select', item.itemId)"
          >
            <span class="item-option__text">
              <span class="item-option__name">{{ parts(item).name }}</span><span class="visually-hidden"> · </span>
              <span class="item-option__meta" :class="{ 'visually-hidden': missing(item.itemId) }">{{ parts(item).meta }}</span>
              <span v-if="missing(item.itemId)" class="item-option__meta">이 지역 자료 없음</span>
              <span v-if="showPrice" class="item-option__price">
                {{ regionName }} 최신 {{ priceWord }}
                <template v-if="priceOf(item.itemId)">
                  <span v-if="badge" class="status-badge">{{ badge }}</span> {{ priceOf(item.itemId) }}
                </template>
                <template v-else>기록 없음</template>
              </span>
            </span>
            <span v-if="item.itemId === selectedId" class="item-option__pick">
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
