<script setup>
import UiIcon from '@/components/common/UiIcon.vue'

/**
 * 글 목록의 쪽 이동 (v5.1: ‹ 1 / 5 ›). 처음·마지막은 3쪽 이상일 때만 바깥에 둔다(그 아래에서는 이전·다음과 같다).
 * 누를 수 없는 버튼은 disabled다.
 */
defineProps({
  nav: { type: Object, required: true },
})
const emit = defineEmits(['go'])
</script>

<template>
  <nav class="post-pager" aria-label="페이지 이동">
    <button v-if="nav.lastPage > 2" type="button" class="post-pager__button post-pager__edge" :disabled="!nav.canFirst" @click="emit('go', 1)">
      <UiIcon name="first" :size="18" :stroke="2" /><span class="visually-hidden">처음</span>
    </button>
    <button type="button" class="post-pager__button post-pager__prev" :disabled="!nav.canPrev" @click="emit('go', nav.prevPage)">
      <UiIcon name="back" :size="18" :stroke="2" /><span class="visually-hidden">이전</span>
    </button>
    <span class="post-pager__page" aria-current="page">{{ nav.page }} / {{ nav.lastPage }}</span>
    <button type="button" class="post-pager__button post-pager__next" :disabled="!nav.canNext" @click="emit('go', nav.nextPage)">
      <UiIcon name="chev" :size="18" :stroke="2" /><span class="visually-hidden">다음</span>
    </button>
    <button
      v-if="nav.lastPage > 2"
      type="button"
      class="post-pager__button post-pager__edge"
      :disabled="!nav.canLast"
      @click="emit('go', nav.lastPage)"
    >
      <UiIcon name="last" :size="18" :stroke="2" /><span class="visually-hidden">마지막</span>
    </button>
  </nav>
</template>
