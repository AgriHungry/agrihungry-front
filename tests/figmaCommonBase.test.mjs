import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-98: 지역 칩 접기, 홈 히어로(h1 하나), "글 검색"으로 온 게시판의 초점.
 * 실제 SFC를 DOM 없는 렌더러·SSR로 돌린다. 실제 브라우저의 모양·초점 확인은 따로 한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const STUB = '\0test-scrum98-session'
const stubSource = `
export const authSession = { getState: () => ({ status: 'anonymous', busy: null, notice: null }), subscribe: () => () => {} }
export const takeAuthFlash = () => null
`

let vite
before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-scrum98-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
})
after(() => vite?.close())

const noop = () => {}
const element = (tag) => ({ tag, props: {}, children: [], parent: null, text: '' })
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
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
}
const findAll = (node, check) => [...(check(node) ? [node] : []), ...node.children.flatMap((child) => findAll(child, check))]
const textOf = (node) => (node.tag === '#comment' ? '' : node.text + node.children.map(textOf).join(''))

describe('지역 칩 접기', () => {
  // 템플릿을 클라이언트 렌더 함수로 컴파일해 SFC의 setup과 함께 기록용 렌더러에 그린다.
  async function mountPicker(initial) {
    const [Vue, { compile }, { parse }, { default: Picker }] = await Promise.all([
      import('vue'),
      import('@vue/compiler-dom'),
      import('@vue/compiler-sfc'),
      vite.ssrLoadModule('/src/components/price/RegionPicker.vue'),
    ])
    const { code } = compile(parse(read('src/components/price/RegionPicker.vue')).descriptor.template.content, { mode: 'function', hoistStatic: false })
    const compiled = new Function('Vue', code)(Vue)
    const render = (ctx, cache) => {
      const lookup = (key) => (key in ctx.$.setupState ? ctx.$.setupState : key in ctx.$props ? ctx.$props : key === 'emit' ? { emit: ctx.$emit } : null)
      return compiled(new Proxy({}, { has: (_, key) => typeof key === 'string' && lookup(key) !== null, get: (_, key) => lookup(key)?.[key], set: (_, key, value) => ((ctx.$.setupState[key] = value), true) }), cache)
    }
    const props = Vue.reactive({ ...initial })
    const selected = []
    const Component = { ...Picker, ssrRender: undefined, render }
    const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(Component, { ...props, onSelect: (code_) => selected.push(code_) }) })
    app.provide(Symbol.for('v-scx'), {})
    const errors = []
    app.config.errorHandler = (error) => errors.push(error)
    const host = element('root')
    app.mount(host)
    const byClass = (name) => findAll(host, (n) => n.props.class === name)
    return {
      props,
      selected,
      errors,
      names: () => byClass('region-chip').map((n) => textOf(n).trim()),
      chip: (name) => byClass('region-chip').find((n) => textOf(n).trim() === name),
      toggle: () => byClass('region-more')[0] ?? null,
      async click(node) {
        node.props.onClick()
        await Vue.nextTick()
      },
      nextTick: Vue.nextTick,
      unmount: () => app.unmount(),
    }
  }
  // 합성 지역: 코드의 크기 순서와 응답 순서가 다르다(응답 순서만 써야 한다)
  const regions = (count) => Array.from({ length: count }, (_, i) => ({ regionCode: `R${90 - i}`, name: `지역${i + 1}` }))
  const names = (...numbers) => numbers.map((n) => `지역${n}`)

  it('5곳을 넘으면 앞 5곳과 "더 보기"만 보이고, 누르면 모두 펼쳐지며 "접기"로 되접는다', async () => {
    const view = await mountPicker({ regions: regions(8), selected: 'R90' })
    assert.deepEqual(view.names(), names(1, 2, 3, 4, 5))
    assert.equal(view.toggle().props['aria-expanded'], 'false')
    assert.equal(view.toggle().props.type, 'button')
    assert.match(textOf(view.toggle()), /더 보기/)

    await view.click(view.toggle())
    assert.deepEqual(view.names(), names(1, 2, 3, 4, 5, 6, 7, 8))
    assert.equal(view.toggle().props['aria-expanded'], 'true')
    assert.match(textOf(view.toggle()), /접기/)

    await view.click(view.toggle())
    assert.deepEqual(view.names(), names(1, 2, 3, 4, 5))
    assert.equal(view.toggle().props['aria-expanded'], 'false')
    assert.deepEqual(view.errors, [])
    view.unmount()
  })

  it('선택한 지역이 접힌 쪽이면 접힌 상태에서도 보이고, 다른 지역을 고르면 다시 접힌다', async () => {
    const view = await mountPicker({ regions: regions(8), selected: 'R84' }) // 지역7
    assert.deepEqual(view.names(), names(1, 2, 3, 4, 5, 7))
    assert.equal(view.chip('지역7').props['aria-pressed'], 'true')
    assert.equal(view.toggle().props['aria-expanded'], 'false')

    await view.click(view.chip('지역2'))
    assert.deepEqual(view.selected, ['R89'])
    view.props.selected = 'R89'
    await view.nextTick()
    assert.deepEqual(view.names(), names(1, 2, 3, 4, 5))
    await view.click(view.chip('지역2'))
    assert.deepEqual(view.selected, ['R89'], '이미 선택한 지역은 다시 알리지 않는다')
    view.unmount()
  })

  it('5곳 이하이면 버튼을 그리지 않는다', async () => {
    for (const count of [1, 5]) {
      const view = await mountPicker({ regions: regions(count), selected: 'R90' })
      assert.equal(view.names().length, count)
      assert.equal(view.toggle(), null)
      view.unmount()
    }
  })
})

/** base.css의 max-width: 767px 구간 전부 */
const mobileRules = () => read('src/styles/base.css').match(/@media \(max-width: 767px\) \{[\s\S]*?\n\}/g).join('\n')

describe('모바일 가격 화면', () => {
  it('기간 선택 글자는 좁은 폭에서 줄을 바꾸지 않는다', () => {
    assert.match(mobileRules(), /\.period-chip \{\s*padding: 8px 2px;\s*white-space: nowrap;/)
  })

  it('빈 상태 아이콘은 줄표이고 CSS에 제어 문자가 없다', () => {
    const css = read('src/styles/base.css')
    assert.match(css, /\.state--empty::before \{[^}]*content: '\\2014';\s*content: '\\2014' \/ '';/)
    assert.doesNotMatch(css, /[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f-\u009f]/)
  })
})

describe('홈 히어로', () => {
  it('h1은 하나이고, 바로가기 2개와 장식 일러스트가 있으며 보조 문장은 지역 이름을 나열하지 않는다', async () => {
    const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }, { default: HomeView }] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
      vite.ssrLoadModule('/src/views/home/HomeView.vue'),
    ])
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    await router.push('/')
    const pinia = createPinia()
    const html = await renderToString(createSSRApp(HomeView).use(pinia).use(router))
    disposePinia(pinia)
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1)
    assert.match(html, /<h1 id="page-title"[^>]*>오늘 우리 지역 소매가격을 큰 글씨로 편하게 확인하세요<\/h1>/)
    assert.match(html, /<svg class="home-hero__art"[^>]*aria-hidden="true"/)
    assert.match(html, /href="\/prices" class="[^"]*home-hero__link--prices/)
    assert.match(html, /href="\/board" class="[^"]*home-hero__link--board/)
    const description = html.match(/<p class="page-description">([^<]*)<\/p>/)[1]
    assert.doesNotMatch(description, /춘천|강릉|청주|전주|포항/)
    // 고정 문구라 품목 이름·개수를 쓰지 않는다
    assert.doesNotMatch(description, /배추|무·|양파|사과|[0-9]/)
  })

  it('일러스트는 시안 v2 PC B1의 580×294 도형·순서·색을 그대로 그리고 윤곽선을 맨 위에 둔다 (SCRUM-102)', () => {
    const svg = read('src/components/home/HomeHero.vue').match(/<svg class="home-hero__art"[\s\S]*?<\/svg>/)[0]
    assert.match(svg, /^<svg class="home-hero__art" viewBox="0 0 580 294" aria-hidden="true" focusable="false">/)
    const shapes = [...svg.matchAll(/<(path|circle|rect) ([^>]*?) \/>/g)].map(([, tag, attrs]) => ({
      tag,
      ...Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])),
    }))
    const outline = 'M0 294 L0 123 C0 16 130 0 290 0 C450 0 580 16 580 123 L580 294 Z'
    const placed = (name, at, d, fill) => ({ tag: 'path', class: name, ...(fill && { fill }), transform: `translate(${at})`, d })
    assert.deepEqual(shapes, [
      { tag: 'path', class: 'art-sky', fill: '#1f4a37', d: outline },
      { tag: 'circle', class: 'art-sun', cx: '290', cy: '84', r: '38' },
      { tag: 'rect', class: 'art-cloud art-cloud--left', x: '75', y: '74', width: '110', height: '8', rx: '4' },
      { tag: 'rect', class: 'art-cloud art-cloud--right', x: '390', y: '62', width: '120', height: '8', rx: '4' },
      placed('art-ridge', '2 116', 'M0 176 L103 46 L183 90 L288 0 L393 88 L473 40 L576 176 Z', '#2b5b45'),
      placed('art-hill', '2 215', 'M0 77.04 C108 -14.95 208 -12.95 288 23.04 C368 -12.95 468 -14.95 576 77.04 Z'),
      placed('art-soil', '35 243.15', 'M0 48.85 C100 -11.14 185 -9.14 255 18.85 C325 -9.14 410 -11.14 510 48.85 Z', '#c67c4e'),
      placed('art-page', '10 262.5', 'M0 31.5 C140 -10.5 420 -10.5 560 31.5 Z'),
      { tag: 'path', class: 'art-frame', d: outline },
    ])

    const css = read('src/styles/base.css')
    // 색 변수는 시안 값과 같은 것만 쓴다. 속성으로 둔 색은 CSS fill이 덮지 않아야 한다
    assert.doesNotMatch(css, /\.art-(sky|ridge|soil)\b/)
    assert.match(css, /--color-bg: #f7f5ef;/)
    assert.match(css, /--color-butter: #f6e7b8;/)
    assert.match(css, /--color-primary-dark: #18392b;/)
    const rule = (selector) => css.match(new RegExp(`\\n\\${selector} \\{([^}]*)\\}`))[1].trim().replace(/\s*\n\s*/g, ' ')
    assert.equal(rule('.art-frame'), 'fill: none; stroke: var(--color-bg); stroke-width: 2.2;')
    assert.equal(rule('.art-sun'), 'fill: var(--color-butter);')
    assert.equal(rule('.art-cloud'), 'fill: var(--color-bg);')
    assert.equal(rule('.art-cloud--left'), 'opacity: 0.3;')
    assert.equal(rule('.art-cloud--right'), 'opacity: 0.28;')
    assert.equal(rule('.art-hill'), 'fill: var(--color-primary-dark);')
    assert.equal(rule('.art-page'), 'fill: var(--color-bg);')
    assert.match(css, /@media \(min-width: 1200px\) \{[^@]*\.home-hero__stage \{\s*grid-template-columns: 132px 580px 132px;/)
  })

  it('767px 이하에서는 일러스트를 숨기고 바로가기 2개를 나란히 둔다', () => {
    const mobile = mobileRules()
    assert.match(mobile, /\.home-hero__art \{\s*display: none;/)
    assert.match(mobile, /\.home-hero__stage \{\s*grid-template-areas: 'prices board';/)
    assert.match(mobile, /\.price-explorer--home > \.notice--live \{\s*order: 1;/)
    // SCRUM-99: 홈에는 품목 상자가 아예 없다(마크업 확인은 mobilePriceHome.test.mjs). 숨기던 규칙도 남기지 않는다.
    assert.doesNotMatch(read('src/styles/base.css'), /\.price-explorer--home[^{]*\.field--item/)
  })

  it('움직임은 움직임 줄이기 설정이 없을 때만 넣고 반복하지 않는다', () => {
    const css = read('src/styles/base.css')
    const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/)[0]
    const used = css.match(/animation: hero-[^;]+;/g)
    assert.ok(used.length > 0)
    for (const rule of used) {
      assert.ok(motion.includes(rule), rule)
      assert.doesNotMatch(rule, /infinite/)
    }
  })
})

describe('"글 검색"으로 온 게시판', () => {
  async function mountBoard(url) {
    const [{ createRenderer, nextTick }, { createRouter, createMemoryHistory }, { default: View }] = await Promise.all([
      import('vue'),
      import('vue-router'),
      vite.ssrLoadModule('/src/views/board/BoardView.vue'),
    ])
    const empty = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/board', name: 'board', component: empty }] })
    await router.push(url)
    // 템플릿은 그리지 않고 setup만 마운트한다. onMounted의 데이터 소스는 이 검사와 무관하다.
    const app = createRenderer(nodeOps).createApp({ ...View, ssrRender: undefined, render: () => null })
    app.config.warnHandler = noop
    app.config.errorHandler = noop
    app.use(router)
    app.provide(Symbol.for('v-scx'), {})
    const screen = app.mount(element('root')).$.setupState
    const settle = async () => {
      for (let i = 0; i < 5; i += 1) await nextTick()
      await new Promise((resolve) => setImmediate(resolve))
    }
    return { screen, router, settle, unmount: () => app.unmount() }
  }

  it('입력이 생기면 초점을 두고 hash만 지운다. 같은 화면에서 다시 눌러도 옮긴다', async () => {
    const view = await mountBoard('/board?category=PEST#search')
    let focused = 0
    view.screen.searchInput = { focus: () => (focused += 1) }
    await view.settle()
    assert.equal(focused, 1)
    assert.equal(view.router.currentRoute.value.fullPath, '/board?category=PEST')

    await view.router.push('/board?category=PEST#search')
    await view.settle()
    assert.equal(focused, 2)
    assert.equal(view.router.currentRoute.value.fullPath, '/board?category=PEST')
    view.unmount()
  })

  it('hash가 없으면 초점을 옮기지 않는다', async () => {
    const view = await mountBoard('/board')
    let focused = 0
    view.screen.searchInput = { focus: () => (focused += 1) }
    await view.settle()
    assert.equal(focused, 0)
    view.unmount()
  })

  it('검색어 입력에 ref가 있고, App.vue는 이 이동에서 본문 초점 이동을 건너뛴다', () => {
    assert.match(read('src/views/board/BoardView.vue'), /<input\s+ref="searchInput"/)
    assert.match(read('src/App.vue'), /if \(to\.path === BOARD_PATH && to\.hash === BOARD_SEARCH_HASH\) return\n  await nextTick\(\)\n  mainRef\.value\?\.focus\(\)/)
  })
})
