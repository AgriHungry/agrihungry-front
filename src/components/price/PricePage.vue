<script setup>
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import SessionNotice from '@/components/common/SessionNotice.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import HomeHead from '@/components/home/HomeHead.vue'
import HomeHeroActions from '@/components/home/HomeHeroActions.vue'
import HomeShortcuts from '@/components/home/HomeShortcuts.vue'
import { useWide } from '@/composables/useWide'
import { isMockEnabled } from '@/config/env'
import { DEFAULT_PERIOD, PRICE_PERIODS } from '@/features/prices/priceFormat'
import { loadPriceSource } from '@/features/prices/priceSource'
import PriceExplorer from './PriceExplorer.vue'

/**
 * B1·B2 화면 틀. 데이터 소스를 고르고 선택값을 주소(query)와 맞춘다.
 * - 개발 mock이 켜져 있으면 mock 소스와 개발용 시나리오 선택을 보여 준다 (운영 번들에서는 제거됨).
 * - 그 외에는 실제 API가 아직 연결되지 않았음(SCRUM-47)을 알리고 요청을 보내지 않는다.
 */
const props = defineProps({
  variant: { type: String, required: true },
  title: { type: String, required: true },
  description: { type: String, default: '' },
})

const MockControls =
  __AGRIHUNGRY_DEV_SERVER__ && isMockEnabled
    ? defineAsyncComponent(() => import('@/views/dev/PriceMockControls.vue'))
    : null

// 홈의 바로가기 자리: 768px 이상은 사진 머리 안의 알약 버튼(SCRUM-161), 그보다 좁으면 가격 카드 아래 (v5.1 시안).
const wide = useWide()
const route = useRoute()
const router = useRouter()
const status = ref('loading') // loading | ready | unavailable
const source = shallowRef(null)
const initial = shallowRef({})
const sourceKey = ref(0)
let loadId = 0

function readInitial(query) {
  const item = Number(query.item)
  return {
    region: typeof query.region === 'string' && query.region ? query.region : null,
    itemId: Number.isInteger(item) && item > 0 ? item : null,
    period: PRICE_PERIODS.some((p) => p.id === query.period) ? query.period : DEFAULT_PERIOD,
  }
}

watch(
  () => (MockControls ? String(route.query.mock ?? 'normal') : null),
  async (scenario) => {
    const mine = ++loadId
    status.value = 'loading'
    const loaded = await loadPriceSource({ scenario: scenario ?? undefined })
    if (mine !== loadId) return
    initial.value = readInitial(route.query)
    source.value = loaded
    sourceKey.value += 1
    status.value = loaded ? 'ready' : 'unavailable'
  },
  { immediate: true },
)

// 같은 화면에 머문 채 다른 지역·품목 주소로 오면(AI 패널의 "가격 차트 보기") 그 선택으로 다시 연다 (SCRUM-109).
// 이 화면이 스스로 맞춘 주소(onSelection)는 마지막 선택과 같으므로 다시 열지 않는다.
let selected = null
const ownRoute = route.name
watch(
  () => [route.query.region, route.query.item],
  ([region, item]) => {
    if (route.name !== ownRoute || status.value !== 'ready' || !selected) return
    const regionChanged = typeof region === 'string' && region !== selected.region
    const itemChanged = typeof item === 'string' && item !== String(selected.itemId ?? '')
    if (!regionChanged && !itemChanged) return
    selected = null
    initial.value = readInitial(route.query)
    sourceKey.value += 1
  },
)

function onSelection({ region, itemId, period }) {
  selected = { region, itemId }
  const query = { ...route.query, region, item: itemId ?? undefined, period }
  if (props.variant === 'home') delete query.period
  const same = Object.keys({ ...query, ...route.query }).every((k) => String(query[k] ?? '') === String(route.query[k] ?? ''))
  // keepScroll: 선택을 주소에 맞추는 것뿐이라 스크롤을 맨 위로 올리지 않는다 (router/scrollBehavior.js).
  if (!same) router.replace({ query, state: { keepScroll: true } })
}
</script>

<template>
  <section class="page price-page" :class="`price-page--${variant}`" aria-labelledby="page-title">
    <!-- 홈 머리(v5.1). 문구는 호출한 화면이 정한다. -->
    <HomeHead
      v-if="variant === 'home'"
      :title="title"
      :description="description"
    >
      <!-- 768px 이상: 사진 위 알약 버튼(SCRUM-161). 그보다 좁으면 가격 카드 아래 바로가기 카드다. -->
      <HomeHeroActions v-if="wide" />
    </HomeHead>
    <div v-else class="price-page__head">
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
    </div>

    <div v-if="status === 'loading'" class="panel home-first">
      <SessionNotice v-if="variant === 'home'" />
      <SkeletonBlock variant="price-list" :count="wide ? 12 : 6" />
    </div>
    <template v-else-if="status === 'unavailable'">
      <SessionNotice v-if="variant === 'home'" />
      <div class="panel state" role="status" data-state="preview">
        <p class="state-title">가격 정보는 아직 연결되지 않았습니다</p>
        <p class="state-message">
          KAMIS 일별 소매가 조회와 관련 글은 준비 중입니다. 지금은 실제 가격을 보여 드리지 않습니다.
        </p>
        <div class="state-actions">
          <RouterLink to="/board" class="button button--secondary">게시판으로 이동</RouterLink>
        </div>
      </div>
      <template v-if="variant === 'home'">
        <slot name="home-between" />
        <HomeShortcuts v-if="!wide" />
      </template>
    </template>
    <PriceExplorer
      v-else
      :key="sourceKey"
      :source="source"
      :variant="variant"
      :initial="initial"
      @selection="onSelection"
    >
      <!-- 홈의 로그인 상태 안내는 가격 카드 위쪽 안에 둔다 -->
      <template v-if="variant === 'home'" #notice>
        <SessionNotice />
      </template>
      <!-- 시안 순서: 가격 카드 → 내 챌린지(호출한 화면) → 바로가기 → 게시판 최근 글 -->
      <template #home-between>
        <slot name="home-between" />
        <HomeShortcuts v-if="!wide" />
      </template>
    </PriceExplorer>

    <!-- 개발 전용 시나리오 선택. 머리와 본문 사이에 끼면 겹침 배치가 달라지므로 맨 끝에 둔다. -->
    <component :is="MockControls" v-if="MockControls && source" :source="source" />
  </section>
</template>
