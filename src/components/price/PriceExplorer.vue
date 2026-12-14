<script setup>
import { computed, defineAsyncComponent, nextTick, ref, useId, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import AiIcon from '@/components/ai/AiIcon.vue'
import AsyncContent from '@/components/common/AsyncContent.vue'
import LoadingState from '@/components/common/LoadingState.vue'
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

const latest = computed(() => ex.overview.data?.latest ?? null)
const latestRows = computed(() =>
  Array.isArray(latest.value?.items) ? latest.value.items.filter((r) => r && Number.isInteger(r.item?.itemId)) : [],
)
// 시안의 제목은 "소매가격"이다. 값 이름을 바꾼 소스(합성 시연)는 그 이름을 그대로 쓴다.
const todayTitle = `오늘의 ${props.source.wording ? wording.price : '소매가격'}`
const noRecordTitle = props.source.wording
  ? `최근 기록된 ${wording.price} 값이 없어요`
  : '최근 기록된 소매가격이 없어요'
const periodLabel = computed(() => findPeriod(ex.period.value).label)
const regionName = computed(() => ex.selectedRegion.value?.name ?? '')
// 기간 가격 응답이 현재 선택(지역·품목)의 것일 때만 그 단위·통화를 쓴다 (다른 품목 응답과 섞이지 않게).
const currentSeries = computed(() => {
  const d = ex.series.data
  return d && d.request?.itemId === ex.itemId.value && d.request?.region === ex.regionCode.value ? d : null
})
const currency = computed(() => currentSeries.value?.currency ?? latest.value?.currency ?? 'KRW')
const points = computed(() => toChartPoints(currentSeries.value?.prices))
const predictionView = computed(() =>
  describePrediction(ex.prediction, { series: currentSeries.value, seriesStatus: ex.series.status, today: ex.today }),
)
const predictions = computed(() => predictionView.value.points)
const unit = computed(() => currentSeries.value?.unit ?? ex.selectedItem.value?.unit ?? '')
const chartLabel = computed(
  () => `${regionName.value} ${ex.selectedItem.value?.name ?? ''} ${wording.price} (원/${unit.value})`,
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
const homeExpanded = ref(false)
const homeViews = computed(() => (homeExpanded.value ? latestViews.value : latestViews.value.slice(0, HOME_VISIBLE_COUNT)))
const homeHiddenCount = computed(() => Math.max(0, latestViews.value.length - HOME_VISIBLE_COUNT))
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
/** 홈의 가격 줄 이름: 카탈로그의 종류·등급에 이 가격의 단위를 붙인다. */
function rowLabel(row) {
  const item = ex.catalog.value.find((i) => i.itemId === row.item.itemId) ?? row.item
  return itemLabel({ ...item, unit: row.unit })
}
const selectedLabel = computed(() => (ex.selectedItem.value ? itemLabel(ex.selectedItem.value) : ''))
const summaryTarget = computed(() => [regionName.value, selectedLabel.value].filter(Boolean).join(' · '))

// SCRUM-109: 보고 있는 지역·품목으로 맞춘 예시 질문과 함께 AI 도우미를 연다.
const router = env.aiChat ? useRouter() : null
const canAsk = computed(() => env.aiChat && Boolean(regionName.value) && ex.selectedItem.value !== null)

// SCRUM-119: 보고 있는 지역·품목을 출하 관찰 그룹에 담는 "지켜보기". 스위치(VITE_SHIPMENT_WATCH)가 꺼지면 컴포넌트를 만들지 않는다.
const WatchPriceButton =
  env.shipmentWatch && props.variant === 'prices' ? defineAsyncComponent(() => import('@/components/watch/WatchPriceButton.vue')) : null
const watchTarget = computed(() =>
  WatchPriceButton && ex.selectedRegion.value && ex.selectedItem.value
    ? { region: { regionCode: ex.regionCode.value, name: regionName.value }, item: ex.selectedItem.value }
    : null,
)
function askAboutPrice() {
  openAi(router, {
    context: { regionCode: ex.regionCode.value, regionName: regionName.value, itemName: ex.selectedItem.value.name },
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
  () => ex.overview.status,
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

    <!-- 지역 목록 -->
    <div v-if="ex.regions.status === 'loading' || ex.regions.status === 'idle'" class="panel">
      <LoadingState message="지역 목록을 불러오는 중입니다…" />
    </div>
    <div v-else-if="ex.regions.status !== 'success'" class="panel async-region" tabindex="-1">
      <ApiErrorState v-if="isApiError(ex.regions.error)" :error="ex.regions.error" @retry="ex.retryRegions" />
      <ErrorState
        v-else-if="ex.regions.status === 'error'"
        title="지역 목록을 불러오지 못했습니다"
        @retry="ex.retryRegions"
      />
      <div v-else class="state state--empty" role="status"><p class="state-title">지원하는 지역이 아직 없습니다.</p></div>
    </div>

    <!-- 홈(B1): 지역 칩과 품목별 최신 가격 한 카드. 차트·표는 두지 않는다. -->
    <div v-else-if="variant === 'home'" class="price-main">
      <section class="price-section home-prices" aria-labelledby="latest-title">
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ todayTitle }}</h2>
          <RouterLink :to="pricesLink">자세히 보기 →</RouterLink>
        </div>
        <div class="price-controls">
          <RegionPicker :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
        </div>
        <AsyncContent
          :status="ex.overview.status"
          :data="ex.overview.data"
          :error="ex.overview.error"
          loading-message="최신 가격을 불러오는 중입니다…"
          empty-title="이 지역에서 제공하는 품목이 없습니다"
          error-title="최신 가격을 불러오지 못했습니다"
          @retry="ex.retryOverview"
        >
          <template #default>
            <div v-if="!latestRows.length" class="state state--empty" role="status">
              <p class="state-message">이 지역은 아직 수집된 가격이 없습니다.</p>
            </div>
            <ul v-else :id="ids.homeList" class="latest-list">
              <li v-for="{ row, change } in homeViews" :key="row.item.itemId">
                <RouterLink :to="pricesLinkFor(row.item.itemId)" class="latest-row">
                  <span class="latest-row__name">{{ rowLabel(row) }}</span>
                  <span class="latest-row__price">
                    <template v-if="isPriceValue(row.price)">
                      <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
                      {{ formatPrice(row.price, latest.currency) }}
                    </template>
                    <span v-else class="status-badge">{{ statusLabel(row.status) }} · 값 없음</span>
                  </span>
                  <small class="latest-row__basis muted">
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
            <p class="price-source">
              <template v-if="latest?.baseDate">기준일 {{ formatDate(latest.baseDate) }} · </template>
              {{ wording.sourceLine(latest) }}
            </p>
          </template>
        </AsyncContent>
      </section>
    </div>

    <div v-else class="price-main">
      <div ref="controls" class="price-controls panel">
        <!-- 767px 이하의 품목 줄. 768px 이상은 아래 select를 쓴다(base.css). -->
        <div class="item-row">
          <p class="item-row__name">
            <span class="visually-hidden">선택한 품목: </span>
            {{ selectedLabel || (ex.overview.status === 'loading' ? '불러오는 중…' : '선택할 품목 없음') }}
          </p>
          <button
            v-if="ex.overview.status === 'success' && ex.catalog.value.length > 1"
            ref="changeButton"
            type="button"
            class="item-row__change"
            aria-haspopup="dialog"
            @click="sheetOpen = true"
          >
            <span class="visually-hidden">품목 </span>바꾸기 <span aria-hidden="true">▼</span>
          </button>
        </div>
        <RegionPicker :regions="ex.regions.data" :selected="ex.regionCode.value" @select="ex.selectRegion" />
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
              {{ ex.overview.status === 'loading' ? '불러오는 중…' : '선택할 품목 없음' }}
            </option>
            <option v-for="item in ex.catalog.value" :key="item.itemId" :value="item.itemId">
              {{ itemLabel(item) }}
            </option>
          </select>
        </div>
        <p v-if="ex.itemNotice.value" class="price-note price-note--warn" role="status">{{ ex.itemNotice.value }}</p>
      </div>

      <!-- 최신 가격 (I-2). 성공하면(is-listed) 767px 이하에서는 숨긴다: 선택 품목 값은 요약 줄에, 다른 품목 값은 시트에 있다. -->
      <section
        class="price-section latest-section"
        :class="{ 'is-listed': ex.overview.status === 'success' }"
        aria-labelledby="latest-title"
      >
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ regionName }} 최신 {{ wording.price }}</h2>
        </div>
        <AsyncContent
          :status="ex.overview.status"
          :data="ex.overview.data"
          :error="ex.overview.error"
          loading-message="최신 가격을 불러오는 중입니다…"
          empty-title="이 지역에서 제공하는 품목이 없습니다"
          error-title="최신 가격을 불러오지 못했습니다"
          @retry="retryOverview"
        >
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
                  :class="{ 'is-selected': row.item.itemId === ex.itemId.value }"
                  :aria-pressed="row.item.itemId === ex.itemId.value ? 'true' : 'false'"
                  @click="ex.selectItem(row.item.itemId)"
                >
                  <span class="latest-row__name">
                    <span>{{ row.item.name }} <small class="muted">{{ row.unit }}</small></span>
                    <span v-if="row.item.itemId === ex.itemId.value" class="latest-row__pick">✓ 선택됨</span>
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
      </section>

      <!-- 기간 가격 (I-3) + 예측 (I-4) -->
      <section v-if="ex.overview.status === 'success'" class="price-section price-series" aria-labelledby="series-title">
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
        <div v-if="ex.series.status === 'success'" class="price-summary">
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
        <div class="chart-card" :class="{ 'chart-card--empty': ex.series.status === 'empty' }">
          <!-- 767px 이하의 보이는 카드 제목. 읽히는 제목은 위의 h2다. -->
          <p v-if="ex.series.status === 'success'" class="chart-card__title" aria-hidden="true">{{ chartLabel }}</p>
          <AsyncContent
            :status="ex.series.status"
            :data="ex.series.data"
            :error="ex.series.error"
            loading-message="기간 가격을 불러오는 중입니다…"
            :empty-title="noRecordTitle"
            empty-description="선택한 지역·품목·기간에 아직 수집되지 않았거나 지원 전입니다. 관측이 없는 날은 0원으로 그리지 않고 비워 둡니다."
            error-title="기간 가격을 불러오지 못했습니다"
            @retry="ex.retrySeries"
          >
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
          <p v-if="ex.series.status === 'empty'" class="price-source">{{ wording.sourceLine(ex.series.data) }}</p>
        </div>
        <PriceTable
          v-if="ex.series.status === 'success'"
          :points="points"
          :predictions="predictions"
          :currency="currency"
          :caption="`${chartLabel} 일별 값`"
        />
      </section>

      <PostPreviewCards
        v-if="ex.overview.status === 'success' && ex.itemId.value !== null"
        :title="`#${ex.selectedItem.value?.name ?? ''} 관련 글`"
        :state="ex.posts"
        :link-detail="linkPostDetail"
        :empty-link="{
          to: { path: '/board', query: { itemId: ex.itemId.value } },
          label: `#${ex.selectedItem.value?.name ?? ''} 관련 게시판 글 보러가기 →`,
        }"
        @retry="ex.retryPosts"
      />

      <ItemSheet
        v-if="sheetOpen"
        :items="ex.catalog.value"
        :selected-id="ex.itemId.value"
        :rows="latestRows"
        :currency="latest?.currency"
        :region-name="regionName"
        :price-word="wording.price"
        :badge="wording.badge"
        :item-label="itemLabel"
        @select="pickItem"
        @close="closeSheet"
      />
    </div>

    <!-- 홈 최근 글은 지역·품목과 무관하다 (P-1 size=2) -->
    <PostPreviewCards
      v-if="variant === 'home'"
      title="게시판 최근 글"
      more-label="게시판 더보기 →"
      :state="ex.posts"
      :link-detail="linkPostDetail"
      @retry="ex.retryPosts"
    />
  </div>
</template>
