<script setup>
import { computed, defineAsyncComponent, nextTick, ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AiIcon from '@/components/ai/AiIcon.vue'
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
  formatChange,
  findPeriod,
  formatDate,
  formatPrice,
  isPriceValue,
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
import PriceChart from './PriceChart.vue'
import PriceTable from './PriceTable.vue'
import RegionPicker from './RegionPicker.vue'

/**
 * B1 홈·B2 가격 공통 가격 영역 (시안 v2 모바일 배치, SCRUM-99).
 * variant 'home': 지역 칩 + 품목별 최신 가격 줄(누르면 가격 화면) + 최근 글(P-1 size=2). 차트·표는 두지 않는다.
 * variant 'prices': 품목·지역·기간 선택, 요약 세 줄, 차트·예측 상태·표, 선택 품목 관련 글(P-1 itemId, size=2).
 * 767px 이하의 가격 화면에서는 품목별 최신 가격 목록을 숨기고(요약 줄과 같은 값) 품목 선택 시트가 대신한다(base.css).
 */
const props = defineProps({
  source: { type: Object, required: true },
  variant: { type: String, default: 'prices' },
  initial: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['selection'])

const ids = { item: useId(), period: useId(), homeList: useId() }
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
// 시안의 제목은 "소매가격"이다. 값 이름을 바꾼 소스(합성 시연)는 그 이름을 그대로 쓴다.
const todayTitle = `오늘의 ${props.source.wording ? wording.price : '소매가격'}`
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

/** 오름·내림은 색만으로 구분하지 않는다: 화살표 + 쉬운 말 + 부호(formatChange)를 함께 보여 준다. */
const CHANGE_MARKS = {
  up: { arrow: '▲', word: '올랐어요' },
  down: { arrow: '▼', word: '내렸어요' },
  flat: { arrow: '―', word: '같아요' },
}
function changeView(amount, rate, currencyCode) {
  const change = formatChange(amount, rate, currencyCode)
  return { ...change, ...(CHANGE_MARKS[change.direction] ?? { arrow: '', word: '' }) }
}
const latestViews = computed(() =>
  latestRows.value.map((row) => ({ row, change: changeView(row.changeAmount, row.changeRate, latest.value?.currency) })),
)
// 768px 이상의 홈은 품목을 3열 칸으로 모두 보인다. 그보다 좁으면 처음 6개와 "품목 더 보기"다.
const wide = props.variant === 'home' ? useWide() : ref(false)
/** 보이는 줄의 비교 기준일이 모두 같으면 한 번만 적는다(줄의 값은 읽히게만 남긴다). */
const sharedComparisonDate = computed(() => {
  const dates = new Set(latestRows.value.map((row) => row.comparisonDate ?? null))
  return dates.size === 1 ? [...dates][0] : null
})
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
const seriesChange = computed(() =>
  changeView(seriesLatest.value?.changeAmount, seriesLatest.value?.changeRate, currency.value),
)
const itemLabel = (item) =>
  [item.name, item.kind !== item.name ? item.kind : null, item.grade, item.unit].filter(Boolean).join(' · ')
const pricesLinkFor = (itemId) => ({
  path: '/prices',
  query: { region: ex.regionCode.value ?? undefined, item: itemId ?? undefined },
})
const pricesLink = computed(() => pricesLinkFor(ex.selectionItemId.value))
/** 홈의 가격 줄: 이름과, 카탈로그의 종류·등급에 이 가격의 단위를 붙인 설명. */
function rowParts(row) {
  const item = overview.view.value.data?.items?.find((i) => i.itemId === row.item.itemId) ?? row.item
  const [name, ...rest] = itemLabel({ ...item, unit: row.unit }).split(' · ')
  return { name, meta: rest.join(' · ') }
}
const selectedLabel = computed(() => (overview.view.value.item ? itemLabel(overview.view.value.item) : ''))
const summaryTarget = computed(() =>
  [regionName.value, shown.value.item ? itemLabel(shown.value.item) : ''].filter(Boolean).join(' · '),
)

// SCRUM-109: 보고 있는 지역·품목으로 맞춘 예시 질문과 함께 AI 도우미를 연다.
const router = env.aiChat ? useRouter() : null
const canAsk = computed(() => env.aiChat && hasContent(shown.value.status) && Boolean(regionName.value) && Boolean(shown.value.item))

// SCRUM-119: 보고 있는 지역·품목을 출하 관찰 그룹에 담는 "지켜보기". 스위치(VITE_SHIPMENT_WATCH)가 꺼지면 컴포넌트를 만들지 않는다.
const WatchPriceButton =
  env.shipmentWatch && props.variant === 'prices' ? defineAsyncComponent(() => import('@/components/watch/WatchPriceButton.vue')) : null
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

// 품목 선택 시트 (767px 이하)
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

// 가격 기록 없음 안내의 동작: 지금 고른 곳이 아닌 첫 지역 칩으로 초점을 옮긴다.
const controls = ref(null)
function focusRegions() {
  const chip =
    controls.value?.querySelector('.region-chip[aria-pressed="false"]') ?? controls.value?.querySelector('.region-chip')
  chip?.focus({ focusVisible: true }) // 누른 뒤에도 옮겨 간 곳이 보이게 한다
}

// 767px 이하에서는 성공한 최신 가격 영역이 숨는다. "다시 시도"로 성공해 초점을 잃으면 품목 줄로 옮긴다.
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
    <p
      class="notice"
      :class="source.kind === 'live' ? 'notice--live' : 'notice--sample'"
      role="note"
      :data-source-kind="source.kind"
    >
      {{ source.notice }}
    </p>

    <!-- 지역 목록 실패·없음. 불러오는 동안은 아래 틀을 그대로 두고 지역 칸 자리에 스켈레톤을 둔다. -->
    <div v-if="regionsFailed" class="panel async-region" tabindex="-1">
      <ApiErrorState v-if="isApiError(ex.regions.error)" :error="ex.regions.error" @retry="ex.retryRegions" />
      <ErrorState
        v-else-if="ex.regions.status === 'error'"
        title="지역 목록을 불러오지 못했습니다"
        @retry="ex.retryRegions"
      />
      <div v-else class="state state--empty" role="status"><p class="state-title">지원하는 지역이 아직 없습니다.</p></div>
    </div>

    <!-- 홈(v5.1): 지역 칸과 품목별 최신 가격 한 카드. 차트·표는 두지 않는다. -->
    <div v-else-if="variant === 'home'" class="price-main">
      <section
        class="price-section home-prices"
        aria-labelledby="latest-title"
        :aria-busy="overview.view.value.status === 'loading' || overview.held.value ? 'true' : undefined"
      >
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ todayTitle }}</h2>
          <RouterLink :to="pricesLink" class="more-link">가격 더보기</RouterLink>
        </div>
        <p class="home-prices__lead">지역을 누르면 그 지역의 최신 가격을 보여드려요.</p>
        <div class="price-controls">
          <RegionPicker v-if="regionsReady" :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
          <SkeletonBlock v-else variant="segment" :count="1" label="지역 목록을 불러오는 중입니다…" />
        </div>
        <div class="held" :class="{ 'is-refreshing': overview.held.value }">
          <AsyncContent
            :status="overview.view.value.status"
            :data="overview.view.value.data"
            :error="overview.view.value.error"
            empty-title="이 지역에서 제공하는 품목이 없습니다"
            error-title="최신 가격을 불러오지 못했습니다"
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
                      <span class="latest-row__meta">{{ rowParts(row).meta }}</span>
                    </span>
                    <span class="latest-row__price">
                      <template v-if="isPriceValue(row.price)">
                        <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
                        {{ formatPrice(row.price, latest.currency) }}
                      </template>
                      <span v-else class="status-badge">{{ statusLabel(row.status) }} · 값 없음</span>
                    </span>
                    <small class="latest-row__basis muted" :class="{ 'visually-hidden': sharedComparisonDate }">
                      <template v-if="row.comparisonDate">vs {{ formatDate(row.comparisonDate) }}</template>
                    </small>
                    <span class="latest-row__change change-chip" :data-direction="change.direction">
                      <template v-if="change.arrow"><span aria-hidden="true">{{ change.arrow }}</span> {{ change.word + ' ' }}</template>{{ change.text }}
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
                {{ homeExpanded ? '품목 접기' : `품목 더 보기 (${homeHiddenCount}개)` }}
                <span aria-hidden="true">{{ homeExpanded ? '▲' : '▼' }}</span>
              </button>
              <div class="home-prices__foot">
                <p v-if="sharedComparisonDate" class="price-compare" aria-hidden="true">비교 기준일 {{ formatDate(sharedComparisonDate) }}</p>
                <p class="price-source">
                  <template v-if="latest?.baseDate">기준일 {{ formatDate(latest.baseDate) }} · </template>
                  {{ wording.sourceLine(latest) }}
                </p>
              </div>
            </template>
          </AsyncContent>
        </div>
      </section>
    </div>

    <div v-else class="price-main">
      <div ref="controls" class="price-controls panel">
        <!-- 767px 이하의 품목 줄. 768px 이상은 아래 select를 쓴다(base.css). -->
        <div class="item-row">
          <p class="item-row__name">
            <span class="visually-hidden">선택한 품목: </span>
            <template v-if="selectedLabel">{{ selectedLabel }}</template>
            <SkeletonBlock v-else-if="overview.view.value.status === 'loading'" variant="line" :count="1" label="품목을 불러오는 중입니다…" />
            <template v-else>선택할 품목 없음</template>
          </p>
          <button
            v-if="overview.view.value.status === 'success' && overview.view.value.data.items.length > 1"
            ref="changeButton"
            type="button"
            class="item-row__change"
            aria-haspopup="dialog"
            :aria-disabled="overview.held.value ? 'true' : undefined"
            @click="!overview.held.value && (sheetOpen = true)"
          >
            <span class="visually-hidden">품목 </span>바꾸기 <span aria-hidden="true">▼</span>
          </button>
        </div>
        <RegionPicker v-if="regionsReady" :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
        <SkeletonBlock v-else variant="segment" :count="1" label="지역 목록을 불러오는 중입니다…" />
        <div class="field field--item">
          <label :for="ids.item">품목</label>
          <select
            :id="ids.item"
            class="input"
            :value="ex.itemId.value ?? ''"
            :disabled="ex.overview.status !== 'success'"
            @change="ex.selectItem($event.target.value)"
          >
            <option v-if="!ex.catalog.value.length" value="">
              {{ ex.overview.status === 'loading' ? '—' : '선택할 품목 없음' }}
            </option>
            <option v-for="item in ex.catalog.value" :key="item.itemId" :value="item.itemId">
              {{ itemLabel(item) }}
            </option>
          </select>
        </div>
        <p v-if="overview.view.value.notice" class="price-note price-note--warn" role="status">{{ overview.view.value.notice }}</p>
      </div>

      <!-- 최신 가격 (I-2). 성공하면(is-listed) 767px 이하에서는 숨긴다: 선택 품목 값은 요약 줄에, 다른 품목 값은 시트에 있다. -->
      <section
        class="price-section latest-section"
        :class="{ 'is-listed': overview.view.value.status === 'success', 'is-first-loading': overview.view.value.status === 'loading' }"
        aria-labelledby="latest-title"
        :aria-busy="overview.view.value.status === 'loading' || overview.held.value ? 'true' : undefined"
      >
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ latestRegionName }} 최신 {{ wording.price }}</h2>
        </div>
        <div class="held" :class="{ 'is-refreshing': overview.held.value }">
        <AsyncContent
          :status="overview.view.value.status"
          :data="overview.view.value.data"
          :error="overview.view.value.error"
          empty-title="이 지역에서 제공하는 품목이 없습니다"
          error-title="최신 가격을 불러오지 못했습니다"
          @retry="retryOverview"
        >
          <template #loading>
            <SkeletonBlock variant="price-list" label="최신 가격을 불러오는 중입니다…" />
          </template>
          <template #default>
            <p class="price-source">
              <template v-if="latest?.baseDate">기준일 {{ formatDate(latest.baseDate) }} · </template>
              {{ wording.sourceLine(latest) }}
            </p>
            <div v-if="!latestRows.length" class="state state--empty" role="status">
              <p class="state-message">이 지역은 아직 수집된 가격이 없습니다.</p>
            </div>
            <ul v-else class="latest-list">
              <li v-for="{ row, change } in latestViews" :key="row.item.itemId">
                <button
                  type="button"
                  class="latest-row"
                  :class="{ 'is-selected': row.item.itemId === overview.view.value.itemId }"
                  :aria-pressed="row.item.itemId === overview.view.value.itemId ? 'true' : 'false'"
                  @click="ex.selectItem(row.item.itemId)"
                >
                  <span class="latest-row__name">
                    <span>{{ row.item.name }} <small class="muted">{{ row.unit }}</small></span>
                    <span v-if="row.item.itemId === overview.view.value.itemId" class="latest-row__pick">✓ 선택됨</span>
                  </span>
                  <span class="latest-row__price">
                    <template v-if="isPriceValue(row.price)">
                      <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
                      {{ formatPrice(row.price, latest.currency) }}
                    </template>
                    <span v-else class="status-badge">{{ statusLabel(row.status) }} · 값 없음</span>
                  </span>
                  <span class="latest-row__change change-chip" :data-direction="change.direction">
                    <template v-if="change.arrow"><span aria-hidden="true">{{ change.arrow }}</span> {{ change.word + ' ' }}</template>{{ change.text }}
                    <small v-if="row.comparisonDate" class="muted">vs {{ formatDate(row.comparisonDate) }}</small>
                  </span>
                </button>
              </li>
            </ul>
          </template>
        </AsyncContent>
        </div>
      </section>

      <!-- 기간 가격 (I-3) + 예측 (I-4) -->
      <section
        v-if="shown.visible"
        class="price-section price-series"
        aria-labelledby="series-title"
        :aria-busy="shown.status === 'loading' || chart.held.value ? 'true' : undefined"
      >
        <h2 id="series-title" class="section-title">{{ chartLabel }}</h2>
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
        <div class="held price-series__body" :class="{ 'is-refreshing': chart.held.value }">
        <SkeletonBlock v-if="shown.status === 'loading'" variant="summary" :count="3" label="요약을 불러오는 중입니다…" />
        <div v-if="shown.status === 'success'" class="price-summary">
          <div class="summary-card summary-card--latest">
            <div>
              <p class="summary-card__label">최신 {{ wording.price }} ({{ formatDate(seriesLatest?.date) }} 기준)</p>
              <p class="summary-card__sub">{{ summaryTarget }}</p>
            </div>
            <p class="summary-card__value">
              <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
              {{ isPriceValue(seriesLatest?.price) ? formatPrice(seriesLatest.price, currency) : `값 없음 · ${statusLabel(seriesLatest?.status)}` }}
            </p>
          </div>
          <div class="summary-card summary-card--change">
            <p class="summary-card__label">
              이전보다
              <small v-if="seriesLatest?.comparisonDate" class="muted">vs {{ formatDate(seriesLatest.comparisonDate) }}</small>
            </p>
            <p>
              <span class="change-chip" :data-direction="seriesChange.direction">
                <template v-if="seriesChange.arrow"><span aria-hidden="true">{{ seriesChange.arrow }}</span> {{ seriesChange.word + ' ' }}</template>{{ seriesChange.text }}
              </span>
            </p>
          </div>
          <div class="summary-card summary-card--range">
            <p class="summary-card__label">{{ periodLabel }} 최저 · 최고</p>
            <dl class="summary-range">
              <div>
                <dt class="summary-range__low">최저</dt>
                <dd>{{ periodSummary.min ? formatPrice(periodSummary.min.price, currency) : '—' }}</dd>
              </div>
              <div>
                <dt class="summary-range__high">최고</dt>
                <dd>{{ periodSummary.max ? formatPrice(periodSummary.max.price, currency) : '—' }}</dd>
              </div>
            </dl>
          </div>
        </div>
        <button v-if="canAsk" type="button" class="ai-ask" @click="askAboutPrice">
          <AiIcon name="chat" />이 시세 물어보기<AiIcon name="next" />
        </button>
        <component
          :is="WatchPriceButton"
          v-if="watchTarget"
          :key="`${watchTarget.region.regionCode}:${watchTarget.item.itemId}`"
          :region="watchTarget.region"
          :item="watchTarget.item"
        />
        <div class="chart-card" :class="{ 'chart-card--empty': shown.status === 'empty' }">
          <!-- 767px 이하의 보이는 카드 제목. 읽히는 제목은 위의 h2다. -->
          <p v-if="shown.status === 'success'" class="chart-card__title" aria-hidden="true">{{ chartLabel }}</p>
          <AsyncContent
            :status="shown.status"
            :data="shown.data"
            :error="shown.error"
            :empty-title="noRecordTitle"
            empty-description="선택한 지역·품목·기간에 아직 수집되지 않았거나 지원 전입니다. 관측이 없는 날은 0원으로 그리지 않고 비워 둡니다."
            error-title="기간 가격을 불러오지 못했습니다"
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
                />
                <p class="price-source">
                  {{ formatDate(data.request.from) }} ~ {{ formatDate(data.request.to) }} · {{ wording.sourceLine(data) }}
                </p>
              </div>
            </template>
            <template #empty-actions>
              <button type="button" class="button" @click="focusRegions">다른 지역(시) 눌러보기</button>
            </template>
          </AsyncContent>

          <PredictionStatus :view="predictionView" :badge="wording.badge" @retry="ex.retryPrediction" />
          <p v-if="shown.status === 'empty'" class="price-source">{{ wording.sourceLine(shown.data) }}</p>
        </div>
        <PriceTable
          v-if="shown.status === 'success'"
          :points="points"
          :predictions="predictions"
          :currency="currency"
          :caption="`${chartLabel} 일별 값`"
        />
        </div>
      </section>

      <div
        v-if="overview.view.value.status === 'success' && overview.view.value.itemId !== null"
        class="held"
        :class="{ 'is-refreshing': posts.held.value }"
        :aria-busy="posts.view.value.status === 'loading' || posts.held.value ? 'true' : undefined"
      >
        <PostPreviewCards
          :title="`#${posts.view.value.itemName} 관련 글`"
          :state="posts.view.value"
          :link-detail="linkPostDetail"
          :empty-link="{
            to: { path: '/board', query: { itemId: posts.view.value.itemId } },
            label: `#${posts.view.value.itemName} 관련 게시판 글 보러가기 →`,
          }"
          @retry="ex.retryPosts"
        />
      </div>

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
        @select="pickItem"
        @close="closeSheet"
      />
    </div>

    <template v-if="variant === 'home'">
      <slot name="home-between" />
      <!-- 홈 최근 글은 지역·품목과 무관하다 (P-1 size=2) -->
      <PostPreviewCards
        layout="home"
        title="게시판 최근 글"
        more-label="게시판 더보기"
        :state="posts.view.value"
        :link-detail="linkPostDetail"
        @retry="ex.retryPosts"
      />
    </template>
  </div>
</template>
