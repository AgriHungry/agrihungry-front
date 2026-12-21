<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { TAB_LABELS, parseProfileQuery, toProfileQuery } from '@/features/profile/profileContract'
import MemberRelationList from './MemberRelationList.vue'
import ProfilePostList from './ProfilePostList.vue'
import { vSegSlider } from '@/features/ui/segmentSlider'

/**
 * 프로필의 목록 카드 (주소 query: ?tab=followers, ?page=2). 탭 목록은 부모가 정한다(좋아요한 글은 본인 화면만).
 * v5.1: 내 프로필은 글 탭 둘("내가 쓴 글·좋아요 누른 글")과 팔로워·팔로잉 탭 둘이 다른 화면이고,
 * 회원 프로필은 "작성한 글·팔로워·팔로잉" 셋이다.
 * revision이 바뀌면 현재 목록을 처음부터 다시 받고, refreshKey가 바뀌면 보이는 팔로우 목록을 둔 채 다시 받는다.
 */
const props = defineProps({
  api: { type: Object, required: true },
  memberId: { type: Number, required: true },
  tabs: { type: Array, required: true },
  authenticated: { type: Boolean, required: true },
  revision: { type: Number, default: 0 },
  refreshKey: { type: Number, default: 0 },
  /** 보고 있는 목록의 주인이 로그인한 본인인지 */
  own: { type: Boolean, default: false },
  /** 팔로워·팔로잉 탭에 붙일 사람 수 ({ followers, followings }) */
  counts: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['follow-changed'])

const route = useRoute()
const router = useRouter()
const view = computed(() => parseProfileQuery(route.query, props.tabs))
const mine = computed(() => props.tabs.includes('liked'))
const relations = computed(() => view.value.tab === 'followers' || view.value.tab === 'followings')
const shown = computed(() => (!mine.value ? props.tabs : relations.value ? ['followers', 'followings'] : ['posts', 'liked']))
const labels = computed(() => ({
  posts: mine.value ? '내가 쓴 글' : '작성한 글',
  liked: '좋아요 누른 글',
  followers: TAB_LABELS.followers,
  followings: TAB_LABELS.followings,
}))
// 팔로워 ↔ 팔로잉은 같은 화면 안의 전환이라 내 프로필에서는 이력을 쌓지 않는다(뒤로가 프로필로 간다).
const replaces = computed(() => mine.value && relations.value)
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
  <section
    class="profile-tabs"
    :class="[`profile-tabs--${view.tab}`, { 'profile-tabs--member': !mine }]"
    :aria-label="labels[view.tab]"
  >
    <nav aria-label="프로필 목록">
      <ul v-seg-slider class="seg" :class="{ 'seg--three': shown.length === 3 }">
        <li v-for="tab in shown" :key="tab">
          <RouterLink
            class="seg__item"
            :class="{ 'is-active': view.tab === tab }"
            :aria-current-value="view.tab === tab ? 'page' : 'false'"
            :replace="replaces"
            :to="{ query: toProfileQuery(tab), state: { keepScroll: true } }"
          >
            {{ labels[tab] }}
            <span v-if="counts[tab] !== undefined" class="profile-tabs__count">{{ counts[tab] }}</span>
          </RouterLink>
        </li>
      </ul>
    </nav>
    <ProfilePostList
      v-if="isPostTab"
      :key="`posts-${listKey}`"
      :fetch-page="fetcher"
      :page="view.page"
      :empty-title="EMPTY[view.tab]"
      @navigate="goPage"
    />
    <MemberRelationList
      v-else
      :key="`members-${listKey}`"
      :api="api"
      :fetch-page="fetcher"
      :authenticated="authenticated"
      :empty-title="EMPTY[view.tab]"
      :drop-unfollowed="own && view.tab === 'followings'"
      :refresh-key="refreshKey"
      @changed="emit('follow-changed', $event)"
    />
  </section>
</template>
