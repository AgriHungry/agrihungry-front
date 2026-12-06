<script setup>
/* global __AGRIHUNGRY_DEV_SERVER__ */
import { defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import LoadingState from '@/components/common/LoadingState.vue'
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
  eyebrow: { type: String, default: '' },
  title: { type: String, required: true },
  description: { type: String, default: '' },
})

const MockControls =
  __AGRIHUNGRY_DEV_SERVER__ && isMockEnabled
    ? defineAsyncComponent(() => import('@/views/dev/PriceMockControls.vue'))
    : null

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

function onSelection({ region, itemId, period }) {
  const query = { ...route.query, region, item: itemId ?? undefined, period }
  if (props.variant === 'home') delete query.period
  const same = Object.keys({ ...query, ...route.query }).every((k) => String(query[k] ?? '') === String(route.query[k] ?? ''))
  if (!same) router.replace({ query })
}
</script>

<template>
  <section class="page price-page" aria-labelledby="page-title">
    <!-- 홈 소개 띠(시안 B1). 움직임 없는 정적 모양이며 문구는 호출한 화면이 정한다. -->
    <header v-if="variant === 'home'" class="home-hero">
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
      <div class="home-hero__actions">
        <RouterLink to="/prices" class="home-hero__link home-hero__link--primary">소매가격 보기 →</RouterLink>
        <RouterLink to="/board" class="home-hero__link home-hero__link--secondary">게시판 가기 →</RouterLink>
      </div>
    </header>
    <template v-else>
      <p v-if="eyebrow" class="page-eyebrow">{{ eyebrow }}</p>
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
    </template>

    <component :is="MockControls" v-if="MockControls && source" :source="source" />

    <div v-if="status === 'loading'" class="panel"><LoadingState /></div>
    <div v-else-if="status === 'unavailable'" class="panel state" role="status" data-state="preview">
      <p class="state-title">가격 정보는 아직 연결되지 않았습니다</p>
      <p class="state-message">
        KAMIS 일별 소매가 조회와 관련 글은 준비 중입니다. 지금은 실제 가격을 보여 드리지 않습니다.
      </p>
      <div class="state-actions">
        <RouterLink to="/board" class="button button--secondary">게시판으로 이동</RouterLink>
      </div>
    </div>
    <PriceExplorer
      v-else
      :key="sourceKey"
      :source="source"
      :variant="variant"
      :initial="initial"
      @selection="onSelection"
    />
  </section>
</template>
