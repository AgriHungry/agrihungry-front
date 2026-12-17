<script setup>
import { computed, defineAsyncComponent, nextTick, ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import SkeletonBlock from '@/components/common/SkeletonBlock.vue'
import ErrorState from '@/components/common/ErrorState.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { isApiError } from '@/api/ApiError'
import { env } from '@/config/env'
import { openAi } from '@/features/ai/aiLauncher'
import {
  DEFAULT_PRICE_WORDING,
  PRICE_PERIODS,
  describeChange,
  daysBetween,
  describeComparison,
  findPeriod,
  formatDate,
  formatPrice,
  formatShortDate,
  isPriceValue,
  itemMeta,
  statusLabel,
  summarizePoints,
  toChartPoints,
} from '@/features/prices/priceFormat'
import { useWide } from '@/composables/useWide'
import { hasContent, isWaiting, useHeldView } from '@/features/ui/heldView'
import { isFocusLost } from '@/utils/focus'
import { describePrediction } from '@/features/prices/predictionView'
import { usePriceExplorer } from '@/features/prices/usePriceExplorer'
import { usePriceCatalogStore } from '@/stores/priceCatalog'
import ItemSheet from './ItemSheet.vue'
import PostPreviewCards from './PostPreviewCards.vue'
import PredictionStatus from './PredictionStatus.vue'
import PriceLatestSummary from './PriceLatestSummary.vue'
import PriceChart from './PriceChart.vue'
import PriceTable from './PriceTable.vue'
import RegionPicker from './RegionPicker.vue'

/**
 * B1 홈·B2 가격 공통 가격 영역 (시안 v2 모바일 배치, SCRUM-99).
 * variant 'home': 지역 칩 + 품목별 최신 가격 줄(누르면 가격 화면) + 최근 글(P-1 size=4, 모바일은 2건만 표시). 차트·표는 두지 않는다.
 * variant 'prices' (v5.1 SCRUM-131): 품목·지역 선택과 최신 가격 요약 → 가격 흐름 → 가격 예측 → 일별 표 → 선택 품목 관련 글.
 * 768px 이상은 선택 카드 아래 두 열(왼쪽 흐름·표, 오른쪽 요약·예측)이다. 품목은 품목 선택(ItemSheet)으로 고른다.
 */
const props = defineProps({
  source: { type: Object, required: true },
  variant: { type: String, default: 'prices' },
  initial: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['selection'])

const ids = { period: useId(), homeList: useId() }
/** 홈에서 처음에 보이는 품목 줄 수. 나머지는 "품목 더 보기"로 그 자리에서 편다 (SCRUM-123). */
const HOME_VISIBLE_COUNT = 6
// 값 이름·출처 표기. 합성 시연 소스(SCRUM-77)만 바꾼다. source가 바뀌면 key로 다시 만들어진다.
const wording = props.source.wording ?? DEFAULT_PRICE_WORDING
// 개발 mock의 표본 글만 상세 화면이 없다. 나머지 소스의 글은 BE에서 온다.
const linkPostDetail = props.source.kind !== 'mock'
// 지역 목록(I-0)·품목 목록(I-1)은 가격 기준 데이터 저장소가 받아 둔 값을 나눠 쓴다(홈↔가격 화면 이동에서 같은 요청을 반복하지 않음). 나머지 요청은 소스 그대로.
const ex = usePriceExplorer(usePriceCatalogStore().apiFor(props.source), {
  initialRegion: props.initial.region ?? null,
  initialItemId: props.initial.itemId ?? null,
  initialPeriod: props.initial.period,
  postsMode: props.variant === 'home' ? 'recent' : 'item',
})

watch(
  () => [ex.regionCode.value, ex.selectionItemId.value, ex.period.value],
  ([region, itemId, period]) => region && emit('selection', { region, itemId, period }),
)

/*
 * 화면에 그리는 값은 아래 세 스냅샷이다 (SCRUM-128, features/ui/heldView.js). 다시 불러오는 동안에는 이전 내용을 그대로 두고,
 * 지역·품목 이름과 기준일처럼 내용과 함께 오는 글자도 내용과 같이 바뀐다. 선택 컨트롤(지역 칸·품목·기간)은 누른 즉시 ex의 값을 쓴다.
 */
const regionsReady = computed(() => ex.regions.status === 'success')
const regionsFailed = computed(() => !isWaiting(ex.regions.status) && !regionsReady.value)
const overviewStatus = () => (isWaiting(ex.overview.status) ? 'loading' : ex.overview.status)

/** 최신 가격 구역 (I-1·I-2) */
const overview = useHeldView(
  () => ({
    status: overviewStatus(),
    data: ex.overview.data,
    error: ex.overview.error,
    regionName: ex.selectedRegion.value?.name ?? '',
    itemId: ex.itemId.value,
    item: ex.selectedItem.value,
    notice: ex.itemNotice.value,
  }),
  { pending: (v) => v.status === 'loading', drawable: (v) => hasContent(v.status) },
)
/** 기간 가격·예측 구역 (I-3·I-4). 다시 불러올 때는 둘 다 온 뒤에 한 번에 바꾼다(예측 상자가 빠졌다 들어오지 않게). */
const chart = useHeldView(
  () => {
    const top = overviewStatus()
    const series = isWaiting(ex.series.status) ? 'loading' : ex.series.status
    return {
      status: top === 'success' ? series : top,
      visible: top === 'success' || top === 'loading',
      data: ex.series.data,
      error: ex.series.error,
      prediction: { status: ex.prediction.status, data: ex.prediction.data, error: ex.prediction.error },
      regionCode: ex.regionCode.value,
      regionName: ex.selectedRegion.value?.name ?? '',
      itemId: ex.itemId.value,
      item: ex.selectedItem.value,
      periodId: ex.period.value,
    }
  },
  {
    pending: (v) => v.visible && (v.status === 'loading' || (v.status !== 'error' && v.prediction.status === 'loading')),
    drawable: (v) => v.visible && hasContent(v.status),
  },
)
/** 관련 글·최근 글 (P-1) */
const posts = useHeldView(
  () => ({
    status: isWaiting(ex.posts.status) ? 'loading' : ex.posts.status,
    data: ex.posts.data,
    error: ex.posts.error,
    itemId: ex.itemId.value,
    itemName: ex.selectedItem.value?.name ?? '',
  }),
  { pending: (v) => v.status === 'loading', drawable: (v) => hasContent(v.status) },
)

const latest = computed(() => overview.view.value.data?.latest ?? null)
const latestRows = computed(() =>
  Array.isArray(latest.value?.items) ? latest.value.items.filter((r) => r && Number.isInteger(r.item?.itemId)) : [],
)
// 수정 시안(SCRUM-156)의 제목은 "오늘의 가격"이다. 값 이름을 바꾼 소스(합성 시연)는 그 이름을 그대로 쓴다.
const todayTitle = props.source.wording ? `오늘의 ${wording.price}` : '오늘의 가격'
/** 품목 선택 상자의 두 줄: 이름과 단위(이름이 같은 품목이 있을 때만 종류·등급이 앞에 붙는다) */
function itemParts(item) {
  return { name: item.name, meta: itemMeta(item, ex.catalog.value) }
}
const noRecordTitle = props.source.wording
  ? `최근 기록된 ${wording.price} 값이 없어요`
  : '최근 기록된 소매가격이 없어요'
const shown = computed(() => chart.view.value)
const periodLabel = computed(() => findPeriod(shown.value.periodId).label)
const latestRegionName = computed(() => overview.view.value.regionName)
const regionName = computed(() => shown.value.regionName)
// 기간 가격 응답이 보여 주는 지역·품목의 것일 때만 그 단위·통화를 쓴다 (다른 품목 응답과 섞이지 않게).
const currentSeries = computed(() => {
  const d = shown.value.data
  return d && d.request?.itemId === shown.value.itemId && d.request?.region === shown.value.regionCode ? d : null
})
const currency = computed(() => currentSeries.value?.currency ?? latest.value?.currency ?? 'KRW')
const points = computed(() => toChartPoints(currentSeries.value?.prices))
const predictionView = computed(() =>
  describePrediction(shown.value.prediction, { series: currentSeries.value, seriesStatus: shown.value.status, today: ex.today }),
)
const predictions = computed(() => predictionView.value.points)
const unit = computed(() => currentSeries.value?.unit ?? shown.value.item?.unit ?? '')
const chartLabel = computed(() =>
  shown.value.item ? `${regionName.value} ${shown.value.item.name} ${wording.price} (원/${unit.value})` : `${wording.price} 흐름`,
)
const seriesLatest = computed(() => currentSeries.value?.latest ?? null)
const periodSummary = computed(() => summarizePoints(points.value))

/** 오름·내림은 색만으로 구분하지 않는다: 화살표(장식) + "올랐어요·내렸어요" 글자 (priceFormat describeChange). */
const latestViews = computed(() =>
  latestRows.value.map((row) => ({
    row,
    change: describeChange(row.changeAmount, { date: latest.value?.baseDate, comparisonDate: row.comparisonDate, currency: latest.value?.currency }),
  })),
)
// 768px 이상의 홈은 품목을 3열 칸으로 모두 보이고, 가격 화면은 두 열이다. 그보다 좁으면 홈은 처음 6개와 "품목 더 보기"다.
const wide = useWide()
/** 가장 많은 줄의 비교 기준일. 카드 아래에 한 번 적고, 다른 날과 비교한 줄에만 그 날짜를 적는다(줄 높이는 같다). */
const commonComparisonDate = computed(() => {
  const count = new Map()
  for (const { comparisonDate } of latestRows.value) if (comparisonDate) count.set(comparisonDate, (count.get(comparisonDate) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
})
const comparisonText = computed(() => describeComparison(commonComparisonDate.value, latest.value?.baseDate))
const rowBasis = (row) =>
  row.comparisonDate && row.comparisonDate !== commonComparisonDate.value ? `${formatShortDate(row.comparisonDate)} 비교` : ''
const homeExpanded = ref(false)
const homeViews = computed(() => (wide.value || homeExpanded.value ? latestViews.value : latestViews.value.slice(0, HOME_VISIBLE_COUNT)))
const homeHiddenCount = computed(() => (wide.value ? 0 : Math.max(0, latestViews.value.length - HOME_VISIBLE_COUNT)))
async function toggleHomeList(event) {
  homeExpanded.value = !homeExpanded.value
  if (homeExpanded.value) return
  const button = event.currentTarget
  await nextTick()
  button.scrollIntoView?.({ block: 'nearest' }) // 접으면 버튼이 화면 위로 밀려날 수 있다
}
/** 품목 선택 창의 글자: 이름 · 단위. 같은 이름의 품목이 있을 때만 종류·등급이 더해진다 (수정 시안에는 종류·등급이 없다). */
const itemLabel = (item) => [item.name, itemMeta(item, ex.catalog.value)].filter(Boolean).join(' · ')
const pricesLinkFor = (itemId) => ({
  path: '/prices',
  query: { region: ex.regionCode.value ?? undefined, item: itemId ?? undefined },
})
const pricesLink = computed(() => pricesLinkFor(ex.selectionItemId.value))
/** 홈의 가격 줄: 이름과 이 가격의 단위. 같은 화면에 이름이 같은 품목이 또 있을 때만 구분에 필요한 종류·등급이 붙는다. */
const catalogItemOf = (row) => overview.view.value.data?.items?.find((i) => i.itemId === row.item.itemId) ?? row.item
const rowItems = computed(() => latestRows.value.map(catalogItemOf))
function rowParts(row) {
  const item = catalogItemOf(row)
  return { name: item.name ?? row.item.name, meta: itemMeta(item, rowItems.value, row.unit) }
}
/** 카드 제목 옆 기준일 (모바일): "12.11 기준, 전날 대비". 비교일이 전날이 아니면 그 날짜를 적는다. */
const basisInline = computed(() => {
  const base = latest.value?.baseDate
  if (!base) return ''
  const day = formatShortDate(base)
  const cmp = commonComparisonDate.value
  if (!cmp) return `${day} 기준`
  return `${day} 기준, ${daysBetween(cmp, base) === 1 ? '전날' : formatShortDate(cmp)} 대비`
})
/** 값 이름: 시안은 "소매가격"이다. 값 이름을 바꾼 소스(합성 시연)는 그 이름을 그대로 쓴다. */
const priceWord = props.source.wording ? wording.price : '소매가격'
/** 일별 표 제목 아래 줄: "양파 1kg, 청주" */
const tableSubtitle = computed(() => {
  const item = shown.value.item
  const name = item ? [item.name, itemMeta(item, ex.catalog.value, unit.value || item.unit)].filter(Boolean).join(' ') : ''
  return [name, regionName.value].filter(Boolean).join(', ')
})
const summaryTarget = computed(() =>
  [regionName.value, shown.value.item ? itemLabel(shown.value.item) : ''].filter(Boolean).join(' · '),
)

// SCRUM-109: 보고 있는 지역·품목으로 맞춘 예시 질문과 함께 AI 도우미를 연다.
const router = env.aiChat ? useRouter() : null
const canAsk = computed(() => env.aiChat && hasContent(shown.value.status) && Boolean(regionName.value) && Boolean(shown.value.item))

// SCRUM-119: 보고 있는 지역·품목을 출하 관찰 그룹에 담는 "지켜보기". 스위치(VITE_SHIPMENT_WATCH)가 꺼지면 컴포넌트를 만들지 않는다.
const WatchPriceButton =
  env.shipmentWatch && props.variant === 'prices' ? defineAsyncComponent(() => import('@/components/watch/WatchPriceButton.vue')) : null
/** 켜진 스위치가 있으면 버튼 자리를 미리 잡는다(늦게 그려져 아래 카드가 밀리지 않게) */
const hasActions = Boolean(env.shipmentWatch || env.aiChat)
const watchTarget = computed(() =>
  WatchPriceButton && hasContent(shown.value.status) && regionName.value && shown.value.item
    ? { region: { regionCode: shown.value.regionCode, name: regionName.value }, item: shown.value.item }
    : null,
)
function askAboutPrice() {
  openAi(router, {
    context: { regionCode: shown.value.regionCode, regionName: regionName.value, itemName: shown.value.item.name },
  })
}

// 품목 선택 (767px 이하는 시트, 768px 이상은 대화상자)
const canPick = computed(() => overview.view.value.status === 'success' && overview.view.value.data.items.length > 1)
/** 최신 가격 요청 자체가 실패했거나 품목이 없으면 흐름·예측 구역 대신 이 안내를 둔다. */
const overviewBroken = computed(() => ['error', 'empty'].includes(overview.view.value.status))
const sheetOpen = ref(false)
const changeButton = ref(null)
async function closeSheet() {
  sheetOpen.value = false
  await nextTick()
  changeButton.value?.focus()
}
function pickItem(itemId) {
  ex.selectItem(itemId)
  closeSheet()
}

// 가격 기록 없음 안내의 동작: 지역 선택 창을 연다(지금 고른 곳이 아닌 지역을 고르게 한다).
const controls = ref(null)
const regionPicker = ref(null)
function openRegions() {
  regionPicker.value?.show()
}

// "다시 시도"로 성공하면 안내가 사라져 초점을 잃는다. 품목 선택 상자로 옮긴다.
let retriedOverview = false
function retryOverview() {
  retriedOverview = true
  ex.retryOverview()
}
watch(
  () => overview.view.value.status,
  async (status) => {
    if (!retriedOverview || status === 'loading') return
    retriedOverview = false
    await nextTick()
    if (status === 'success' && isFocusLost()) changeButton.value?.focus()
  },
)
</script>

<template>
  <div class="price-explorer" :class="`price-explorer--${variant}`">
    <!-- 실제 API의 출처는 각 카드의 출처 줄에 있다(v5.1: 안내 띠 없음). 개발 mock·합성 시연의 "실제 값이 아님" 안내는 남긴다. -->
    <p v-if="source.kind !== 'live'" class="notice notice--sample" role="note" :data-source-kind="source.kind">
      {{ source.notice }}
    </p>

    <!-- 지역 목록 실패·없음. 불러오는 동안은 아래 틀을 그대로 두고 지역 칸 자리에 스켈레톤을 둔다. -->
    <template v-if="regionsFailed">
      <slot name="notice" />
      <div class="panel async-region" tabindex="-1">
        <ApiErrorState v-if="isApiError(ex.regions.error)" :error="ex.regions.error" title="가격을 불러오지 못했어요" @retry="ex.retryRegions" />
        <ErrorState
          v-else-if="ex.regions.status === 'error'"
          title="지역 목록을 불러오지 못했습니다"
          @retry="ex.retryRegions"
        />
        <div v-else class="state state--empty" role="status"><p class="state-title">지원하는 지역이 아직 없습니다.</p></div>
      </div>
    </template>

    <!-- 홈(v5.1): 지역 칸과 품목별 최신 가격 한 카드. 차트·표는 두지 않는다. -->
    <div v-else-if="variant === 'home'" class="price-main">
      <section
        class="price-section home-prices"
        aria-labelledby="latest-title"
        :aria-busy="overview.view.value.status === 'loading' || overview.held.value ? 'true' : undefined"
      >
        <!-- 로그인 상태 안내는 초록 머리와 카드 사이가 아니라 카드 위쪽 안에 둔다 (SCRUM-131) -->
        <slot name="notice" />
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ todayTitle }}</h2>
          <span v-if="!wide && basisInline" class="home-prices__basis-inline">{{ basisInline }}</span>
          <RouterLink :to="pricesLink" class="more-link">더보기</RouterLink>
        </div>
        <p v-if="wide" class="home-prices__lead">해당 지역 별 {{ priceWord }}</p>
        <div class="price-controls">
          <RegionPicker v-if="regionsReady" :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
          <SkeletonBlock v-else variant="segment" :count="1" label="지역 목록을 불러오는 중입니다…" />
        </div>
        <div class="held" :class="{ 'is-refreshing': overview.refreshing.value }">
          <AsyncContent
            :status="overview.view.value.status"
            :data="overview.view.value.data"
            :error="overview.view.value.error"
            empty-title="이 지역에서 제공하는 품목이 없습니다"
            error-title="최신 가격을 불러오지 못했습니다"
            api-error-title="가격을 불러오지 못했어요"
            @retry="ex.retryOverview"
          >
            <template #loading>
              <SkeletonBlock variant="price-list" :count="wide ? 12 : 6" label="최신 가격을 불러오는 중입니다…" />
            </template>
            <template #default>
              <div v-if="!latestRows.length" class="state state--empty" role="status">
                <p class="state-message">이 지역은 아직 수집된 가격이 없습니다.</p>
              </div>
              <ul v-else :id="ids.homeList" class="latest-list">
                <li v-for="{ row, change } in homeViews" :key="row.item.itemId">
                  <RouterLink :to="pricesLinkFor(row.item.itemId)" class="latest-row">
                    <span class="latest-row__name">
                      <span class="latest-row__title">{{ rowParts(row).name }}</span><span class="visually-hidden"> · </span>
                      <span class="latest-row__meta"><template v-if="rowBasis(row)">{{ rowBasis(row) }}<template v-if="rowParts(row).meta"> · </template></template>{{ rowParts(row).meta }}</span>
                    </span>
                    <span class="latest-row__price">
                      <template v-if="isPriceValue(row.price)">
                        <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
                        {{ formatPrice(row.price, latest.currency) }}
                      </template>
                      <span v-else class="status-badge">{{ statusLabel(row.status) }} · 값 없음</span>
                    </span>
                    <!-- 보이는 것은 "▼ 60원"·"-"이고, 뜻("내렸어요" 등)은 읽히게만 둔다: 색과 기호만으로 뜻을 전하지 않는다. -->
                    <span class="latest-row__change" :data-direction="change.direction">
                      <template v-if="change.direction === 'none'">{{ change.text }}</template>
                      <template v-else>
                        <span aria-hidden="true">{{ change.shown }}</span><span class="visually-hidden">{{ change.text }}</span>
                      </template>
                    </span>
                  </RouterLink>
                </li>
              </ul>
              <button
                v-if="homeHiddenCount"
                type="button"
                class="home-more"
                :aria-expanded="homeExpanded ? 'true' : 'false'"
                :aria-controls="ids.homeList"
                @click="toggleHomeList"
              >
                {{ homeExpanded ? '품목 접기' : '품목 더보기' }}
              </button>
              <!-- 기준일 줄은 PC에서만 카드 아래에 보인다(모바일은 제목 옆). 출처 줄은 두 폭 모두 이 자리에 남는다. -->
              <p class="price-source home-prices__foot">
                <span v-if="latest?.baseDate" class="home-prices__basis"
                  >기준일 {{ formatDate(latest.baseDate) }}<template v-if="comparisonText"> · {{ comparisonText }}</template></span
                ><span v-if="latest?.baseDate" class="home-prices__sep"> · </span
                ><span class="home-prices__origin">{{ wording.sourceLine(latest) }}</span>
              </p>
            </template>
          </AsyncContent>
        </div>
      </section>
    </div>

    <div v-else class="price-main price-detail">
      <!-- 선택과 최신 값: 767px 이하는 한 카드, 768px 이상은 위쪽 선택 카드(요약은 오른쪽 열) -->
      <div ref="controls" class="price-top">
        <component
          :is="canPick ? 'button' : 'div'"
          ref="changeButton"
          class="item-row"
          :class="{ 'item-row__change': canPick }"
          :type="canPick ? 'button' : undefined"
          :aria-haspopup="canPick ? 'dialog' : undefined"
          :aria-disabled="canPick && overview.held.value ? 'true' : undefined"
          @click="canPick && !overview.held.value && (sheetOpen = true)"
        >
          <span class="item-row__name">
            <span class="visually-hidden">선택한 품목: </span>
            <template v-if="overview.view.value.item">
              <span class="item-row__title">{{ itemParts(overview.view.value.item).name }}</span><span class="visually-hidden"> · </span>
              <span class="item-row__meta">{{ itemParts(overview.view.value.item).meta }}</span>
            </template>
            <SkeletonBlock v-else-if="overview.view.value.status === 'loading'" variant="line" :count="1" label="품목을 불러오는 중입니다…" />
            <template v-else>선택할 품목 없음</template>
          </span>
          <span v-if="canPick" class="item-row__action">
            품목 바꾸기
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
        </component>
        <p v-if="overview.view.value.notice" class="price-note price-note--warn" role="status">{{ overview.view.value.notice }}</p>
        <RegionPicker v-if="regionsReady" ref="regionPicker" :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
        <SkeletonBlock v-else variant="segment" :count="1" label="지역 목록을 불러오는 중입니다…" />
        <div v-if="!wide && shown.visible && (shown.status === 'loading' || shown.status === 'success')" class="held" :class="{ 'is-refreshing': chart.refreshing.value }">
          <SkeletonBlock v-if="shown.status === 'loading'" variant="latest" :count="1" label="요약을 불러오는 중입니다…" />
          <PriceLatestSummary
            v-else
            :latest="seriesLatest"
            :summary="periodSummary"
            :currency="currency"
            :period-label="periodLabel"
            :price-word="priceWord"
            :badge="wording.badge"
            :target="summaryTarget"
            :wide="false"
          />
        </div>
        <div v-if="hasActions" class="price-actions">
          <component
            :is="WatchPriceButton"
            v-if="watchTarget"
            :key="`${watchTarget.region.regionCode}:${watchTarget.item.itemId}`"
            :region="watchTarget.region"
            :item="watchTarget.item"
          />
          <button v-if="canAsk" type="button" class="ai-ask" @click="askAboutPrice">이 시세 물어보기</button>
        </div>
      </div>

      <div v-if="overviewBroken" class="price-card price-overview-state">
        <AsyncContent
          :status="overview.view.value.status"
          :error="overview.view.value.error"
          empty-title="이 지역에서 제공하는 품목이 없습니다"
          error-title="최신 가격을 불러오지 못했습니다"
          api-error-title="가격을 불러오지 못했어요"
          @retry="retryOverview"
        />
      </div>

      <!-- 기간 가격 (I-3) + 예측 (I-4) -->
      <section
        v-if="shown.visible"
        class="price-series"
        aria-labelledby="series-title"
        :aria-busy="shown.status === 'loading' || chart.held.value ? 'true' : undefined"
      >
        <h2 id="series-title" class="visually-hidden">{{ chartLabel }}</h2>
        <div class="held price-series__body" :class="{ 'is-refreshing': chart.refreshing.value }">
          <div class="price-card chart-card" :class="{ 'chart-card--empty': shown.status === 'empty' }">
            <div class="price-card__head">
              <h3 class="price-card__title">가격 흐름</h3>
              <span v-if="unit" class="price-card__aside">
                단위: 원/{{ unit }}<template v-if="wide && points.length"> · 관측 {{ points.length }}일</template>
              </span>
            </div>
            <fieldset class="period-group">
              <legend class="visually-hidden">조회 기간</legend>
              <label v-for="p in PRICE_PERIODS" :key="p.id" class="chip period-chip" :class="{ 'is-active': p.id === ex.period.value }">
                <input
                  type="radio"
                  class="visually-hidden"
                  :name="ids.period"
                  :value="p.id"
                  :checked="p.id === ex.period.value"
                  @change="ex.selectPeriod(p.id)"
                />
                {{ p.label }}
              </label>
            </fieldset>
            <AsyncContent
              :status="shown.status"
              :data="shown.data"
              :error="shown.error"
              :empty-title="noRecordTitle"
              empty-description="선택한 지역·품목·기간에 아직 수집되지 않았거나 지원 전입니다. 관측이 없는 날은 0원으로 그리지 않고 비워 둡니다."
              error-title="기간 가격을 불러오지 못했습니다"
              api-error-title="가격을 불러오지 못했어요"
              @retry="ex.retrySeries"
            >
              <template #loading>
                <SkeletonBlock variant="chart" :count="1" label="기간 가격을 불러오는 중입니다…" />
              </template>
              <template #default="{ data }">
                <div class="chart-card__data">
                  <PriceChart
                    :points="points"
                    :predictions="predictions"
                    :base-date="predictionView.baseDate"
                    :currency="currency"
                    :unit="unit"
                    :label="chartLabel"
                    :observed-label="wording.observed"
                    :today="ex.today"
                  />
                  <p class="price-source chart-card__count">
                    관측 {{ points.length }}일<template v-if="seriesLatest?.date"> / 기준일 {{ formatDate(seriesLatest.date) }}</template>
                  </p>
                  <!-- 768px 이상만 카드 안. 모바일은 화면 맨 아래 한 줄(아래쪽 모바일 출처 줄)로 한 번만 둔다 -->
                  <p v-if="wide" class="price-source chart-card__source">{{ wording.chartSourceLine(data) }}</p>
                </div>
              </template>
              <template #empty-actions>
                <button type="button" class="button" @click="openRegions">다른 지역(시) 눌러보기</button>
              </template>
            </AsyncContent>
            <p v-if="shown.status === 'empty'" class="price-source">{{ wording.sourceLine(shown.data) }}</p>
          </div>

          <div class="price-side">
            <div v-if="wide && (shown.status === 'loading' || shown.status === 'success')" class="price-card price-summary">
              <SkeletonBlock v-if="shown.status === 'loading'" variant="latest" :count="1" label="요약을 불러오는 중입니다…" />
              <PriceLatestSummary
                v-else
                :latest="seriesLatest"
                :summary="periodSummary"
                :currency="currency"
                :period-label="periodLabel"
                :price-word="priceWord"
                :badge="wording.badge"
                :target="summaryTarget"
                wide
              />
            </div>
            <div class="price-card price-forecast">
              <SkeletonBlock v-if="shown.status === 'loading'" variant="prediction" :count="4" label="예측 정보를 확인하는 중입니다…" />
              <PredictionStatus v-else :view="predictionView" :badge="wording.badge" :wide="wide" @retry="ex.retryPrediction" />
            </div>
          </div>

          <PriceTable
            v-if="shown.status === 'success'"
            class="price-card"
            :points="points"
            :predictions="predictions"
            :currency="currency"
            :caption="`${chartLabel} 일별 값`"
            :subtitle="tableSubtitle"
            :wide="wide"
          />
          <div v-else-if="shown.status === 'loading'" class="price-card price-table-skeleton">
            <SkeletonBlock variant="table" :count="wide ? 5 : 1" label="일별 가격 표를 불러오는 중입니다…" />
          </div>
        </div>
      </section>

      <div
        v-if="overview.view.value.status === 'success' && overview.view.value.itemId !== null"
        class="held price-related"
        :class="{ 'is-refreshing': posts.refreshing.value }"
        :aria-busy="posts.view.value.status === 'loading' || posts.held.value ? 'true' : undefined"
      >
        <PostPreviewCards
          layout="home"
          :title="`#${posts.view.value.itemName} 관련 글`"
          :more-label="wide ? '게시판으로' : '더보기'"
          :state="posts.view.value"
          :link-detail="linkPostDetail"
          :empty-link="{
            to: { path: '/board', query: { itemId: posts.view.value.itemId } },
            label: `#${posts.view.value.itemName} 관련 게시판 글 보러가기 →`,
          }"
          @retry="ex.retryPosts"
        />
      </div>

      <!-- 모바일 출처 줄: 관련 글 카드 아래, 하단 탭 위. 가격 기록이 없으면 빈 결과 카드 안 표기를 그대로 둔다 -->
      <p v-if="!wide && shown.visible && shown.status === 'success'" class="price-source price-source--page">
        {{ wording.chartSourceLine(shown.data) }}
      </p>

      <ItemSheet
        v-if="sheetOpen"
        :items="ex.catalog.value"
        :selected-id="ex.itemId.value"
        :rows="latestRows"
        :currency="latest?.currency"
        :region-name="latestRegionName"
        :price-word="wording.price"
        :badge="wording.badge"
        :item-label="itemLabel"
        :show-price="false"
        dim-missing
        @select="pickItem"
        @close="closeSheet"
      />
    </div>

    <template v-if="variant === 'home'">
      <slot name="home-between" />
      <!-- 홈 최근 글은 지역·품목과 무관하다 (P-1 size=4) -->
      <PostPreviewCards
        layout="home"
        title="최근 글"
        more-label="더보기"
        :state="posts.view.value"
        :link-detail="linkPostDetail"
        @retry="ex.retryPosts"
      />
    </template>
  </div>
</template>
