<script setup>
import { computed } from 'vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { pageNumberItems } from '@/api/pagination'
import { useWide } from '@/composables/useWide'

/**
 * 글 목록의 쪽 이동. 모바일은 ‹ 1 / 5 › (v5.1), PC(768px 이상)는 번호 버튼 ‹ 1 2 3 4 5 › (SCRUM-157, 현재 쪽은 초록 배경·흰 글씨).
 * 모바일은 처음·마지막을 3쪽 이상일 때만 바깥에 둔다(그 아래에서는 이전·다음과 같다). PC는 번호에 처음·끝이 늘 들어 있다.
 * 누를 수 없는 버튼은 disabled다. 번호 버튼의 이름은 "3쪽", 현재 쪽은 aria-current="page".
 */
const props = defineProps({
  nav: { type: Object, required: true },
  /** true면 PC에서도 ‹ 1 / 5 › (프로필의 글 목록 시안) */
  compact: { type: Boolean, default: false },
})
const emit = defineEmits(['go'])
const wide = useWide()
const numbered = computed(() => wide.value && !props.compact)
const items = computed(() => pageNumberItems(props.nav.page, props.nav.lastPage))
</script>

<template>
  <!-- 마지막 쪽보다 큰 번호("99 / 5")는 그리지 않는다. 빈 상태의 "마지막 페이지로 이동"이 대신한다 (SCRUM-174). -->
  <nav v-if="!nav.outOfRange" class="post-pager" :class="{ 'post-pager--numbers': numbered }" aria-label="페이지 이동">
    <template v-if="numbered">
      <button type="button" class="post-pager__button post-pager__prev" :disabled="!nav.canPrev" @click="emit('go', nav.prevPage)">
        <UiIcon name="back" :size="20" :stroke="2" /><span class="visually-hidden">이전</span>
      </button>
      <template v-for="(item, i) in items" :key="item === 'gap' ? `gap-${i}` : item">
        <span v-if="item === 'gap'" class="post-pager__gap" aria-hidden="true">…</span>
        <button
          v-else
          type="button"
          class="post-pager__number"
          :class="{ 'is-current': item === nav.page }"
          :aria-current="item === nav.page ? 'page' : undefined"
          :aria-label="`${item}쪽`"
          @click="item === nav.page ? undefined : emit('go', item)"
        >
          {{ item }}
        </button>
      </template>
      <button type="button" class="post-pager__button post-pager__next" :disabled="!nav.canNext" @click="emit('go', nav.nextPage)">
        <UiIcon name="chev" :size="20" :stroke="2" /><span class="visually-hidden">다음</span>
      </button>
    </template>
    <template v-else>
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
    </template>
  </nav>
</template>
