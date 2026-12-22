import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { accountMenuItems } from '../src/features/account/accountMenu.js'

/**
 * SCRUM-119: 출하 지켜보기 스위치(VITE_SHIPMENT_WATCH)가 꺼지면 경로·진입 버튼이 없고, 켜지면 회원 전용 두 경로와 화면 구성이 그려진다.
 * 라우터·컴포넌트는 Vite SSR로 불러온다. 서버 렌더링에서는 onMounted가 실행되지 않으므로 데이터를 받은 뒤의 흐름은
 * 모델·mock 테스트(watchModel·watchMock)와 컴포넌트 렌더링(props로 데이터를 넣는다)이 맡는다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// 실제 세션 모듈은 BroadcastChannel을 열어 테스트 프로세스가 끝나지 않으므로 대역을 쓴다. 상태는 테스트마다 바꾼다.
const STUB = '\0test-watch-session'
const stubPlugin = {
  name: 'test-watch-session',
  enforce: 'pre',
  resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
  load: (id) =>
    id === STUB
      ? "export const authSession = { getState: () => ({ status: globalThis.__watchTestAuth ?? 'anonymous', busy: null, notice: null }), subscribe: () => () => {} }; export const authInterceptors = () => {}"
      : null,
}

function stubBrowser() {
  const location = { pathname: '/', search: '', hash: '', protocol: 'http:', host: 'localhost', origin: 'http://localhost' }
  const history = { state: null, length: 1, replaceState(state) { this.state = state }, pushState(state) { this.state = state }, go() {} }
  const window = Object.assign(new EventTarget(), { location, history, scrollX: 0, scrollY: 0 })
  const document = Object.assign(new EventTarget(), { querySelector: () => null, createElement: () => ({}), createElementNS: () => ({}), title: '' })
  Object.assign(globalThis, { window, document, location, history })
  return () => {
    for (const key of ['window', 'document', 'location', 'history']) delete globalThis[key]
  }
}

async function withVite(value, run) {
  if (value === undefined) delete process.env.VITE_SHIPMENT_WATCH
  else process.env.VITE_SHIPMENT_WATCH = value
  const vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [stubPlugin],
  })
  try {
    await run(vite)
  } finally {
    await vite.close()
    delete process.env.VITE_SHIPMENT_WATCH
  }
}

async function render(vite, componentPath, { props = {}, path = '/' } = {}) {
  const [{ default: component }, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    vite.ssrLoadModule(componentPath),
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/watch', name: 'watch-groups', component: { render: () => null } },
      { path: '/watch/:groupId', name: 'watch-group', component: { render: () => null } },
      { path: '/:p(.*)*', component: { render: () => null } },
    ],
  })
  await router.push(path)
  const pinia = createPinia()
  try {
    return (await renderToString(createSSRApp(component, props).use(pinia).use(router))).replace(/<!--[^>]*-->/g, '')
  } finally {
    disposePinia(pinia)
  }
}

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
const baseItem = {
  watchItemId: 31,
  item: { itemId: 101, name: '사과', kind: '후지', grade: '상품', unit: '10개' },
  region: { regionCode: '3211', name: '춘천' },
  shipDate: '2026-12-24',
  shipDatePassed: false,
  label: '1차',
  offered: true,
  createdAt: '2026-12-10T10:00:00+09:00',
  updatedAt: '2026-12-10T10:00:00+09:00',
  actual: { status: 'UP', base: { date: '2026-12-09', price: 28000 }, latest: { date: '2026-12-11', price: 30800 }, changeAmount: 2800, changeRate: 10 },
  prediction: { status: 'DISABLED', baseDate: null, targetDate: null, price: null, modelVersion: null },
}

describe('VITE_SHIPMENT_WATCH 스위치와 경로', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => restore())

  for (const [value, enabled] of [
    [undefined, false],
    ['', false],
    ['1', false],
    ['false', false],
    [' TRUE ', true],
  ]) {
    it(`${JSON.stringify(value)} → ${enabled ? '켜짐(목록·상세 등록)' : '꺼짐(두 경로 모두 404)'}`, () =>
      withVite(value, async (vite) => {
        const { env } = await vite.ssrLoadModule('/src/config/env.js')
        assert.equal(env.shipmentWatch, enabled)
        const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
        assert.equal(router.resolve('/watch').name, enabled ? 'watch-groups' : 'not-found')
        assert.equal(router.resolve('/watch/7').name, enabled ? 'watch-group' : 'not-found')
        assert.equal(router.resolve('/watch/7').params.groupId, enabled ? '7' : undefined)
      }))
  }

  it('켜짐: 두 경로 모두 로그인이 필요하고(가드), 번호가 아닌 주소는 404다', () =>
    withVite('true', async (vite) => {
      const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
      assert.equal(router.resolve('/watch').meta.requiresAuth, true)
      assert.equal(router.resolve('/watch/3').meta.requiresAuth, true)
      for (const path of ['/watch/0', '/watch/abc', '/watch/3/items', '/watch/1234567890123456']) assert.equal(router.resolve(path).name, 'not-found', path)
      const { decideRouteAccess } = await vite.ssrLoadModule('/src/auth/routeGuard.js')
      const decision = decideRouteAccess(router.resolve('/watch/3'), { status: 'anonymous' })
      assert.equal(decision.action, 'redirect')
      assert.deepEqual(decision.to, { path: '/login', query: { redirect: '/watch/3' } })
    }))

  it('프로필 메뉴: 켜졌을 때만 "출하 지켜보기"(/watch)가 내 프로필 다음에 있다', () => {
    assert.deepEqual(accountMenuItems().map((i) => i.key), ['profile', 'notifications', 'logout'])
    assert.deepEqual(accountMenuItems({ watch: true }).map((i) => i.key), ['profile', 'watch', 'notifications', 'logout'])
    assert.equal(accountMenuItems({ watch: true })[1].to, '/watch')
    assert.match(read('src/components/account/AccountMenu.vue'), /watch: env\.shipmentWatch/)
  })

  it('가격 화면의 "지켜보기"는 스위치가 켜지고 가격 화면(variant prices)일 때만 만든다(꺼지면 컴포넌트도 요청도 없다)', () => {
    const explorer = read('src/components/price/PriceExplorer.vue')
    assert.match(explorer, /env\.shipmentWatch && props\.variant === 'prices' \? defineAsyncComponent\(\(\) => import\('@\/components\/watch\/WatchPriceButton\.vue'\)\) : null/)
    assert.match(explorer, /<component\s+:is="WatchPriceButton"\s+v-if="watchTarget"/)
  })

  for (const [value, enabled] of [[undefined, false], ['true', true]]) {
    it(`빌드 경계(${enabled ? '켜짐' : '꺼짐'}): 화면 코드는 동적 import로만 들어온다`, () =>
      withVite(value, async (vite) => {
        const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
        const names = router.getRoutes().map((r) => r.name)
        assert.equal(names.includes('watch-groups'), enabled)
        assert.equal(names.includes('watch-group'), enabled)
      }))
  }
})

describe('화면 렌더링 (켜짐)', () => {
  let restore
  before(() => (restore = stubBrowser()))
  after(() => {
    delete globalThis.__watchTestAuth
    restore()
  })

  it('목록 화면: 제목·설명이 있고 처음에는 불러오는 중이다', () =>
    withVite('true', async (vite) => {
      globalThis.__watchTestAuth = 'authenticated'
      const html = await render(vite, '/src/views/watch/WatchGroupsView.vue', { path: '/watch' })
      assert.match(html, /<h1 id="page-title" class="page-title">출하 지켜보기<\/h1>/)
      assert.match(html, /관찰 그룹을 불러오는 중이에요/)
      assert.match(html, /data-page="watch-groups"/)
    }))

  it('항목 카드: 품목·지역·단위·출하일·메모, "소매 시세" 표기, 기준가·최신가·관측일·변화량·변화율', () =>
    withVite('true', async (vite) => {
      const html = await render(vite, '/src/components/watch/WatchItemCard.vue', { props: { item: baseItem, today: '2026-12-10' } })
      // v5.1(SCRUM-133) 카드: 제목은 품목 이름, 둘째 줄에 품종·등급·단위·지역, 올해 날짜는 연도를 빼고, 남은 날은 "N일 남음"
      assert.match(html, /class="watch-item__title">사과<\/h3>/)
      // SCRUM-157: 단위·지역 줄은 모바일은 띄어쓰기, PC는 " · "
      assert.match(html, /<span class="only-narrow">후지 상품 10개 춘천<\/span><span class="only-wide">후지 · 상품 · 10개 · 춘천<\/span>/)
      assert.match(html, /aria-label="사과 · 후지 · 상품 춘천 2026\.12\.24 출하 항목 관리"/)
      assert.match(html, /출하 예정 <strong>12\.24<\/strong>/)
      assert.match(html, /data-testid="ship-countdown">14일 남음</)
      assert.match(html, /data-tone="later" data-testid="ship-dday">D-14</)
      assert.match(html, /메모<span class="only-wide"> ·<\/span> 1차/)
      assert.match(html, /소매 시세 · 실측/)
      assert.match(html, /원\/10개/)
      assert.match(html, /<strong>28,000원<\/strong> <small>12\.09 등록<\/small>/)
      assert.match(html, /<strong>30,800원<\/strong> <small>12\.11 관측<\/small>/)
      // SCRUM-157: 보이는 글자는 "▲ 2,800원", "올랐어요"와 변동률은 읽히기만 한다
      assert.match(html, /2,800원 <span class="visually-hidden">올랐어요<\/span>/)
      assert.match(html, /등록할 때와 비교<span class="visually-hidden">, 변동률 \+10\.0%<\/span>/)
      assert.match(html, /올랐어요/)
      assert.doesNotMatch(html, /현재 제공되지 않는 품목/)
      assert.doesNotMatch(html, EMOJI)
    }))

  it('offered: false면 "현재 제공되지 않는 품목", null이면 아무것도 없다. 지난 출하일은 "출하일 지남"', () =>
    withVite('true', async (vite) => {
      const off = await render(vite, '/src/components/watch/WatchItemCard.vue', { props: { item: { ...baseItem, offered: false }, today: '2026-12-10' } })
      assert.match(off, /data-testid="not-offered">현재 제공되지 않는 품목</)
      const unknown = await render(vite, '/src/components/watch/WatchItemCard.vue', {
        props: { item: { ...baseItem, offered: null, actual: { status: 'UNAVAILABLE', base: null, latest: null, changeAmount: null, changeRate: null } }, today: '2026-12-10' },
      })
      assert.doesNotMatch(unknown, /제공되지 않는/)
      assert.match(unknown, /시세를 지금 볼 수 없음/)
      assert.doesNotMatch(unknown, /기준가/)
      const passed = await render(vite, '/src/components/watch/WatchItemCard.vue', { props: { item: { ...baseItem, shipDate: '2026-12-01', shipDatePassed: true }, today: '2026-12-10' } })
      assert.match(passed, /data-testid="ship-countdown">출하일 지남</)
      assert.match(passed, /watch-item--passed/)
    }))

  it('실측 상태 7종이 카드에서 서로 다른 글자로 보인다', () =>
    withVite('true', async (vite) => {
      const p = { date: '2026-12-09', price: 2100 }
      const actuals = [
        { status: 'UP', base: p, latest: { date: '2026-12-11', price: 2310 }, changeAmount: 210, changeRate: 10 },
        { status: 'DOWN', base: p, latest: { date: '2026-12-11', price: 1890 }, changeAmount: -210, changeRate: -10 },
        { status: 'UNCHANGED', base: p, latest: { date: '2026-12-11', price: 2100 }, changeAmount: 0, changeRate: 0 },
        { status: 'NO_NEW_OBSERVATION', base: p, latest: p, changeAmount: null, changeRate: null },
        { status: 'NO_BASELINE', base: null, latest: p, changeAmount: null, changeRate: null },
        { status: 'NO_PRICE', base: null, latest: null, changeAmount: null, changeRate: null },
        { status: 'UNAVAILABLE', base: null, latest: null, changeAmount: null, changeRate: null },
      ]
      const labels = []
      for (const actual of actuals) {
        const html = await render(vite, '/src/components/watch/WatchActualPanel.vue', { props: { actual, unit: '1kg' } })
        labels.push(html.match(/data-testid="actual-status">([\s\S]*?)<\/p>/)[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
        assert.match(html, new RegExp(`data-status="${actual.status}"`))
      }
      assert.equal(new Set(labels).size, 7, labels.join(' | '))
      assert.ok(labels[3].includes('등록한 뒤 새 관측 없음')) // 눈에는 "-", 읽히는 이름은 이것 (SCRUM-158)
      assert.ok(labels[2].includes('변동 없음'))
    }))

  it('예측은 실측과 따로(예측 표식·점선 영역), AVAILABLE이면 예측가·기준일·대상일, 그 밖에는 상태 문구', () =>
    withVite('true', async (vite) => {
      const ok = await render(vite, '/src/components/watch/WatchPredictionPanel.vue', {
        props: { prediction: { status: 'AVAILABLE', baseDate: '2026-12-09', targetDate: '2026-12-24', price: 2205, modelVersion: 'v1' }, today: '2026-12-10' },
      })
      assert.match(ok, /class="watch-prediction" data-status="AVAILABLE"/)
      // v5.1(SCRUM-133): 점선 테두리 대신 회색 상자에 "출하일 가격 예측"·"참고용"
      assert.match(ok, /출하일 가격 예측/)
      assert.match(ok, /watch-kind--prediction">참고용</)
      assert.match(ok, /<strong>2,205원<\/strong><small>기준일 12\.09<\/small>/)
      // SCRUM-169: 두 문장은 각각 한 줄(블록)이고, 사이에 공백이 있어 이어서 읽힌다
      assert.match(ok, /<span class="watch-prediction__sentence">12\.24 출하일의 예측값이에요\.<\/span> <span class="watch-prediction__sentence">실제 시세와 다를 수 있어요\.<\/span>/)
      assert.match(read('src/styles/watch.css'), /\.watch-prediction__sentence \{\s*display: block;/)
      for (const status of ['DISABLED', 'NOT_SUPPORTED', 'OUT_OF_RANGE', 'NO_DATA']) {
        const html = await render(vite, '/src/components/watch/WatchPredictionPanel.vue', { props: { prediction: { status, baseDate: status.startsWith('NO_D') || status === 'OUT_OF_RANGE' ? '2026-12-09' : null } } })
        assert.doesNotMatch(html, /prediction-price|참고용/, status)
      }
      const css = read('src/styles/watch.css')
      assert.match(css, /\.watch-prediction \{[^}]*background: var\(--color-bg\)/)
    }))

  it('가까운 날짜 예측(SCRUM-152): 제목을 구분하고 참고용·날짜·기준일을 적는다. 없으면 서버 상태 문구', () =>
    withVite('true', async (vite) => {
      const nearest = {
        title: '가까운 날짜 예측가',
        priceText: '1,230원',
        baseDateText: '12.16',
        message: '출하일 12.24에 가장 가까운 12.23 예측이에요. 실제 시세와 다를 수 있어요.',
        outOfRange: true,
        outOfRangeNote: '출하일까지의 예측은 아직 없습니다.',
      }
      const prediction = { status: 'NO_DATA', baseDate: '2026-12-16' }
      const near = await render(vite, '/src/components/watch/WatchPredictionPanel.vue', { props: { prediction, today: '2026-12-17', nearest } })
      assert.match(near, /class="watch-prediction watch-prediction--nearest"/)
      assert.match(near, /가까운 날짜 예측가/)
      assert.doesNotMatch(near, /출하일 가격 예측</, '출하일 당일 예측과 제목이 겹치지 않는다')
      assert.match(near, /watch-kind--prediction">참고용</)
      assert.match(near, /<strong>1,230원<\/strong><small>기준일 12\.16<\/small>/)
      const sentences = [...near.matchAll(/<span class="watch-prediction__sentence">([^<]*)<\/span>/g)].map((m) => m[1])
      assert.deepEqual(sentences, ['출하일 12.24에 가장 가까운 12.23 예측이에요.', '실제 시세와 다를 수 있어요.'])
      assert.match(near.replace(/<[^>]*>/g, ''), /예측이에요\. 실제 시세와/, '문장 사이의 공백')
      assert.match(near, /출하일까지의 예측은 아직 없습니다\./)
      const plain = await render(vite, '/src/components/watch/WatchPredictionPanel.vue', { props: { prediction, today: '2026-12-17', nearest: { ...nearest, outOfRange: false } } })
      assert.doesNotMatch(plain, /아직 없습니다/)
      const none = await render(vite, '/src/components/watch/WatchPredictionPanel.vue', { props: { prediction, today: '2026-12-17' } })
      assert.match(none, /class="watch-prediction" data-status="NO_DATA"/)
      assert.match(none, /출하일 예측값 없음/)
      assert.doesNotMatch(none, /가까운 날짜|참고용/)
    }))

  it('그룹 카드: 이름·작물 수·가까운 출하일·요약, summary가 null이면 요약을 숨긴다', () =>
    withVite('true', async (vite) => {
      const group = { groupId: 7, name: '12월 출하 예정', itemCount: 2, nextShipDate: '2026-12-24', summary: { up: 1, down: 0, unchanged: 0, noNewObservation: 1, noBaseline: 0, noPrice: 0 } }
      const html = await render(vite, '/src/components/watch/WatchGroupCard.vue', { props: { group, today: '2026-12-10' } })
      assert.match(html, /href="\/watch\/7"/)
      assert.match(html, /12월 출하 예정/)
      assert.match(html, /작물 2개/)
      // SCRUM-157: 모바일은 "작물 2개, 가까운 출하 12.24", PC는 " · ", 남은 날은 붙이지 않는다
      assert.match(html, /작물 2개<span class="only-wide"> · <\/span><span class="only-narrow">, <\/span>가까운 출하 12\.24</)
      assert.doesNotMatch(html, /D-14/)
      assert.match(html, /data-testid="group-summary"/)
      assert.match(html, /▲ 올랐어요 1/)
      assert.match(html, /새 관측 없음 1개/)
      assert.doesNotMatch(html, /▼ 내렸어요/)
      const hidden = await render(vite, '/src/components/watch/WatchGroupCard.vue', { props: { group: { ...group, summary: null }, today: '2026-12-10' } })
      assert.doesNotMatch(hidden, /group-summary/)
    }))

  it('가격 화면 "지켜보기": 비로그인은 로그인 화면(redirect=지금 가격 주소)으로 보낸다', () =>
    withVite('true', async (vite) => {
      globalThis.__watchTestAuth = 'anonymous'
      const html = await render(vite, '/src/components/watch/WatchPriceButton.vue', {
        path: '/prices?region=3211&item=4',
        props: { region: { regionCode: '3211', name: '춘천' }, item: baseItem.item },
      })
      assert.match(html, /data-testid="watch-login"/)
      assert.match(html, /href="\/login\?redirect=\/prices\?region=3211%26item=4"/)
      globalThis.__watchTestAuth = 'authenticated'
      const signed = await render(vite, '/src/components/watch/WatchPriceButton.vue', { path: '/prices?region=3211&item=4', props: { region: { regionCode: '3211', name: '춘천' }, item: baseItem.item } })
      assert.match(signed, /data-testid="watch-open"/)
      assert.match(signed, /출하 지켜보기에 담기/)
    }))

  it('가격 화면 시트: 품목·지역을 지금 화면 값으로 채우고, 기존 그룹 또는 새 그룹·출하 예정일(오늘~+365)·메모를 받는다', () =>
    withVite('true', async (vite) => {
      const api = { listGroups: () => new Promise(() => {}) }
      const html = await render(vite, '/src/components/watch/WatchAddFromPriceSheet.vue', {
        props: { api, region: { regionCode: '3211', name: '춘천' }, item: baseItem.item, today: '2026-12-10' },
      })
      assert.match(html, /지켜볼 작물/)
      assert.match(html, /사과 · 후지 · 상품 · 10개 · 춘천/)
      assert.match(html, /담을 그룹/)
      assert.match(html, /내 관찰 그룹을 불러오는 중이에요/)
      assert.match(html, /type="date"[^>]*min="2026-12-10"[^>]*max="2027-12-10"/)
      assert.match(html, /메모 <span class="watch-field__opt">선택<\/span>/)
      assert.match(html, /지켜보기에 담기/)
    }))
})

describe('화면 원문 규칙', () => {
  it('그룹 삭제 확인 창은 항목 수와 다른 그룹에 영향이 없음을 알린다', () => {
    const view = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(view, /이 그룹의 항목 \$\{count\}개도 함께 삭제되며 다른 그룹에는 영향이 없습니다\./)
    assert.match(view, /<ConfirmDialog\s+v-if="confirm === 'deleteGroup' && group"/)
  })
  it('그룹이 없으면(404 WATCH_GROUP_NOT_FOUND) 안내를 남기고 목록으로 간다', () => {
    const view = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(view, /if \(info\.list\) return goList\(info\)/)
    assert.match(view, /router\.replace\(\{ name: 'watch-groups' \}\)/)
  })
  it('저장 중에는 다시 누를 수 없다(busy 검사)', () => {
    for (const file of ['WatchGroupNameSheet', 'WatchItemEditSheet', 'WatchItemAddSheet', 'WatchAddFromPriceSheet']) {
      const src = read(`src/components/watch/${file}.vue`)
      assert.match(src, /if \(busy\.value( \|\| done\.value)?\) return/, file)
      assert.match(src, /:aria-disabled="busy/, file)
    }
    const view = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(view, /async function deleteGroup\(\) \{\n  if \(busy\.value\) return/)
    assert.match(view, /async function removeItem\(\) \{\n  if \(busy\.value \|\| !target\.value\) return/)
  })
  it('입력 중 이탈 확인: 목록·상세·가격 화면 시트 모두', () => {
    for (const file of ['src/views/watch/WatchGroupsView.vue', 'src/views/watch/WatchGroupDetailView.vue', 'src/components/watch/WatchPriceButton.vue']) {
      const src = read(file)
      assert.match(src, /useLeaveConfirm\(/, file)
      assert.match(src, /registerUnsavedInput\(/, file)
    }
  })
  it('작물 추가는 기존 ItemSheet·가격 기준 데이터 저장소를 쓰고, 지역은 v5.1 고르기 칸이다', () => {
    const src = read('src/components/watch/WatchItemAddSheet.vue')
    assert.match(src, /import ItemSheet from '@\/components\/price\/ItemSheet\.vue'/)
    assert.match(src, /<select [^>]*:value="regionCode"[^>]*@change="selectRegion\(\$event\.target\.value\)"/)
    assert.match(src, /usePriceCatalogStore\(\)/)
    assert.match(src, /:close-on-wide="false"/)
  })
  it('화면 문구에 이모지가 없고, 문서가 Figma 미확인을 적는다', () => {
    for (const file of ['WatchGroupsView', 'WatchGroupDetailView']) assert.doesNotMatch(read(`src/views/watch/${file}.vue`), EMOJI, file)
    for (const file of ['WatchActualPanel', 'WatchAddFromPriceSheet', 'WatchGroupCard', 'WatchGroupManageSheet', 'WatchGroupNameSheet', 'WatchItemAddSheet', 'WatchItemCard', 'WatchItemEditSheet', 'WatchItemMenuSheet', 'WatchPredictionPanel', 'WatchPriceButton', 'WatchShipFields']) {
      assert.doesNotMatch(read(`src/components/watch/${file}.vue`), EMOJI, file)
    }
    const doc = read('docs/scrum119-shipment-watch.md')
    assert.match(doc, /Figma 미확인/)
    assert.match(read('.env.example'), /# VITE_SHIPMENT_WATCH=true/)
    assert.match(read('README.md'), /\| `VITE_SHIPMENT_WATCH` \| 비어 있음\(꺼짐\)/)
  })
})
