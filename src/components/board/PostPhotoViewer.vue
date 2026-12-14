<script setup>
import { computed, nextTick, ref } from 'vue'
import PostPhotoLightbox from '@/components/board/PostPhotoLightbox.vue'
import UiIcon from '@/components/common/UiIcon.vue'

/**
 * 첨부 사진 (SCRUM-100 → v5.1 SCRUM-132). 767px 이하는 한 장씩 "n / 전체"와 이전·다음 버튼으로 넘긴다(스와이프에 기대지 않음).
 * 768px 이상은 모두 펼쳐 보이고 버튼은 숨는다(CSS). 사진이 1장이면 이전·다음 버튼이 없다.
 * 처음·끝에서는 돌아가지 않고 멈춘다. disabled 대신 aria-disabled라 끝에 닿아도 초점을 잃지 않는다.
 * 사진을 누르면 크게 본다(PostPhotoLightbox). 부모가 글마다 key를 주어 다른 글에서는 첫 사진부터 보인다.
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

const viewing = ref(false)
let opener = null
function open(i, from) {
  index.value = i
  opener = from
  viewing.value = true
}
async function close() {
  viewing.value = false
  await nextTick()
  opener?.focus?.()
}
</script>

<template>
  <div class="post-photos">
    <ul class="post-gallery" aria-label="첨부 이미지">
      <li v-for="(img, i) in images" :key="img.imageId" :class="{ 'is-off': i !== current }">
        <button v-if="img.url" type="button" class="post-photos__open" aria-haspopup="dialog" @click="open(i, $event.currentTarget)">
          <img :src="img.url" :alt="`첨부 이미지 ${i + 1}`" loading="lazy" />
          <span class="visually-hidden">크게 보기</span>
        </button>
        <span v-else class="post-photos__missing">이미지를 표시할 수 없습니다</span>
      </li>
    </ul>
    <p class="post-photos__count" aria-live="polite"><span class="visually-hidden">첨부 사진 </span>{{ current + 1 }} / {{ images.length }}</p>
    <div v-if="images.length > 1" class="post-photos__nav">
      <button type="button" class="post-photos__prev" :aria-disabled="atFirst ? 'true' : undefined" @click="move(-1)">
        <UiIcon name="back" :size="20" :stroke="2" /><span class="visually-hidden">이전 사진</span>
      </button>
      <button type="button" class="post-photos__next" :aria-disabled="atLast ? 'true' : undefined" @click="move(1)">
        <UiIcon name="chev" :size="20" :stroke="2" /><span class="visually-hidden">다음 사진</span>
      </button>
    </div>
    <PostPhotoLightbox v-if="viewing" :images="images" :start="current" @change="index = $event" @close="close" />
  </div>
</template>
