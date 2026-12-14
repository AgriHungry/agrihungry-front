<script setup>
import { nextTick, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import UiIcon from '@/components/common/UiIcon.vue'
import { useCursorList } from '@/composables/useCursorList'
import { RELATION_SIZE } from '@/features/profile/profileContract'
import FollowButton from './FollowButton.vue'

/**
 * 팔로워(M-11)·팔로잉(M-10) 커서 목록. 게스트와 본인 항목에는 팔로우 버튼이 없다.
 * 내 팔로잉 목록(dropUnfollowed)에서 해제한 회원은 목록에서 지운다.
 */
const props = defineProps({
  api: { type: Object, required: true },
  fetchPage: { type: Function, required: true },
  authenticated: { type: Boolean, required: true },
  emptyTitle: { type: String, required: true },
  dropUnfollowed: { type: Boolean, default: false },
  /** 바뀌면 보이는 목록을 둔 채 첫 페이지를 다시 받는다(머리의 팔로우로 팔로워가 바뀔 때) */
  refreshKey: { type: Number, default: 0 },
})
const emit = defineEmits(['changed'])

const list = useCursorList((params) => props.fetchPage(params), {
  size: RELATION_SIZE,
  getKey: (m) => m.memberId,
})
const { items, status, moreStatus, error, hasMore, loading } = list
watch(
  () => props.refreshKey,
  () => list.refresh(),
)

const listRoot = ref(null)
async function onFollowChanged(result) {
  emit('changed', result)
  if (!props.dropUnfollowed || result.isFollowing) return
  const rows = [...(listRoot.value?.children ?? [])]
  const index = items.value.findIndex((m) => m.memberId === result.memberId)
  const hadFocus = Boolean(rows[index]?.contains(document.activeElement))
  list.remove((m) => m.memberId === result.memberId)
  await nextTick()
  // 지운 행에 있던 포커스는 그 자리의 다음 행(없으면 앞 행, "더 보기" 영역)으로 옮긴다. 빈 목록은 AsyncContent가 맡는다.
  if (!hadFocus || status.value !== 'success') return
  const next = listRoot.value?.children[Math.min(index, items.value.length - 1)]
  ;(next?.querySelector('button, a[href]') ?? moreRegion.value)?.focus()
}

// "더 보기" 영역 안에서 포커스된 컨트롤이 사라지면 새 컨트롤 또는 영역으로 옮긴다.
const moreRegion = ref(null)
watch(
  () => [moreStatus.value, hasMore.value],
  async () => {
    const region = moreRegion.value
    const active = document.activeElement
    const wasInside = Boolean(region && active && active !== region && region.contains(active))
    await nextTick()
    if (!wasInside) return
    const now = document.activeElement
    if (now && now !== document.body && now.isConnected) return
    const target = region.querySelector('button, a[href]') ?? region
    target.focus()
  },
  { flush: 'pre' },
)
</script>

<template>
  <AsyncContent
    :status="status"
    :data="items"
    :error="error"
    :empty-title="emptyTitle"
    @retry="list.retry"
  >
    <template #loading>
      <SkeletonBlock variant="members" label="목록을 불러오는 중입니다…" :count="4" />
    </template>
    <ul ref="listRoot" class="member-list">
      <li v-for="member in items" :key="member.memberId" class="member-row">
        <img v-if="member.profileImageUrl" class="avatar avatar--small" :src="member.profileImageUrl" alt="" />
        <span v-else class="avatar avatar--small avatar--empty" aria-hidden="true"><UiIcon name="user" :size="22" /></span>
        <div class="member-row__text">
          <RouterLink :to="{ name: 'member-profile', params: { memberId: member.memberId } }">
            {{ member.nickname }}<span v-if="member.isMe" class="member-row__me">&nbsp;(나)</span>
          </RouterLink>
          <p v-if="member.bio" class="member-row__bio">{{ member.bio }}</p>
        </div>
        <FollowButton
          v-if="!member.isMe && authenticated"
          :api="api"
          :member-id="member.memberId"
          :nickname="member.nickname"
          :following="member.isFollowing"
          following-label="팔로잉"
          steady
          @changed="onFollowChanged"
        />
      </li>
    </ul>
    <div ref="moreRegion" class="more" tabindex="-1" aria-live="polite">
      <template v-if="moreStatus === 'error'">
        <ApiErrorState :error="error" @retry="list.retry" />
        <!-- 400 INVALID_CURSOR 등 같은 커서로 다시 보낼 수 없는 실패 -->
        <button type="button" class="button button--secondary" @click="list.reload">처음부터 다시 보기</button>
      </template>
      <button v-else-if="hasMore" type="button" class="button button--secondary" :aria-busy="loading" @click="list.loadMore">
        {{ moreStatus === 'loading' ? '불러오는 중…' : '더 보기' }}
      </button>
      <p v-else class="visually-hidden">목록의 끝입니다.</p>
    </div>
  </AsyncContent>
</template>
