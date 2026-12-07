<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { TAB_LABELS, parseProfileQuery, toProfileQuery } from '@/features/profile/profileContract'
import MemberRelationList from './MemberRelationList.vue'
import ProfilePostList from './ProfilePostList.vue'

/**
 * 프로필 아래 탭 (주소 query: ?tab=followers, ?page=2). 탭 목록은 부모가 정한다(좋아요한 글은 본인 화면만).
 * revision이 바뀌면 현재 목록을 처음부터 다시 받는다.
 */
const props = defineProps({
  api: { type: Object, required: true },
  memberId: { type: Number, required: true },
  tabs: { type: Array, required: true },
  authenticated: { type: Boolean, required: true },
  revision: { type: Number, default: 0 },
  /** 보고 있는 목록의 주인이 로그인한 본인인지 */
  own: { type: Boolean, default: false },
  /** 팔로워·팔로잉 탭에 붙일 사람 수 ({ followers, followings }) */
  counts: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['follow-changed'])

const route = useRoute()
const router = useRouter()
const view = computed(() => parseProfileQuery(route.query, props.tabs))
// 시안 D1~D3의 탭 이름. 좋아요한 글 탭이 있는 목록은 내 프로필이다.
const labels = computed(() => {
  const mine = props.tabs.includes('liked')
  const counted = (tab) => (props.counts[tab] === undefined ? TAB_LABELS[tab] : `${TAB_LABELS[tab]} ${props.counts[tab]}명`)
  return {
    posts: mine ? '내가 쓴 글' : '작성한 글',
    liked: '좋아요 누른 글',
    followers: counted('followers'),
    followings: counted('followings'),
  }
})
const listKey = computed(() => `${view.value.tab}:${props.memberId}:${props.revision}`)

// 목록을 새로 만들 때의 탭·회원을 고정해, 탭이 바뀌는 순간 이전 목록이 다른 API를 부르지 않게 한다.
const fetcher = computed(() => {
  const { api, memberId } = props
  switch (view.value.tab) {
    case 'liked':
      return (params) => api.listLikedPosts(params)
    case 'followers':
      return (params) => api.listFollowers(memberId, params)
    case 'followings':
      return (params) => api.listFollowings(memberId, params)
    default:
      return (params) => api.listMemberPosts(memberId, params)
  }
})
const isPostTab = computed(() => view.value.tab === 'posts' || view.value.tab === 'liked')
const EMPTY = {
  posts: '작성한 글이 없습니다',
  liked: '좋아요한 글이 없습니다',
  followers: '팔로워가 없습니다',
  followings: '팔로잉하는 회원이 없습니다',
}

function goPage(page) {
  router.push({ query: toProfileQuery(view.value.tab, page) })
}
</script>

<template>
  <section class="profile-tabs" :aria-label="labels[view.tab]">
    <nav aria-label="프로필 목록">
      <ul class="chip-list" :class="{ 'chip-list--three': tabs.length === 3 }">
        <li v-for="tab in tabs" :key="tab">
          <RouterLink
            class="chip"
            :class="{ 'is-active': view.tab === tab }"
            :aria-current-value="view.tab === tab ? 'page' : 'false'"
            :to="{ query: toProfileQuery(tab) }"
          >
            {{ labels[tab] }}
          </RouterLink>
        </li>
      </ul>
    </nav>
    <ProfilePostList
      v-if="isPostTab"
      :key="listKey"
      :fetch-page="fetcher"
      :page="view.page"
      :empty-title="EMPTY[view.tab]"
      :show-author="view.tab === 'liked'"
      @navigate="goPage"
    />
    <MemberRelationList
      v-else
      :key="listKey"
      :api="api"
      :fetch-page="fetcher"
      :authenticated="authenticated"
      :empty-title="EMPTY[view.tab]"
      :drop-unfollowed="own && view.tab === 'followings'"
      @changed="emit('follow-changed', $event)"
    />
  </section>
</template>
