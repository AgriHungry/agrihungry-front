import { computed, getCurrentScope, onScopeDispose, ref, shallowReactive } from 'vue'
import { DEFAULT_PERIOD, PRICE_PERIODS, addDays, findPeriod, periodRange, todayInSeoul } from './priceFormat.js'
import { isPredictionUnavailable } from './predictionView.js'

/**
 * 홈(B1)·가격(B2) 화면의 지역·품목·기간 선택과 데이터 로딩.
 *
 * 흐름: 지역 목록(I-0) → 지역 선택 → 품목 카탈로그(I-1) + 최신 개요(I-2) → 품목 결정 → 기간 가격(I-3)·예측(I-4)·관련 글(P-1)
 * - 지역이 바뀌면 카탈로그·개요·기간 가격·예측을 함께 다시 불러온다.
 * - 예측(I-4) 조회 범위는 선택한 실측 기간의 시작일부터 오늘 + 그 기간의 일수까지다(1개월 +30일 … 1년 +365일).
 *   그래서 기간을 바꾸면 예측도
 *   다시 조회한다. 예측 서비스가 꺼져 있다고(503 PRICE_API_UNAVAILABLE) 확인되면 기간 변경으로는 다시 묻지 않는다.
 *   선택한 품목이 새 지역 카탈로그에 없으면 첫 품목으로 바꾸고 itemNotice로 알린다.
 * - 빠른 연속 선택: 구역마다 이전 요청을 취소(AbortController)하고, 늦게 도착한 응답은 버린다.
 * - 각 구역 status는 useAsyncData와 같은 'idle' | 'loading' | 'success' | 'empty' | 'error'.
 *
 * @param {ReturnType<import('./priceApi.js').createPriceApi>} api
 * @param {{ initialRegion?: string, initialItemId?: number, initialPeriod?: string,
 *   postsMode?: 'item' | 'recent', today?: string, immediate?: boolean }} [options]
 */
export function usePriceExplorer(api, options = {}) {
  const {
    initialRegion = null,
    initialItemId = null,
    initialPeriod = DEFAULT_PERIOD,
    postsMode = 'item',
    today = todayInSeoul(),
    immediate = true,
  } = options

  const regions = section()
  const overview = section() // { items: Item[] (카탈로그), latest: I-2 응답 }
  const series = section()
  const prediction = section()
  const posts = section()

  const regionCode = ref(null)
  const itemId = ref(null)
  const period = ref(PRICE_PERIODS.some((p) => p.id === initialPeriod) ? initialPeriod : DEFAULT_PERIOD)
  const itemNotice = ref('')
  // 아직 지역 카탈로그에서 확인하지 못한 품목: 주소로 들어온 품목, 또는 품목이 없는 지역을 지나온 직전 선택.
  // 첫 개요 요청이 실패하거나 그 전에 지역을 바꿔도 잃지 않는다. 품목이 정해지면 비운다.
  const pendingItemId = ref(initialItemId)
  let lastItemName = null // 지역이 바뀌어 카탈로그가 교체돼도 안내 문구에 쓸 직전 품목 이름

  const tasks = {
    regions: latestOnly(),
    overview: latestOnly(),
    series: latestOnly(),
    prediction: latestOnly(),
    posts: latestOnly(),
  }

  const catalog = computed(() => overview.data?.items ?? [])
  const selectedItem = computed(() => catalog.value.find((i) => i.itemId === itemId.value) ?? null)
  /** 주소·링크에 남길 품목 (확정된 품목이 없으면 확인을 기다리는 품목) */
  const selectionItemId = computed(() => itemId.value ?? pendingItemId.value)
  const selectedRegion = computed(() => (regions.data ?? []).find((r) => r.regionCode === regionCode.value) ?? null)
  const range = computed(() => periodRange(period.value, today))

  async function loadRegions() {
    const task = tasks.regions.begin()
    setLoading(regions)
    try {
      const list = await api.getRegions({ signal: task.signal })
      if (!task.isCurrent()) return
      const valid = Array.isArray(list) ? list.filter((r) => r && typeof r.regionCode === 'string') : []
      settle(regions, valid, valid.length === 0)
      if (valid.length === 0) {
        tasks.overview.cancel()
        setIdle(overview)
        resetSelectionSections()
        return
      }
      // 다시 불러올 때는 현재 선택을, 처음에는 주소(initial)의 값을 우선한다.
      const has = (code) => valid.some((r) => r.regionCode === code)
      const preferred = has(regionCode.value) ? regionCode.value : has(initialRegion) ? initialRegion : valid[0].regionCode
      selectRegion(preferred)
    } catch (error) {
      if (task.isCurrent()) fail(regions, error)
    }
  }

  /** 지역 변경: 카탈로그·개요 → 품목 결정 → 기간 가격·예측·관련 글 */
  async function selectRegion(code) {
    if (!(regions.data ?? []).some((r) => r.regionCode === code)) return
    regionCode.value = code
    itemNotice.value = ''
    // 하위 구역의 진행 중 요청은 새 지역 결과가 나올 때까지 무효화한다.
    for (const key of ['series', 'prediction']) tasks[key].cancel()
    setIdle(series)
    setIdle(prediction)

    const task = tasks.overview.begin()
    setLoading(overview)
    try {
      const [items, latest] = await Promise.all([
        api.getItems({ region: code, signal: task.signal }),
        api.getLatest({ region: code, signal: task.signal }),
      ])
      if (!task.isCurrent()) return
      const previousItemId = itemId.value
      const previousName = lastItemName
      // 응답 도착 시점의 선택을 기준으로 한다 (호출 시점 값을 붙잡지 않는다)
      const preferred = previousItemId ?? pendingItemId.value
      const list = Array.isArray(items) ? items.filter((i) => i && Number.isInteger(i.itemId)) : []
      settle(overview, { items: list, latest: latest ?? null }, list.length === 0)

      let next = list.find((i) => i.itemId === preferred) ?? null
      if (!next && list.length) {
        next = list[0]
        // 사용자가 고른 품목(또는 주소의 품목)이 이 지역에 없으면 대체 사실을 알린다.
        if (preferred !== null && preferred !== undefined) {
          const regionName = findRegionName(code)
          itemNotice.value = `${regionName}에서는 ${previousName ?? '선택한'} 품목을 제공하지 않아 ${next.name} 품목으로 바꿨습니다.`
        }
      }
      itemId.value = next?.itemId ?? null
      pendingItemId.value = next ? null : preferred
      lastItemName = next?.name ?? lastItemName
      if (itemId.value === null) {
        resetSelectionSections()
        return
      }
      loadSeries()
      loadPrediction()
      if (postsMode === 'item' && (itemId.value !== previousItemId || posts.status === 'idle' || posts.status === 'error')) {
        loadPosts()
      }
    } catch (error) {
      if (task.isCurrent()) fail(overview, error)
    }
  }

  function selectItem(id) {
    const numeric = Number(id)
    // 지역 카탈로그를 불러오는 중에는 이전 지역 카탈로그 기준 선택을 받지 않는다.
    if (overview.status !== 'success') return
    if (!catalog.value.some((i) => i.itemId === numeric) || numeric === itemId.value) return
    itemId.value = numeric
    lastItemName = findName(numeric)
    itemNotice.value = ''
    loadSeries()
    loadPrediction()
    if (postsMode === 'item') loadPosts()
  }

  function selectPeriod(id) {
    if (!PRICE_PERIODS.some((p) => p.id === id) || id === period.value) return
    period.value = id
    if (itemId.value === null) return
    loadSeries()
    if (!(prediction.status === 'error' && isPredictionUnavailable(prediction.error))) loadPrediction()
  }

  async function loadSeries() {
    const task = tasks.series.begin()
    const request = { itemId: itemId.value, region: regionCode.value, ...range.value }
    setLoading(series)
    try {
      const body = await api.getSeries({ ...request, signal: task.signal })
      if (!task.isCurrent()) return
      const prices = Array.isArray(body?.prices) ? body.prices : []
      settle(series, { ...body, prices, request }, !body?.latest && prices.length === 0)
    } catch (error) {
      if (task.isCurrent()) fail(series, error)
    }
  }

  async function loadPrediction() {
    const task = tasks.prediction.begin()
    const request = {
      itemId: itemId.value,
      region: regionCode.value,
      from: range.value.from,
      to: addDays(today, findPeriod(period.value).days),
    }
    setLoading(prediction)
    try {
      const body = await api.getPredictions({ ...request, signal: task.signal })
      if (!task.isCurrent()) return
      const available = body?.available === true && Array.isArray(body.predictions) && body.predictions.length > 0
      settle(prediction, { ...body, available, predictions: available ? body.predictions : [], request }, !available)
    } catch (error) {
      if (task.isCurrent()) fail(prediction, error)
    }
  }

  async function loadPosts() {
    const task = tasks.posts.begin()
    const query = postsMode === 'item' ? { itemId: itemId.value, size: 2 } : { size: 4 } // 홈 최근 글: PC 시안은 4건, 모바일은 앞의 2건만 보인다(CSS)
    setLoading(posts)
    try {
      const page = await api.getPosts({ ...query, signal: task.signal })
      if (!task.isCurrent()) return
      const content = Array.isArray(page?.content) ? page.content.slice(0, query.size) : []
      settle(posts, content, content.length === 0)
    } catch (error) {
      if (task.isCurrent()) fail(posts, error)
    }
  }

  function resetSelectionSections() {
    for (const key of ['series', 'prediction']) tasks[key].cancel()
    setIdle(series)
    setIdle(prediction)
    if (postsMode === 'item') {
      tasks.posts.cancel()
      setIdle(posts)
    }
  }

  function findName(id) {
    return catalog.value.find((i) => i.itemId === id)?.name ?? null
  }
  function findRegionName(code) {
    return (regions.data ?? []).find((r) => r.regionCode === code)?.name ?? code
  }

  function start() {
    loadRegions()
    if (postsMode === 'recent') loadPosts()
  }

  function dispose() {
    for (const task of Object.values(tasks)) task.cancel()
  }
  if (getCurrentScope()) onScopeDispose(dispose)
  if (immediate) start()

  return {
    regions,
    overview,
    series,
    prediction,
    posts,
    regionCode,
    itemId,
    selectionItemId,
    period,
    itemNotice,
    catalog,
    selectedItem,
    selectedRegion,
    range,
    today,
    start,
    dispose,
    selectRegion,
    selectItem,
    selectPeriod,
    retryRegions: loadRegions,
    retryOverview: () => regionCode.value && selectRegion(regionCode.value),
    retrySeries: loadSeries,
    retryPrediction: loadPrediction,
    retryPosts: loadPosts,
  }
}

function section() {
  return shallowReactive({ status: 'idle', data: null, error: null })
}
function setLoading(s) {
  s.status = 'loading'
  s.error = null
}
function setIdle(s) {
  s.status = 'idle'
  s.data = null
  s.error = null
}
function settle(s, data, empty) {
  s.data = data
  s.error = null
  s.status = empty ? 'empty' : 'success'
}
function fail(s, error) {
  s.data = null
  s.error = error
  s.status = 'error'
}

/** 마지막으로 시작한 요청만 유효하게 한다. 새 요청이나 cancel()은 이전 요청을 취소한다. */
function latestOnly() {
  let controller = null
  let id = 0
  return {
    begin() {
      controller?.abort()
      controller = new AbortController()
      const mine = ++id
      return { signal: controller.signal, isCurrent: () => mine === id }
    },
    cancel() {
      controller?.abort()
      controller = null
      id += 1
    },
  }
}

