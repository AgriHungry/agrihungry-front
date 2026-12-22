<script setup>
import { computed, watch } from 'vue'
import PostPager from '@/components/board/PostPager.vue'
import PostRows from '@/components/board/PostRows.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { usePageList } from '@/composables/usePageList'
import { PROFILE_POSTS_SIZE } from '@/features/profile/profileContract'
import { hasContent, isWaiting, useHeldView } from '@/features/ui/heldView'

/**
 * 작성글(M-8)·좋아요한 글(M-9) 페이지 번호 목록. 페이지는 주소 query가 기준이라 부모가 넘기고 이동을 요청받는다.
 * 줄 모양은 게시판과 같은 PostRows다(v5.1). 쪽을 넘기는 동안에는 이전 줄을 그대로 둔다(features/ui/heldView.js).
 */
const props = defineProps({
  fetchPage: { type: Function, required: true },
  page: { type: Number, required: true },
  emptyTitle: { type: String, required: true },
})
const emit = defineEmits(['navigate'])

const pager = usePageList((params) => props.fetchPage(params), {
  size: PROFILE_POSTS_SIZE,
  initialPage: props.page,
})
const { status, data, error, nav } = pager
watch(
  () => props.page,
  (next) => pager.goTo(next),
)

const { view, held, refreshing } = useHeldView(
  () => ({ status: status.value, data: data.value, nav: nav.value }),
  { pending: (v) => isWaiting(v.status), drawable: (v) => hasContent(v.status) },
)

const beyond = computed(() => view.value.nav.outOfRange && (view.value.data?.totalElements ?? 0) > 0)
const showPager = computed(() => hasContent(view.value.status) && (view.value.data?.totalPages ?? 0) > 0)
</script>

<template>
  <div class="profile-posts held" :class="{ 'is-refreshing': refreshing }" :aria-busy="held ? 'true' : undefined">
    <p v-if="view.data && showPager" class="visually-hidden" aria-live="polite">
      총 {{ view.data.totalElements }}건<template v-if="!beyond"> · {{ view.nav.page }} / {{ view.nav.lastPage }}페이지</template>
    </p>
    <AsyncContent
      :status="view.status"
      :data="view.data"
      :error="error"
      :empty-title="beyond ? '이 페이지에는 글이 없습니다' : emptyTitle"
      @retry="pager.retry"
    >
      <template #loading>
        <SkeletonBlock variant="post-rows" label="글을 불러오는 중입니다…" :count="3" />
      </template>
      <template #default="{ data: result }">
        <PostRows :posts="result.content" />
      </template>
      <template #empty-actions>
        <button v-if="beyond" type="button" class="button button--secondary" @click="emit('navigate', view.nav.lastPage)">
          마지막 페이지로 이동
        </button>
      </template>
    </AsyncContent>
    <PostPager v-if="showPager && view.data.totalPages > 1" compact :nav="view.nav" @go="emit('navigate', $event)" />
  </div>
</template>
