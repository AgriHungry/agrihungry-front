<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { formatPrice, isPriceValue } from '@/features/prices/priceFormat'

/**
 * 품목 선택 시트 (시안 v2 B3, SCRUM-99). 767px 이하의 "바꾸기"가 연다. 부모가 v-if로 열고 닫는다.
 * 가격은 이미 받은 최신 가격 응답(I-2)의 값만 보여 주고, 줄이나 값이 없으면 "기록 없음"이다.
 * 모달 <dialog>라 뒤 화면은 조작할 수 없다. Tab은 시트 안을 돌고, Esc·"닫기"·바깥 누름으로 닫는다.
 * 닫힌 뒤 "바꾸기"로 초점을 돌려놓는 일은 부모가 한다.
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

/** Tab이 시트 밖(주소창 포함)으로 나가지 않게 처음과 끝을 잇는다. */
function onTab(event) {
  const first = closeButton.value
  const last = options().at(-1) ?? first
  const [edge, next] = event.shiftKey ? [first, last] : [last, first]
  if (event.target !== edge && event.target !== dialog.value) return
  event.preventDefault()
  next.focus()
}

let wide = null
const onWide = (event) => event.matches && emit('close')
let overflowBefore = ''

onMounted(async () => {
  const root = document.documentElement
  overflowBefore = root.style.overflow
  root.style.overflow = 'hidden' // 뒤 화면 스크롤 잠금
  // 768px 이상은 select를 쓰므로 시트를 닫는다 (회전·창 크기 변경).
  wide = globalThis.matchMedia?.('(min-width: 768px)') ?? null
  wide?.addEventListener('change', onWide)
  dialog.value.showModal()
  await nextTick()
  const selected = options()[props.items.findIndex((item) => item.itemId === props.selectedId)]
  ;(selected ?? closeButton.value)?.focus()
})
onBeforeUnmount(() => {
  wide?.removeEventListener('change', onWide)
  document.documentElement.style.overflow = overflowBefore
  // DOM에서 빠지기 전에 닫아야 뒤 화면의 inert가 풀리고 "바꾸기"에 초점을 줄 수 있다.
  dialog.value?.close()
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
      <div class="item-sheet__head">
        <h2 :id="titleId" class="item-sheet__title">품목 선택 ({{ items.length }}종)</h2>
        <button ref="closeButton" type="button" class="item-sheet__close" @click="emit('close')">닫기</button>
      </div>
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
              <span class="item-option__price">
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
