<script setup>
import { computed, useId, watch } from 'vue'
import { RouterLink } from 'vue-router'
import AsyncContent from '@/components/common/AsyncContent.vue'
import LoadingState from '@/components/common/LoadingState.vue'
import ErrorState from '@/components/common/ErrorState.vue'
import ApiErrorState from '@/components/common/ApiErrorState.vue'
import { isApiError } from '@/api/ApiError'
import {
  DEFAULT_PRICE_WORDING,
  PRICE_PERIODS,
  formatChange,
  formatDate,
  formatPrice,
  isPriceValue,
  statusLabel,
  toChartPoints,
} from '@/features/prices/priceFormat'
import { usePriceExplorer } from '@/features/prices/usePriceExplorer'
import PostPreviewCards from './PostPreviewCards.vue'
import PriceChart from './PriceChart.vue'
import PriceTable from './PriceTable.vue'

/**
 * B1 홈·B2 가격 공통 가격 영역: 지역·품목·기간 선택, 최신 가격, 기간 차트, 예측 상태, 관련 글 2개.
 * variant 'home'은 최근 글(P-1 size=2), 'prices'는 선택 품목 관련 글(P-1 itemId, size=2).
 */
const props = defineProps({
  source: { type: Object, required: true },
  variant: { type: String, default: 'prices' },
  initial: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['selection'])

const ids = { region: useId(), item: useId(), period: useId() }
// 값 이름·출처 표기. 합성 시연 소스(SCRUM-77)만 바꾼다. source가 바뀌면 key로 다시 만들어진다.
const wording = props.source.wording ?? DEFAULT_PRICE_WORDING
// 개발 mock의 표본 글만 상세 화면이 없다. 나머지 소스의 글은 BE에서 온다.
const linkPostDetail = props.source.kind !== 'mock'
const ex = usePriceExplorer(props.source.api, {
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
const regionName = computed(() => ex.selectedRegion.value?.name ?? '')
// 기간 가격 응답이 현재 선택(지역·품목)의 것일 때만 그 단위·통화를 쓴다 (다른 품목 응답과 섞이지 않게).
const currentSeries = computed(() => {
  const d = ex.series.data
  return d && d.request?.itemId === ex.itemId.value && d.request?.region === ex.regionCode.value ? d : null
})
const currency = computed(() => currentSeries.value?.currency ?? latest.value?.currency ?? 'KRW')
const points = computed(() => toChartPoints(currentSeries.value?.prices))
const predictions = computed(() =>
  ex.prediction.status === 'success' ? [...ex.prediction.data.predictions].sort((a, b) => (a.date < b.date ? -1 : 1)) : [],
)
const unit = computed(() => currentSeries.value?.unit ?? ex.selectedItem.value?.unit ?? '')
const chartLabel = computed(
  () => `${regionName.value} ${ex.selectedItem.value?.name ?? ''} ${wording.price} (원/${unit.value})`,
)
const seriesLatest = computed(() => currentSeries.value?.latest ?? null)
const itemLabel = (item) =>
  [item.name, item.kind !== item.name ? item.kind : null, item.grade, item.unit].filter(Boolean).join(' · ')
const pricesLink = computed(() => ({
  path: '/prices',
  query: { region: ex.regionCode.value ?? undefined, item: ex.selectionItemId.value ?? undefined },
}))
</script>

<template>
  <div class="price-explorer">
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
      <p v-else class="state state-title" role="status">지원하는 지역이 아직 없습니다.</p>
    </div>

    <template v-else>
      <div class="price-controls panel">
        <div class="field">
          <label :for="ids.region">지역</label>
          <select
            :id="ids.region"
            class="input"
            :value="ex.regionCode.value"
            @change="ex.selectRegion($event.target.value)"
          >
            <option v-for="r in ex.regions.data" :key="r.regionCode" :value="r.regionCode">{{ r.name }}</option>
          </select>
        </div>
        <div class="field">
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

      <!-- 최신 가격 (I-2) -->
      <section class="price-section" aria-labelledby="latest-title">
        <div class="price-section__head">
          <h2 id="latest-title" class="section-title">{{ regionName }} 최신 {{ wording.price }}</h2>
          <RouterLink v-if="variant === 'home'" :to="pricesLink">가격 자세히 보기</RouterLink>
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
            <p class="price-source">
              <template v-if="latest?.baseDate">기준일 {{ formatDate(latest.baseDate) }} · </template>
              {{ wording.sourceLine(latest) }}
            </p>
            <p v-if="!latestRows.length" class="state-message" role="status">
              이 지역은 아직 수집된 가격이 없습니다.
            </p>
            <ul v-else class="latest-list">
              <li v-for="row in latestRows" :key="row.item.itemId">
                <button
                  type="button"
                  class="latest-row"
                  :class="{ 'is-selected': row.item.itemId === ex.itemId.value }"
                  :aria-pressed="row.item.itemId === ex.itemId.value ? 'true' : 'false'"
                  @click="ex.selectItem(row.item.itemId)"
                >
                  <span class="latest-row__name">
                    {{ row.item.name }} <small class="muted">{{ row.unit }}</small>
                  </span>
                  <span class="latest-row__price">
                    <template v-if="isPriceValue(row.price)">
                      <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
                      {{ formatPrice(row.price, latest.currency) }}
                    </template>
                    <span v-else class="status-badge">{{ statusLabel(row.status) }} · 값 없음</span>
                  </span>
                  <span
                    class="latest-row__change"
                    :data-direction="formatChange(row.changeAmount, row.changeRate, latest.currency).direction"
                  >
                    {{ formatChange(row.changeAmount, row.changeRate, latest.currency).text }}
                    <small v-if="row.comparisonDate" class="muted">vs {{ formatDate(row.comparisonDate) }}</small>
                  </span>
                </button>
              </li>
            </ul>
          </template>
        </AsyncContent>
      </section>

      <!-- 기간 가격 (I-3) + 예측 (I-4) -->
      <section v-if="ex.overview.status === 'success'" class="price-section" aria-labelledby="series-title">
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
        <AsyncContent
          :status="ex.series.status"
          :data="ex.series.data"
          :error="ex.series.error"
          loading-message="기간 가격을 불러오는 중입니다…"
          empty-title="이 기간에 확인된 가격이 없습니다"
          empty-description="아직 수집되지 않았거나 지원 전인 품목·지역입니다."
          error-title="기간 가격을 불러오지 못했습니다"
          @retry="ex.retrySeries"
        >
          <template #default="{ data }">
            <p v-if="variant === 'prices'" class="price-summary">
              <span class="price-summary__label">최근 {{ wording.observed }} ({{ formatDate(seriesLatest?.date) }})</span>
              <span v-if="wording.badge" class="status-badge">{{ wording.badge }}</span>
              <strong class="price-summary__value">
                {{ isPriceValue(seriesLatest?.price) ? formatPrice(seriesLatest.price, currency) : `값 없음 · ${statusLabel(seriesLatest?.status)}` }}
              </strong>
              <span class="muted">/ {{ unit }} · {{ formatChange(seriesLatest?.changeAmount, seriesLatest?.changeRate, currency).text }}</span>
            </p>
            <PriceChart
              :points="points"
              :predictions="predictions"
              :currency="currency"
              :unit="unit"
              :label="chartLabel"
              :observed-label="wording.observed"
            />
            <p class="price-source">
              {{ formatDate(data.request.from) }} ~ {{ formatDate(data.request.to) }} · {{ wording.sourceLine(data) }}
            </p>
            <PriceTable :points="points" :predictions="predictions" :currency="currency" :caption="`${chartLabel} 일별 값`" />
          </template>
        </AsyncContent>

        <div class="prediction-state" aria-live="polite">
          <p v-if="ex.prediction.status === 'loading'" class="muted">예측 정보를 확인하는 중입니다…</p>
          <p v-else-if="ex.prediction.status === 'empty'" class="price-note">
            <strong>예측 정보 없음</strong> — 이 품목·지역의 가격 예측은 아직 제공되지 않습니다.
          </p>
          <p v-else-if="ex.prediction.status === 'error'" class="price-note">
            예측 정보를 확인하지 못했습니다.
            <button type="button" class="button button--secondary button--small" @click="ex.retryPrediction">다시 확인</button>
          </p>
          <p v-else-if="ex.prediction.status === 'success'" class="price-note">
            예측(점선): {{ formatDate(ex.prediction.data.predictions[0]?.date) }} ~
            {{ formatDate(ex.prediction.data.predictions.at(-1)?.date) }} · 모델 {{ ex.prediction.data.modelVersion ?? '미상' }}
            · 신뢰구간은 검증 전이라 표시하지 않습니다.
          </p>
        </div>
      </section>

      <PostPreviewCards
        v-if="variant === 'prices' && ex.overview.status === 'success' && ex.itemId.value !== null"
        :title="`#${ex.selectedItem.value?.name ?? ''} 관련 글`"
        :state="ex.posts"
        :link-detail="linkPostDetail"
        @retry="ex.retryPosts"
      />
    </template>

    <!-- 홈 최근 글은 지역·품목과 무관하다 (P-1 size=2) -->
    <PostPreviewCards
      v-if="variant === 'home'"
      title="커뮤니티 최근 글"
      :state="ex.posts"
      :link-detail="linkPostDetail"
      @retry="ex.retryPosts"
    />
  </div>
</template>
