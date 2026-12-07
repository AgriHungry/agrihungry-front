<script setup>
import { computed, ref } from 'vue'

/**
 * 첨부 사진 (시안 v2 C2, SCRUM-100). 767px 이하는 한 장씩 "n / 전체"와 이전·다음 버튼으로 넘긴다(스와이프에 기대지 않음).
 * 768px 이상은 지금처럼 모두 펼쳐 보이고 버튼은 숨는다(CSS). 사진이 1장이면 버튼이 없다.
 * 처음·끝에서는 돌아가지 않고 멈춘다. disabled 대신 aria-disabled라 끝에 닿아도 초점을 잃지 않는다.
 * 부모가 글마다 key를 주어 다른 글에서는 첫 사진부터 보인다.
 */
const props = defineProps({
  /** P-2 images[] ({ imageId, url }) */
  images: { type: Array, required: true },
})

const index = ref(0)
const current = computed(() => Math.min(index.value, props.images.length - 1))
const atFirst = computed(() => current.value <= 0)
const atLast = computed(() => current.value >= props.images.length - 1)

function move(step) {
  index.value = Math.min(Math.max(current.value + step, 0), props.images.length - 1)
}
</script>

<template>
  <div class="post-photos">
    <p class="post-photos__count" aria-live="polite">첨부 사진 {{ current + 1 }} / {{ images.length }}</p>
    <ul class="post-gallery" aria-label="첨부 이미지">
      <li v-for="(img, i) in images" :key="img.imageId" :class="{ 'is-off': i !== current }">
        <img v-if="img.url" :src="img.url" :alt="`첨부 이미지 ${i + 1}`" loading="lazy" />
        <span v-else class="muted">이미지를 표시할 수 없습니다</span>
      </li>
    </ul>
    <div v-if="images.length > 1" class="post-photos__nav">
      <button
        type="button"
        class="button button--secondary post-photos__prev"
        :aria-disabled="atFirst ? 'true' : undefined"
        @click="move(-1)"
      >
        <span aria-hidden="true">◀</span> 이전 사진
      </button>
      <button
        type="button"
        class="button button--secondary post-photos__next"
        :aria-disabled="atLast ? 'true' : undefined"
        @click="move(1)"
      >
        다음 사진 <span aria-hidden="true">▶</span>
      </button>
    </div>
  </div>
</template>
