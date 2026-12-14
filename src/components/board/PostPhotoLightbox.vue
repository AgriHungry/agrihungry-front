<script setup>
import { computed, ref, useId } from 'vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useModalDialog } from '@/composables/useModalDialog'

/**
 * 사진 크게 보기 (v5.1 photo_viewer, SCRUM-132). 검은 바탕 전체 화면에서 좌우로 넘긴다.
 * 넘기기는 밀기·좌우 화살표 키·이전/다음 버튼으로 한다. 처음·끝에서는 멈춘다(버튼은 초점을 잃지 않게 aria-disabled).
 * 모달 <dialog>(useModalDialog): 첫 초점은 닫기, Esc·닫기로 닫고 연 자리로 초점을 돌리는 일은 부모가 한다.
 */
const props = defineProps({
  /** P-2 images[] ({ imageId, url }) */
  images: { type: Array, required: true },
  start: { type: Number, default: 0 },
})
const emit = defineEmits(['change', 'close'])

const titleId = useId()
const dialog = ref(null)
const closeButton = ref(null)
const lastButton = ref(null)
const index = ref(Math.min(Math.max(props.start, 0), props.images.length - 1))
const many = computed(() => props.images.length > 1)
const current = computed(() => props.images[index.value])

function move(step) {
  const next = Math.min(Math.max(index.value + step, 0), props.images.length - 1)
  if (next === index.value) return
  index.value = next
  emit('change', next)
}

let startX = null
const onDown = (event) => (startX = event.clientX)
function onUp(event) {
  if (startX === null) return
  const moved = event.clientX - startX
  startX = null
  if (Math.abs(moved) >= 40) move(moved < 0 ? 1 : -1)
}

const { onTab } = useModalDialog({
  dialog,
  initialFocus: () => closeButton.value,
  edges: () => [closeButton.value, lastButton.value ?? closeButton.value],
})
</script>

<template>
  <dialog
    ref="dialog"
    class="lightbox"
    aria-modal="true"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @keydown.esc.prevent="emit('close')"
    @keydown.tab="onTab"
    @keydown.left.prevent="move(-1)"
    @keydown.right.prevent="move(1)"
  >
    <div class="lightbox__bar">
      <button ref="closeButton" type="button" class="lightbox__close" @click="emit('close')">
        <UiIcon name="close" :stroke="2" /><span class="visually-hidden">닫기</span>
      </button>
      <p :id="titleId" class="lightbox__count" aria-live="polite">
        <span class="visually-hidden">사진 </span>{{ index + 1 }} / {{ images.length }}
      </p>
    </div>
    <div class="lightbox__stage" @pointerdown="onDown" @pointerup="onUp">
      <img v-if="current.url" :src="current.url" :alt="`첨부 이미지 ${index + 1}`" draggable="false" />
      <p v-else>이미지를 표시할 수 없습니다</p>
    </div>
    <template v-if="many">
      <button type="button" class="lightbox__nav lightbox__nav--prev" :aria-disabled="index === 0 ? 'true' : undefined" @click="move(-1)">
        <UiIcon name="back" :stroke="2" /><span class="visually-hidden">이전 사진</span>
      </button>
      <button
        ref="lastButton"
        type="button"
        class="lightbox__nav lightbox__nav--next"
        :aria-disabled="index === images.length - 1 ? 'true' : undefined"
        @click="move(1)"
      >
        <UiIcon name="chev" :stroke="2" /><span class="visually-hidden">다음 사진</span>
      </button>
      <p class="lightbox__dots" aria-hidden="true">
        <span v-for="(img, i) in images" :key="img.imageId" :class="{ 'is-on': i === index }"></span>
      </p>
    </template>
  </dialog>
</template>
