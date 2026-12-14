<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { isAbortError } from '@/api/ApiError'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import { useAuthStore } from '@/stores/auth'
import { waitForAuthSettled } from '@/features/posts/authReady'
import { HOME_FETCH_SIZE, formatPeriodShort, homeCards } from '@/features/challenges/challengeContract'
import { loadChallengeSource } from '@/features/challenges/challengeSource'
import ChallengeProgress from './ChallengeProgress.vue'
import '@/styles/challenge.css'

/**
 * 홈의 "진행 중인 내 챌린지" 카드 (SCRUM-114). 로그인했고 챌린지 스위치가 켜졌을 때만 홈이 이 컴포넌트를 그린다.
 * 내 챌린지(CH-7) 중 진행 중이고 참여 중이며 삭제되지 않은 것을 최대 2개 보인다. 없으면 아무것도 그리지 않는다(빈 안내도 없다).
 * 읽기에 실패하면 조용히 숨긴다: 홈의 다른 내용을 가리거나 밀어내지 않는다.
 */
const auth = useAuthStore()
const items = shallowRef([])
// 처음 읽는 동안만 스켈레톤을 둔다.
const loading = ref(false)
const cards = computed(() => (auth.isAuthenticated ? homeCards(items.value) : []))
let controller = null
let mounted = true

async function load() {
  controller?.abort()
  items.value = []
  loading.value = false
  if (!auth.isAuthenticated) return
  loading.value = true
  controller = new AbortController()
  const mine = controller
  try {
    const source = await loadChallengeSource()
    const page = await source.api.listMine({ page: 1, size: HOME_FETCH_SIZE, signal: mine.signal })
    if (mounted && !mine.signal.aborted) items.value = page.content
  } catch (error) {
    if (!isAbortError(error)) items.value = [] // 조용히 숨긴다
  }
  if (mounted && mine === controller) loading.value = false
}

onMounted(async () => {
  await waitForAuthSettled(auth)
  if (mounted) load()
})
watch(
  () => auth.isAuthenticated,
  () => {
    if (mounted && auth.status !== 'initializing') load()
  },
)
onBeforeUnmount(() => {
  mounted = false
  controller?.abort()
})
</script>

<template>
  <!-- 참여 중인 챌린지가 없을 수도 있어 150ms 전에는 자리를 잡지 않는다(reserve=false). -->
  <SkeletonBlock v-if="loading && auth.isAuthenticated" variant="challenge" :count="1" :reserve="false" label="내 챌린지를 불러오는 중입니다…" />
  <section v-else-if="cards.length > 0" class="ch-home" aria-labelledby="ch-home-title" data-testid="home-challenges">
    <div class="ch-home__head">
      <h2 id="ch-home-title" class="section-title">진행 중인 내 챌린지</h2>
      <RouterLink class="ch-home__all" :to="{ name: 'challenges', query: { tab: 'mine' } }"><span class="visually-hidden">내 챌린지 </span>전체 보기</RouterLink>
    </div>
    <ul class="ch-home__list">
      <li v-for="card in cards" :key="card.challenge.challengeId" class="ch-home__item" :data-challenge-id="card.challenge.challengeId">
        <h3 class="ch-home__title">
          <RouterLink :to="{ name: 'challenge-detail', params: { challengeId: card.challenge.challengeId } }">{{ card.challenge.title }}</RouterLink>
        </h3>
        <p class="ch-card__meta">{{ formatPeriodShort(card.challenge.startDate, card.challenge.endDate) }} · 목표 {{ card.challenge.goalCount }}회</p>
        <ChallengeProgress variant="summary" :goal="card.challenge.goalCount" :count="card.challenge.my.checkinCount" />
        <RouterLink v-if="card.needsCheckin" class="button ch-home__go" :to="{ name: 'challenge-detail', params: { challengeId: card.challenge.challengeId } }">
          인증하러 가기<span class="visually-hidden"> · {{ card.challenge.title }}</span>
        </RouterLink>
        <p v-else class="ch-home__done">오늘 인증했어요</p>
      </li>
    </ul>
  </section>
</template>
