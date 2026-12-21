import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-99: 가격·홈의 시안 v2 모바일 배치(B1~B4). 값은 전부 합성이다.
 * 실제 SFC를 DOM 없는 렌더러에 그린다. 767px 이하의 보임·숨김은 CSS 원문을 확인하고,
 * 실제 위치·모달 동작(inert, ::backdrop)은 브라우저로 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const mobileRules = () => read('src/styles/base.css').match(/@media \(max-width: 767px\) \{[\s\S]*?\n\}/g).join('\n')

let vite
let Vue
let components
let cleanup = []

/* ---- 기록용 DOM ---- */
const matches = (node, selector) => {
  const [, tag, name, attr, value] = selector.match(/^([a-z0-9]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/)
  if (tag && node.tag !== tag) return false
  if (name && !String(node.props.class ?? '').split(' ').includes(name)) return false
  return !attr || node.props[attr] === value
}
const findAll = (node, check) => [...(check(node) ? [node] : []), ...node.children.flatMap((child) => findAll(child, check))]
const textOf = (node) => (node.tag === '#comment' ? '' : node.text + node.children.map(textOf).join(''))
const squash = (node) => textOf(node).replace(/\s+/g, ' ').trim()

function element(tag) {
  const node = {
    __v_skip: true, // 실제 DOM 요소처럼 ref가 감싸지 않게 한다
    tag,
    props: {},
    children: [],
    parent: null,
    text: '',
    open: false,
    get isConnected() {
      let at = node
      while (at.parent) at = at.parent
      return at.tag === 'root' || at.tag === 'body'
    },
    focus: () => (globalThis.document.activeElement = node),
    contains: (other) => findAll(node, (n) => n === other).length > 0,
    showModal: () => (node.open = true),
    close: () => (node.open = false),
    querySelectorAll: (selector) => node.children.flatMap((child) => findAll(child, (n) => matches(n, selector))),
    querySelector: (selector) => node.querySelectorAll(selector)[0] ?? null,
  }
  return node
}
const detach = (child) => {
  const siblings = child.parent?.children
  if (siblings) siblings.splice(siblings.indexOf(child), 1)
  child.parent = null
}
const nodeOps = {
  createElement: element,
  createText: (text) => ({ ...element('#text'), text }),
  createComment: () => element('#comment'),
  insert(child, parent, anchor = null) {
    detach(child)
    child.parent = parent
    const at = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(at === -1 ? parent.children.length : at, 0, child)
  },
  remove: detach,
  patchProp: (el, key, _prev, next) => (el.props[key] = next),
  setText: (node, text) => (node.text = text),
  setElementText(el, text) {
    el.children = []
    el.text = text
  },
  querySelector: (selector) => (selector === 'body' ? globalThis.document.body : null),
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
}

/** SSR로 불러온 SFC에 클라이언트 렌더 함수를 붙인다. */
async function clientComponent(rel) {
  const [{ compile }, { parse }, { default: Component }] = await Promise.all([
    import('@vue/compiler-dom'),
    import('@vue/compiler-sfc'),
    vite.ssrLoadModule(`/${rel}`),
  ])
  const { code } = compile(parse(read(rel)).descriptor.template.content, { mode: 'function', hoistStatic: false })
  const compiled = new Function('Vue', code)(Vue)
  const render = (ctx, cache) => {
    const lookup = (key) =>
      key.startsWith('$') ? ctx : key in ctx.$.setupState ? ctx.$.setupState : key in ctx.$props ? ctx.$props : null
    const scope = new Proxy({}, {
      has: (_, key) => typeof key === 'string' && lookup(key) !== null,
      get: (_, key) => (typeof key === 'string' ? lookup(key)?.[key] : undefined),
      set: (_, key, value) => ((ctx.$.setupState[key] = value), true),
    })
    return compiled(scope, cache)
  }
  return { ...Component, ssrRender: undefined, render }
}

before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
  })
  Vue = await import('vue')
  const files = {
    ApiErrorState: 'src/components/common/ApiErrorState.vue',
    AsyncContent: 'src/components/common/AsyncContent.vue',
    EmptyState: 'src/components/common/EmptyState.vue',
    ErrorState: 'src/components/common/ErrorState.vue',
    LoadingState: 'src/components/common/LoadingState.vue',
    SkeletonBlock: 'src/components/common/SkeletonBlock.vue',
    ItemSheet: 'src/components/price/ItemSheet.vue',
    PostPreviewCards: 'src/components/price/PostPreviewCards.vue',
    PredictionStatus: 'src/components/price/PredictionStatus.vue',
    PriceLatestSummary: 'src/components/price/PriceLatestSummary.vue',
    PriceTable: 'src/components/price/PriceTable.vue',
    RegionPicker: 'src/components/price/RegionPicker.vue',
    RegionSheet: 'src/components/price/RegionSheet.vue',
    PriceExplorer: 'src/components/price/PriceExplorer.vue',
  }
  components = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, rel]) => [name, await clientComponent(rel)])))
})
after(() => vite?.close())
afterEach(() => {
  for (const done of cleanup) done()
  cleanup = []
  delete globalThis.document
  delete globalThis.matchMedia
})

/* ---- 합성 데이터 ---- */
const META = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW', collectedAt: null }
const REGIONS = [{ regionCode: 'A', name: '가시' }, { regionCode: 'B', name: '나시' }]
const ITEMS = [
  { itemId: 1, name: '품목하나', kind: '품목하나', grade: '상품', unit: '1kg' },
  { itemId: 2, name: '품목둘', kind: '품목둘', grade: '상품', unit: '10개' },
  { itemId: 3, name: '품목셋', kind: '품목셋', grade: '상품', unit: '1개' },
]
const latestRow = (item, price) => ({
  item: { itemId: item.itemId, name: item.name },
  unit: item.unit,
  date: '2026-11-27',
  price,
  status: 'TRADED',
  comparisonDate: '2026-11-25',
  changeAmount: -60,
  changeRate: -2.4,
})
const POST = {
  postId: 11,
  category: 'PEST',
  item: { itemId: 1, name: '품목하나' },
  title: '합성 글',
  excerpt: '합성 본문',
  thumbnailUrl: '/x.jpg',
  author: { nickname: '합성회원' },
  createdAt: '2026-11-27T00:00:00Z',
  viewCount: 34,
  likeCount: 5,
  commentCount: 3,
}

function fakeSource({ items = ITEMS, record = true, posts = [], rowCount = 2 } = {}) {
  const requests = []
  // 기본: 세 번째 품목은 최신 가격 줄이 없다
  const rows = record ? items.slice(0, rowCount).map((item, i) => latestRow(item, 2490 + i * 1000)) : []
  const api = {
    getRegions: async () => REGIONS,
    getItems: async () => items,
    getLatest: async () => ({ ...META, region: 'A', baseDate: record ? '2026-11-27' : null, items: rows }),
    getSeries: async ({ itemId }) => {
      requests.push(itemId)
      const price = itemId === 2 ? 3490 : 2490
      return record
        ? { ...META, prices: [{ date: '2026-11-27', price, status: 'TRADED' }], latest: latestRow(items[0], price) }
        : { ...META, prices: [], latest: null }
    },
    getPredictions: async () => ({ available: false, predictions: [] }),
    getPosts: async () => ({ content: posts }),
  }
  return { source: { kind: 'live', api, notice: '합성 안내', scenario: null }, requests }
}

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await Vue.nextTick()
  }
}

async function mount({ variant = 'prices', custom = null, wide = false, ...data } = {}) {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const { source, requests } = custom ?? fakeSource(data)
  const host = element('root')
  const body = element('body')
  globalThis.document = { activeElement: body, body, documentElement: { style: { overflow: '' } } }
  const media = { matches: wide, listeners: new Set() }
  globalThis.matchMedia = () => ({
    matches: media.matches,
    addEventListener: (_, fn) => media.listeners.add(fn),
    removeEventListener: (_, fn) => media.listeners.delete(fn),
  })
  const blank = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/board/posts/:postId', name: 'post-detail', component: blank },
      { path: '/:p(.*)*', component: blank },
    ],
  })
  await router.push('/')
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(components.PriceExplorer, { source, variant }) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  for (const [name, component] of Object.entries(components)) app.component(name, component)
  app.component('PriceChart', { render: () => Vue.h('figure', { class: 'price-chart' }) })
  app.provide(Symbol.for('v-scx'), {})
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.mount(host)
  cleanup.push(() => {
    app.unmount()
    disposePinia(pinia)
  })
  await settle()
  assert.deepEqual(errors, [])

  // body로 옮겨 그리는 창(Teleport)도 화면의 일부로 찾는다
  const all = (selector) => [...host.querySelectorAll(selector), ...body.querySelectorAll(selector)]
  const one = (selector) => host.querySelector(selector) ?? body.querySelector(selector)
  const event = (target, extra = {}) => {
    const e = { target, currentTarget: target, defaultPrevented: false, preventDefault() { e.defaultPrevented = true }, stopPropagation() {}, ...extra }
    return e
  }
  const fire = async (node, handler, extra) => {
    const e = event(node, extra)
    for (const fn of [node.props[handler]].flat()) fn(e)
    await settle()
    return e
  }
  const click = async (node) => {
    node.focus()
    await fire(node, 'onClick')
  }
  return { host, errors, requests, media, router, all, one, fire, click, focused: () => globalThis.document.activeElement }
}

describe('품목 선택 시트 (B3)', () => {
  const open = async (data) => {
    const view = await mount(data)
    const change = view.one('.item-row__change')
    assert.ok(view.one('dialog') === null)
    await view.click(change)
    return { view, change, dialog: view.one('dialog') }
  }

  it('"바꾸기"가 이름 있는 모달 대화상자를 열고, 선택한 품목에 초점을 두며 뒤 스크롤을 잠근다', async () => {
    const { view, change, dialog } = await open()
    assert.equal(change.props['aria-haspopup'], 'dialog')
    assert.equal(dialog.open, true, 'showModal')
    assert.equal(dialog.props.role, 'dialog')
    assert.equal(dialog.props['aria-modal'], 'true')
    const title = dialog.querySelector('h2')
    assert.equal(dialog.props['aria-labelledby'], title.props.id)
    assert.equal(squash(title), '품목 선택 (3종)')
    assert.equal(globalThis.document.documentElement.style.overflow, 'hidden')

    const options = dialog.querySelectorAll('button.item-option')
    assert.ok(view.focused() === options[0])
    assert.equal(options[0].props['aria-current'], 'true')
    assert.match(squash(options[0]), /^품목하나 · 1kg ?선택됨$/)
    assert.match(squash(options[1]), /^품목둘 · 10개$/)
    // 최신 가격 응답에 줄이 없는 품목은 흐리게 두고 값을 만들지 않는다(고를 수는 있다)
    assert.match(squash(options[2]), /^품목셋 · 1개 ?이 지역 자료 없음$/)
    assert.ok(matches(options[2], '.is-missing') && !matches(options[1], '.is-missing'))
  })

  it('Tab은 처음과 끝을 이어 시트 안에 머문다', async () => {
    const { view, dialog } = await open()
    const close = dialog.querySelector('.item-sheet__close')
    const last = dialog.querySelectorAll('button.item-option').at(-1)
    const tab = (target, shiftKey = false) => view.fire(dialog, 'onKeydown', { key: 'Tab', target, shiftKey })

    last.focus()
    assert.equal((await tab(last)).defaultPrevented, true)
    assert.ok(view.focused() === close)
    assert.equal((await tab(close, true)).defaultPrevented, true)
    assert.ok(view.focused() === last)
    // 가운데에서는 브라우저 기본 이동을 그대로 둔다
    const middle = dialog.querySelectorAll('button.item-option')[1]
    assert.equal((await tab(middle)).defaultPrevented, false)
  })

  it('"닫기"·Esc(cancel 포함)·바깥 누름으로 닫히고 "바꾸기"로 초점이 돌아온다', async () => {
    const ways = {
      닫기: (view, dialog) => view.click(dialog.querySelector('.item-sheet__close')),
      Esc: (view, dialog) => view.fire(dialog, 'onKeydown', { key: 'Escape' }),
      cancel: (view, dialog) => view.fire(dialog, 'onCancel'),
      바깥: (view, dialog) => view.fire(dialog, 'onClick'),
    }
    for (const [name, close] of Object.entries(ways)) {
      const { view, change, dialog } = await open()
      await close(view, dialog)
      assert.ok(view.one('dialog') === null, name)
      assert.equal(dialog.open, false, name)
      assert.ok(view.focused() === change, name)
      assert.equal(globalThis.document.documentElement.style.overflow, '', name)
    }
  })

  it('시트 안쪽을 누른 것은 바깥 누름이 아니다', async () => {
    const { view, dialog } = await open()
    await view.fire(dialog, 'onClick', { target: dialog.querySelector('.item-sheet__body') })
    assert.ok(view.one('dialog') === dialog)
  })

  it('품목을 고르면 그 품목을 불러오고 닫히며 "바꾸기"로 초점이 돌아온다', async () => {
    const { view, change, dialog } = await open()
    await view.click(dialog.querySelectorAll('button.item-option')[1])
    assert.ok(view.one('dialog') === null)
    assert.ok(view.focused() === change)
    assert.deepEqual(view.requests, [1, 2])
    assert.match(squash(view.one('.item-row__name')), /품목둘 · 10개/)
    assert.match(squash(view.one('.price-latest')), /3,490원/)
  })

  it('768px 이상으로 넓어져도 닫지 않는다(같은 창이 가운데 대화상자가 된다)', async () => {
    const { view, dialog } = await open()
    for (const listener of view.media.listeners) listener({ matches: true })
    await settle()
    assert.ok(view.one('dialog') === dialog)
  })

  it('PC: select 대신 같은 대화상자로 열고, 고르거나 Esc로 닫으면 열었던 버튼으로 초점이 돌아온다', async () => {
    const view = await mount({ wide: true })
    assert.equal(view.one('select'), null)
    const change = view.one('.item-row__change')
    await view.click(change)
    let dialog = view.one('dialog')
    assert.ok(matches(dialog, '.item-picker'))
    assert.equal(dialog.open, true)
    assert.ok(view.focused() === dialog.querySelectorAll('button.item-option')[0])
    await view.fire(dialog, 'onKeydown', { key: 'Escape' })
    assert.ok(view.one('dialog') === null)
    assert.ok(view.focused() === change)

    await view.click(change)
    dialog = view.one('dialog')
    await view.click(dialog.querySelectorAll('button.item-option')[1])
    assert.ok(view.one('dialog') === null)
    assert.ok(view.focused() === change)
    assert.match(squash(view.one('.item-row__name')), /품목둘/)
    const css = read('src/styles/base.css')
    assert.match(css, /@media \(min-width: 768px\) \{\s*\.item-picker \{/)
    assert.match(css, /\.item-picker \.item-sheet__list \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
  })

  it('품목이 하나뿐이면 "바꾸기"를 그리지 않는다', async () => {
    const view = await mount({ items: ITEMS.slice(0, 1) })
    assert.ok(view.one('.item-row__change') === null)
    assert.match(squash(view.one('.item-row__name')), /품목하나/)
  })
})

describe('지역 선택 창 (SCRUM-156, 홈·가격 공통)', () => {
  const open = async (data) => {
    const view = await mount(data)
    const button = view.one(data?.variant === 'home' ? '.region-title' : '.region-button')
    assert.ok(view.one('dialog') === null, '눌러야 열린다')
    await view.click(button)
    return { view, button, dialog: view.one('dialog.region-sheet') }
  }

  for (const variant of ['home', 'prices']) {
    it(`${variant}: 버튼은 현재 지역과 "지역 바꾸기"이고, 누르면 이름 있는 모달 대화상자가 열려 지금 지역에 초점을 둔다`, async () => {
      const { view, button, dialog } = await open({ variant })
      if (variant === 'home') assert.equal(button.props['aria-label'], '지역 바꾸기, 현재 가시')
      if (variant === 'home') assert.equal(view.one('h2.home-prices__title').querySelectorAll('dialog').length, 0, '창은 제목(h2) 안에 그려지지 않는다')
      else assert.match(squash(button), /^선택한 지역: 가시 ?지역 바꾸기$/)
      assert.equal(button.props['aria-haspopup'], 'dialog')
      assert.equal(dialog.open, true, 'showModal')
      assert.equal(dialog.props['aria-modal'], 'true')
      assert.equal(dialog.props['aria-labelledby'], dialog.querySelector('h2').props.id)
      assert.equal(squash(dialog.querySelector('h2')), '지역 선택')
      assert.equal(squash(dialog.querySelector('.item-sheet__note')), '가격을 볼 지역을 골라 주세요')
      assert.equal(globalThis.document.documentElement.style.overflow, 'hidden')
      // I-0 응답의 순서·개수 그대로
      const options = dialog.querySelectorAll('button.item-option')
      assert.deepEqual(options.map((o) => squash(o)), ['가시선택됨', '나시'])
      assert.equal(options[0].props['aria-current'], 'true')
      assert.equal(options[1].props['aria-current'], undefined)
      assert.ok(view.focused() === options[0])
    })
  }

  it('지역을 고르면 창이 닫히고 그 지역으로 바뀌며 초점이 버튼으로 돌아온다. 같은 지역은 다시 불러오지 않는다', async () => {
    const { view, button, dialog } = await open({ variant: 'prices' })
    await view.click(dialog.querySelectorAll('button.item-option')[0]) // 이미 고른 지역
    assert.ok(view.one('dialog') === null && view.focused() === button)
    assert.deepEqual(view.requests, [1], '같은 지역은 요청이 늘지 않는다')

    await view.click(button)
    await view.click(view.one('dialog').querySelectorAll('button.item-option')[1])
    assert.ok(view.one('dialog') === null)
    assert.ok(view.focused() === button)
    assert.match(squash(view.one('.region-button__name')), /나시$/)
    assert.deepEqual(view.requests, [1, 1], '다른 지역은 그 지역의 가격을 불러온다')
    await view.click(button)
    assert.equal(view.one('dialog').querySelectorAll('button.item-option')[1].props['aria-current'], 'true')
  })

  it('"닫기"·Esc(cancel 포함)·바깥 누름으로 닫히고 지역은 그대로이며 버튼으로 초점이 돌아온다', async () => {
    const ways = {
      닫기: (view, dialog) => view.click(dialog.querySelector('.item-sheet__close')),
      Esc: (view, dialog) => view.fire(dialog, 'onKeydown', { key: 'Escape' }),
      cancel: (view, dialog) => view.fire(dialog, 'onCancel'),
      바깥: (view, dialog) => view.fire(dialog, 'onClick'),
    }
    for (const [name, close] of Object.entries(ways)) {
      const { view, button, dialog } = await open()
      await close(view, dialog)
      assert.ok(view.one('dialog') === null, name)
      assert.equal(dialog.open, false, name)
      assert.ok(view.focused() === button, name)
      assert.equal(globalThis.document.documentElement.style.overflow, '', name)
      assert.match(squash(view.one('.region-button__name')), /가시$/, name)
    }
  })

  it('안쪽을 누른 것은 바깥 누름이 아니고, Tab은 처음과 끝을 이어 창 안에 머문다', async () => {
    const { view, dialog } = await open()
    await view.fire(dialog, 'onClick', { target: dialog.querySelector('.item-sheet__body') })
    assert.ok(view.one('dialog') === dialog)
    const close = dialog.querySelector('.item-sheet__close')
    const last = dialog.querySelectorAll('button.item-option').at(-1)
    const tab = (target, shiftKey = false) => view.fire(dialog, 'onKeydown', { key: 'Tab', target, shiftKey })
    last.focus()
    assert.equal((await tab(last)).defaultPrevented, true)
    assert.ok(view.focused() === close)
    assert.equal((await tab(close, true)).defaultPrevented, true)
    assert.ok(view.focused() === last)
  })

  it('가격 기록 없음 안내의 "다른 지역(시) 눌러보기"는 같은 선택 창을 연다', async () => {
    const view = await mount({ record: false })
    await view.click(view.one('.chart-card').querySelector('.state-actions').querySelector('button'))
    assert.ok(view.one('dialog.region-sheet').open)
  })
})

describe('가격 줄의 변동 표시와 접근성 이름 (SCRUM-156)', () => {
  const changed = (amounts) => {
    const base = fakeSource({ items: TWELVE, rowCount: amounts.length })
    const getLatest = base.source.api.getLatest
    base.source.api.getLatest = async (...args) => {
      const latest = await getLatest(...args)
      return { ...latest, items: latest.items.map((row, i) => ({ ...row, changeAmount: amounts[i], comparisonDate: '2026-11-26' })) }
    }
    return base
  }

  it('내림은 "▼ 60원", 오름은 "▲ 120원", 같으면 "-"만 보이고, 뜻은 읽히게만 남는다', async () => {
    const view = await mount({ variant: 'home', custom: changed([-60, 120, 0]) })
    const cells = view.all('.latest-row__change')
    assert.deepEqual(cells.map((c) => c.props['data-direction']), ['down', 'up', 'flat'])
    const shown = (cell) => findAll(cell, (n) => n.props['aria-hidden'] === 'true').map(squash).join('')
    const hidden = (cell) => findAll(cell, (n) => matches(n, '.visually-hidden')).map(squash).join('')
    assert.deepEqual(cells.map(shown), ['▼ 60원', '▲ 120원', '-'])
    assert.deepEqual(cells.map(hidden), ['60원 내렸어요', '120원 올랐어요', '어제와 같아요'])
    // 화면에 보이는 글자(aria-hidden 포함, 숨김 글자 제외)에는 "내렸어요" 같은 문구가 없다
    for (const cell of cells) {
      const onScreen = findAll(cell, (n) => n.tag === '#text' && !n.parent.props.class?.includes('visually-hidden')).map((n) => n.text).join('')
      assert.doesNotMatch(onScreen, /내렸어요|올랐어요|같아요/)
    }
  })

  it('품종·등급은 같은 화면에 이름이 같은 품목이 있을 때만, 구분에 필요한 만큼만 붙는다', async () => {
    const items = [
      { itemId: 1, name: '품목하나', kind: '품목하나', grade: '상품', unit: '1kg' },
      { itemId: 2, name: '품목둘', kind: '갑종', grade: '상품', unit: '10개' },
      { itemId: 3, name: '품목둘', kind: '을종', grade: '상품', unit: '10개' },
      { itemId: 4, name: '품목셋', kind: '품목셋', grade: '특', unit: '1개' },
      { itemId: 5, name: '품목셋', kind: '품목셋', grade: '상', unit: '1개' },
    ]
    const view = await mount({ variant: 'home', items, rowCount: 5, wide: true })
    const metas = view.all('.latest-row__meta').map(squash)
    // 이름이 하나뿐이면 단위만, 종류가 다르면 종류(등급은 같아서 뺀다), 등급만 다르면 등급
    assert.deepEqual(metas, ['1kg', '갑종 · 10개', '을종 · 10개', '특 · 1개', '상 · 1개'])
  })
})

describe('가격 화면: 같은 값은 모바일에서 한 번만 (B2)', () => {
  it('최신 가격 요약에 대상·기준일·등락·비교 기준일·기간 최저·최고가 있고, 품목별 최신 목록은 없다', async () => {
    const view = await mount()
    const latest = squash(view.one('.price-latest'))
    assert.match(latest, /^소매가격 \(11\.27 기준\) ?가시 · 품목하나 · 1kg ?2,490원/)
    // 수정 시안(모바일): 보이는 "이전보다 ▼ 60원 (2.4%)"와, 뜻을 읽어 주는 숨은 글자가 함께 있다.
    assert.match(latest, /이전보다 ▼ 60원 \(2\.4%\) ?이전보다 60원 내렸어요 \(2\.4%\)/)
    assert.match(latest, /3개월 최저 ?2,490원 ?11\.27 ?3개월 최고 ?2,490원 ?11\.27$/)
    assert.equal(view.one('.latest-section'), null)
    assert.equal(view.all('.latest-list').length, 0)
    // 닫힌 표를 빼면 최신 가격은 요약 한 곳이다
    const outside = (node) => (node.tag === 'details' ? '' : node.text + node.children.map(outside).join(''))
    assert.equal(outside(view.host).match(/2,490원/g).length, 3, '최신 1 + 최저·최고 2 (관측이 하루뿐)')
    assert.equal(outside(view.host).includes('3,490원'), false)
  })

  const sectionOrder = (view) => {
    const order = ['item-row', 'region-picker', 'price-latest', 'period-group', 'price-chart', 'prediction-state', 'price-table', 'post-preview']
    return findAll(view.host, () => true).flatMap((n) => order.filter((name) => matches(n, `.${name}`)))
  }

  it('모바일 읽는 순서: 품목 → 지역 → 최신 요약 → 기간 → 차트 → 예측 → 일별 표 → 관련 글', async () => {
    const view = await mount({ posts: [POST] })
    assert.deepEqual(sectionOrder(view), ['item-row', 'region-picker', 'price-latest', 'period-group', 'price-chart', 'prediction-state', 'price-table', 'post-preview'])
    const table = view.one('details')
    assert.equal(table.props.open, undefined, '기본 접힘')
    assert.match(squash(table.querySelector('summary')), /일별 가격 표 ?1일 ?펼치기접기/)
  })

  it('PC 읽는 순서: 선택 카드 → 흐름 → 요약·예측 → 일별 표(펼침, 전날 대비) → 관련 글', async () => {
    const view = await mount({ wide: true, posts: [POST] })
    assert.deepEqual(sectionOrder(view), ['item-row', 'region-picker', 'period-group', 'price-chart', 'price-latest', 'prediction-state', 'price-table', 'post-preview'])
    assert.equal(view.one('details'), null)
    assert.match(squash(view.one('.price-table')), /전날 대비/)
  })
})

describe('가격 기록 없음 (B4)', () => {
  it('제목·설명·예측 안내·출처를 보이고, 버튼은 선택하지 않은 지역 칩으로 초점을 옮긴다', async () => {
    const view = await mount({ record: false })
    const card = view.one('.chart-card')
    assert.ok(matches(card, '.chart-card--empty'))
    assert.equal(squash(card.querySelector('.state-title')), '최근 기록된 소매가격이 없어요')
    assert.match(squash(card.querySelector('.state-message')), /0원으로 그리지 않고 비워 둡니다/)
    assert.equal(card.querySelector('.price-source'), null, '출처 줄은 없다(SCRUM-159)')
    assert.doesNotMatch(squash(card), /출처/)
    assert.ok(view.one('.prediction-state'))
    for (const gone of ['.price-latest', '.price-chart', 'details', '.state--error']) assert.ok(view.one(gone) === null, gone)

    const button = card.querySelector('.state-actions').querySelector('button')
    assert.equal(squash(button), '다른 지역(시) 눌러보기')
    await view.click(button)
    // 지역 선택 창이 열리고, 초점은 지금 고른 지역에 간다
    const dialog = view.one('dialog.region-sheet')
    assert.ok(dialog && dialog.open)
    assert.equal(squash(view.focused()), '가시선택됨')
  })
})

describe('관련 글이 없을 때', () => {
  it('가격 화면은 한 카드에 제목·안내·글쓰기 버튼을 두고, 카드 밖 제목 줄과 더보기는 없다 (SCRUM-166)', async () => {
    const view = await mount()
    const preview = view.one('.post-preview')
    assert.ok(matches(preview, '.post-preview--write'))
    assert.ok(matches(preview, '.price-section'))
    assert.equal(squash(preview), '#품목하나 관련 글아직 글이 없습니다#품목하나 관련 글 쓰러 가기')
    assert.equal(squash(preview.querySelector('.section-title')), '#품목하나 관련 글')
    assert.equal(squash(preview.querySelector('.post-empty__text')), '아직 글이 없습니다')
    assert.ok(preview.querySelector('.price-section__head') === null)
    assert.equal(preview.querySelectorAll('a').length, 1, '더보기·게시판으로 링크가 없다')
    const write = preview.querySelector('.post-empty__write')
    assert.equal(write.props.href, '/board/new?itemId=1')
    assert.ok(preview.querySelector('.state--empty') === null)
  })

  it('글이 있으면 카드로 보이고, 응답에 있는 분류·품목·사진·조회만 표시한다', async () => {
    const bare = { postId: 12, title: '태그 없는 글', author: { nickname: '합성회원' } }
    const view = await mount({ posts: [POST, bare] })
    const [full, plain] = view.all('li.post-card')
    assert.equal(squash(full.querySelector('.post-card__top')), '병해충#품목하나')
    // SCRUM-137: 사진 첨부 글자 대신 게시판처럼 썸네일 그림(대체 글자 "사진 첨부")
    assert.equal(full.querySelector('img.post-card__photo').props.alt, '사진 첨부')
    assert.match(squash(full.querySelector('.post-card__meta')), /합성회원.*조회 34.*좋아요 5.*댓글 3/)
    assert.ok(plain.querySelector('.post-card__top') === null)
    assert.ok(plain.querySelector('img.post-card__photo') === null)
    assert.doesNotMatch(squash(plain), /조회|사진/)
    assert.ok(view.one('.post-empty') === null)
  })
})

const TWELVE = ['양파', '사과', '대파', '깐마늘', '감자', '고구마', '오이', '애호박', '토마토', '당근', '양배추', '배'].map(
  (name, i) => ({ itemId: i + 1, name, kind: name, grade: '상품', unit: ['1kg', '10개', '1개', '1포기', '100g'][i % 5] }),
)

describe('품목 12종 (SCRUM-123)', () => {
  const names = (view) => view.all('a.latest-row').map((a) => a.props.href.split('item=')[1])

  it('홈은 처음에 6개만 보이고 "품목 더 보기"로 그 자리에서 펴고 접는다', async () => {
    const view = await mount({ variant: 'home', items: TWELVE, rowCount: 12 })
    assert.deepEqual(names(view), ['1', '2', '3', '4', '5', '6'])
    const more = view.one('.home-more')
    assert.equal(squash(more), '품목 더보기')
    assert.equal(more.props['aria-expanded'], 'false')
    assert.equal(more.props['aria-controls'], view.one('.latest-list').props.id)

    await view.click(more)
    assert.equal(names(view).length, 12)
    assert.equal(more.props['aria-expanded'], 'true')
    assert.equal(squash(more), '품목 접기')
    assert.ok(view.focused() === more, '초점은 버튼에 남는다')

    await view.click(more)
    assert.equal(names(view).length, 6)
    assert.equal(more.props['aria-expanded'], 'false')
  })

  it('홈은 6개 이하면 지금과 같고 "더 보기"가 없다', async () => {
    for (const count of [2, 6]) {
      const view = await mount({ variant: 'home', items: TWELVE.slice(0, count), rowCount: count })
      assert.equal(names(view).length, count)
      assert.ok(view.one('.home-more') === null, String(count))
    }
  })

  it('품목 시트는 12종을 모두 품종·단위와 함께 보여 주고, 마지막 품목을 고를 수 있다', async () => {
    const view = await mount({ items: TWELVE, rowCount: 12 })
    await view.click(view.one('.item-row__change'))
    const dialog = view.one('dialog')
    assert.equal(squash(dialog.querySelector('h2')), '품목 선택 (12종)')
    assert.equal(squash(dialog.querySelector('.item-sheet__note')), '가시에서 볼 수 있는 품목이에요')
    const options = dialog.querySelectorAll('button.item-option')
    assert.equal(options.length, 12)
    options.forEach((option, i) => {
      const { name, unit } = TWELVE[i]
      assert.ok(squash(option).startsWith(`${name} · ${unit}`), squash(option))
    })
    assert.match(squash(options[0]), /선택됨$/)
    await view.click(options[11])
    assert.ok(view.one('dialog') === null)
    assert.match(squash(view.one('.item-row__name')), /배 · 10개/)
    assert.equal(view.requests.at(-1), 12)
  })

  it('시트는 화면 안에서 스크롤하고 머리(제목·닫기)가 남으며, 누르는 높이는 44px 이상이다', () => {
    const css = read('src/styles/base.css')
    assert.match(css, /\.item-sheet \{[^}]*max-height: 80vh;[^}]*overflow-y: auto;/)
    assert.match(css, /\.item-sheet__head--sticky \{[^}]*position: sticky;/)
    assert.match(css, /\.item-option \{[^}]*min-height: 64px;/)
  })
})

describe('홈 본문 (B1)', () => {
  it('오늘의 가격 카드(지역 버튼·품목 줄·기준일)와 게시판 최근 글만 있고 차트·표·품목 상자가 없다', async () => {
    const view = await mount({ variant: 'home', posts: [POST] })
    const card = view.one('.home-prices')
    const title = card.querySelector('h2')
    assert.equal(squash(title.querySelector('.home-prices__title-text')), '오늘의 가격')
    assert.equal(title.props['aria-label'], '가시 오늘의 가격', '제목의 이름에 버튼 이름이 섞이지 않는다')
    assert.ok(title.querySelector('button.region-title'), '지역 선택은 제목 안 버튼이다')
    for (const gone of ['.region-button', '.region-chip', '.home-prices__lead', '.home-prices__basis-inline', '.price-controls']) {
      assert.equal(card.querySelector(gone), null, `${gone}: 테두리 상자·설명 줄·제목 옆 기준일은 없다`)
    }
    assert.doesNotMatch(squash(card), /지역 바꾸기(?!, 현재)/)
    const links = card.querySelectorAll('a')
    assert.equal(squash(links[0]), '더보기')
    const rows = card.querySelectorAll('a.latest-row')
    assert.deepEqual(rows.map((a) => a.props.href), ['/prices?region=A&item=1', '/prices?region=A&item=2'])
    assert.match(squash(rows[0]), /품목하나 · 1kg ?2,490원 ?▼ 60원 ?60원 내렸어요/)
    assert.equal(squash(card.querySelector('p.home-prices__foot')), '기준일 2026.11.27 · 이전(11.25)과 비교', '기준일은 카드 맨 아래(PC와 같은 문구)')
    assert.doesNotMatch(squash(card), /출처/)

    const preview = view.one('.post-preview')
    assert.equal(squash(preview.querySelector('h2')), '최근 글')
    assert.equal(squash(preview.querySelector('a')), '더보기')
    for (const gone of ['select', 'details', '.price-chart', '.period-group', '.prediction-state', '.item-row']) {
      assert.ok(view.one(gone) === null, gone)
    }
  })
})

/* ---- SCRUM-128: 다시 불러오는 동안 이전 내용 유지 ---- */
const PLACES = [{ regionCode: 'A', name: '가시' }, { regionCode: 'B', name: '나시' }, { regionCode: 'C', name: '다시' }]
const PRICE_BY = { A: 1000, B: 2000, C: 3000 }
const BASE_BY = { A: '2026-11-27', B: '2026-11-26', C: '2026-11-25' }

/** 지역별 값이 다르고, hold(종류, 지역)로 응답을 붙잡아 둘 수 있는 소스 */
function gatedSource() {
  const gates = new Map()
  const calls = []
  const answer = (kind, region, value) => {
    calls.push(`${kind}:${region}`)
    const gate = gates.get(`${kind}:${region}`)
    return gate ? gate.promise.then(() => value()) : Promise.resolve(value())
  }
  const hold = (kind, region) => {
    let release
    let fail
    const promise = new Promise((resolve, reject) => ((release = resolve), (fail = reject)))
    gates.set(`${kind}:${region}`, { promise })
    return {
      release: async () => (gates.delete(`${kind}:${region}`), release(), settle()),
      fail: async () => (gates.delete(`${kind}:${region}`), fail(new Error('합성 실패')), settle()),
    }
  }
  const row = (region) => latestRow(ITEMS[0], PRICE_BY[region])
  const api = {
    getRegions: () => answer('regions', '-', () => PLACES),
    getItems: ({ region }) => answer('items', region, () => ITEMS.slice(0, 1)),
    getLatest: ({ region }) => answer('latest', region, () => ({ ...META, region, baseDate: BASE_BY[region], items: [row(region)] })),
    getSeries: ({ region }) =>
      answer('series', region, () => ({ ...META, prices: [{ date: BASE_BY[region], price: PRICE_BY[region], status: 'TRADED' }], latest: row(region) })),
    getPredictions: ({ region }) => answer('predictions', region, () => ({ available: false, predictions: [] })),
    getPosts: () => answer('posts', '-', () => ({ content: [POST] })),
  }
  return { source: { kind: 'live', api, notice: '합성 안내', scenario: null }, requests: [], hold, calls }
}
/** 지역 버튼을 눌러 선택 창을 열고 그 지역을 고른다(창은 닫히고 초점은 버튼으로 돌아온다). */
const pickRegion = async (view, name) => {
  await view.click(view.one('.region-title') ?? view.one('.region-button'))
  const option = view.one('dialog.region-sheet').querySelectorAll('button.item-option').find((n) => squash(n).startsWith(name))
  await view.click(option)
}
const skeletons = (view) => findAll(view.host, (n) => matches(n, '.skeleton-block'))

describe('다시 불러올 때 이전 내용 유지 (SCRUM-128)', () => {
  it('홈: 첫 진입에만 스켈레톤이고, 지역을 바꾸면 선택 표시만 바로 옮기고 내용은 응답 뒤에 한 번에 바뀐다', async () => {
    const gated = gatedSource()
    const first = gated.hold('latest', 'A')
    const view = await mount({ variant: 'home', custom: gated })
    const card = view.one('.home-prices')
    assert.equal(card.props['aria-busy'], 'true')
    assert.ok(skeletons(view).length >= 1, '첫 진입: 그릴 내용이 없으면 스켈레톤')
    await first.release()
    assert.equal(card.querySelector('.skeleton-block'), null)
    assert.equal(card.props['aria-busy'], undefined)

    const list = card.querySelector('.latest-list')
    const row = card.querySelector('a.latest-row')
    const next = gated.hold('latest', 'B')
    await pickRegion(view, '나시')
    assert.equal(view.one('.region-title').props['aria-label'], '지역 바꾸기, 현재 나시', '선택 표시는 누른 즉시')
    assert.ok(card.querySelector('.latest-list') === list && card.querySelector('a.latest-row') === row, '이전 내용의 DOM이 그대로')
    assert.match(squash(row), /1,000원/)
    assert.match(squash(card.querySelector('.home-prices__foot')), /^기준일 2026\.11\.27/, '기준일은 내용과 함께 바뀐다')
    assert.equal(card.props['aria-busy'], 'true')
    assert.equal(card.querySelector('.is-refreshing'), null, '표시는 0.3초 뒤에 뜬다(SCRUM-150)')
    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.ok(card.querySelector('.is-refreshing'))
    assert.equal(card.querySelector('.skeleton-block'), null, '다시 불러올 때는 스켈레톤으로 바꾸지 않는다')
    assert.ok(view.focused() === view.one('.region-title'), '초점은 지역 버튼으로 돌아온다')

    await next.release()
    assert.ok(card.querySelector('.latest-list') === list, '목록 요소는 다시 만들지 않는다')
    assert.match(squash(card.querySelector('a.latest-row')), /2,000원/)
    assert.match(squash(card.querySelector('.home-prices__foot')), /^기준일 2026\.11\.26/)
    assert.equal(card.props['aria-busy'], undefined, 'aria-busy는 표시와 묶이지 않고 바로 꺼진다')
    assert.ok(card.querySelector('.is-refreshing'), '뜬 표시는 최소 0.3초 유지한다(내용은 이미 바뀜)')
    await new Promise((resolve) => setTimeout(resolve, 350))
    assert.equal(card.querySelector('.is-refreshing'), null)
    assert.ok(view.focused() === view.one('.region-title'))
  })

  it('다시 불러오기가 실패하면 이전 지역 내용을 남기지 않고 오류와 "다시 시도"를 보인다', async () => {
    for (const variant of ['home', 'prices']) {
      const gated = gatedSource()
      const view = await mount({ variant, custom: gated })
      const next = gated.hold('latest', 'B')
      await pickRegion(view, '나시')
      await next.fail()
      assert.doesNotMatch(squash(view.host), /1,000원/, variant)
      assert.equal(view.all('.latest-list').length, 0, variant)
      assert.ok(view.one('.state--error'), variant)
      assert.equal(view.one('.price-series'), null, variant)
      assert.equal(findAll(view.host, (n) => matches(n, '.is-refreshing')).length, 0, variant)
    }
  })

  it('늦게 온 이전 지역 응답은 버리고, 그동안에도 처음 내용을 유지한다', async () => {
    const gated = gatedSource()
    const view = await mount({ variant: 'home', custom: gated })
    const slow = gated.hold('latest', 'B')
    const last = gated.hold('latest', 'C')
    await pickRegion(view, '나시')
    await pickRegion(view, '다시')
    await slow.release()
    assert.match(squash(view.one('a.latest-row')), /1,000원/, '늦은 B 응답은 화면에 나오지 않는다')
    await last.release()
    assert.match(squash(view.one('a.latest-row')), /3,000원/)
  })

  it('가격 화면: 차트 구역은 가격·예측이 모두 온 뒤에 지역 이름과 함께 바뀌고, 그동안 지우지 않는다', async () => {
    const gated = gatedSource()
    const view = await mount({ custom: gated })
    const section = view.one('.price-series')
    const chart = view.one('.price-chart')
    const table = view.one('details')
    const prediction = gated.hold('predictions', 'B')
    await pickRegion(view, '나시')
    assert.ok(gated.calls.includes('series:B'), '가격 응답은 이미 왔다')
    assert.ok(view.one('.price-series') === section && view.one('.price-chart') === chart && view.one('details') === table)
    assert.match(squash(section.querySelector('h2')), /^가시 품목하나/)
    assert.match(squash(view.one('.price-latest')), /1,000원/)
    assert.equal(section.props['aria-busy'], 'true')
    assert.equal(section.querySelector('.skeleton-block'), null)

    await prediction.release()
    assert.ok(view.one('.price-series') === section && view.one('.price-chart') === chart, '차트는 다시 만들지 않는다')
    assert.match(squash(section.querySelector('h2')), /^나시 품목하나/)
    assert.match(squash(view.one('.price-latest')), /2,000원/)
    assert.equal(section.props['aria-busy'], undefined)
  })

  it('첫 진입: 지역 목록부터 내용까지 같은 스켈레톤이 남고, "불러오는 중"은 읽히게만 둔다', async () => {
    const gated = gatedSource()
    const regions = gated.hold('regions', '-')
    const latest = gated.hold('latest', 'A')
    const view = await mount({ variant: 'home', custom: gated })
    const list = view.one('.home-prices').querySelectorAll('div.skeleton-block').find((n) => matches(n, '.skeleton-block--price-list'))
    assert.ok(list)
    await regions.release()
    assert.ok(view.one('.skeleton-block--price-list') === list, '지역 목록이 먼저 와도 뼈대를 다시 만들지 않는다(150ms를 다시 세지 않는다)')
    const visible = (node) => (String(node.props.class ?? '').includes('visually-hidden') ? '' : node.text + node.children.map(visible).join(''))
    assert.doesNotMatch(visible(view.one('.home-prices')), /불러오는 중/)
    assert.match(squash(list), /최신 가격을 불러오는 중입니다/)
    await latest.release()
    assert.equal(view.one('.skeleton-block--price-list'), null)
  })

  it('가격 화면 첫 진입: 요약·차트·예측·일별 표에 스켈레톤이 있고, 다시 불러올 때는 이전 내용을 둔다', async () => {
    for (const wide of [false, true]) {
      const gated = gatedSource()
      const first = gated.hold('series', 'A')
      const view = await mount({ custom: gated, wide })
      const kinds = ['latest', 'chart', 'prediction', 'table']
      for (const kind of kinds) assert.ok(view.one(`.skeleton-block--${kind}`), `${wide} ${kind}`)
      await first.release()
      for (const kind of kinds) assert.equal(view.one(`.skeleton-block--${kind}`), null, `${wide} ${kind}`)

      const next = gated.hold('series', 'B')
      const table = view.one('.price-table')
      const latest = view.one('.price-latest')
      await pickRegion(view, '나시')
      assert.ok(view.one('.price-table') === table && view.one('.price-latest') === latest)
      for (const kind of kinds) assert.equal(view.one(`.skeleton-block--${kind}`), null, `다시 ${kind}`)
      await next.release()
      assert.ok(view.one('.price-table') === table && view.one('.price-latest') === latest)
    }
  })

  it('768px 이상의 홈은 품목을 모두 보이고 "더 보기"가 없다', async () => {
    const before = globalThis.matchMedia
    const created = mount({ variant: 'home', items: TWELVE, rowCount: 12 })
    // mount가 matchMedia를 정한 뒤 컴포넌트를 그리기 전에 넓은 화면으로 바꾼다
    Object.defineProperty(globalThis, 'matchMedia', {
      configurable: true,
      get: () => () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
      set: () => {},
    })
    try {
      const view = await created
      assert.equal(view.all('a.latest-row').length, 12)
      assert.equal(view.one('.home-more'), null)
    } finally {
      delete globalThis.matchMedia
      if (before) globalThis.matchMedia = before
    }
  })
})
