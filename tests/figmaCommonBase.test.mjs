import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-98·128: 지역 세그먼트, 홈 머리(h1 하나)와 바로가기, "글 검색"으로 온 게시판의 초점.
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

describe('지역 세그먼트 (v5.1)', () => {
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
      host,
      names: () => byClass('region-chip').map((n) => textOf(n).trim()),
      chips: () => byClass('region-chip'),
      chip: (name) => byClass('region-chip').find((n) => textOf(n).trim() === name),
      scroller: () => byClass('region-scroll')[0],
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
  const names = (count) => Array.from({ length: count }, (_, i) => `지역${i + 1}`)

  it('API가 준 지역을 순서·개수 그대로 모두 보이고 "더 보기"가 없으며, 선택은 aria-pressed로 알린다', async () => {
    for (const count of [1, 5, 14]) {
      const view = await mountPicker({ regions: regions(count), selected: 'R90' })
      assert.deepEqual(view.names(), names(count))
      assert.equal(view.chip('지역1').props['aria-pressed'], 'true')
      assert.equal(view.chips().filter((c) => c.props['aria-pressed'] === 'true').length, 1)
      assert.ok(view.chips().every((c) => c.props.type === 'button'))
      assert.equal(textOf(findAll(view.host, (n) => n.tag === 'legend')[0]), '지역')
      assert.doesNotMatch(textOf(view.host), /더 보기|접기/)
      assert.deepEqual(view.errors, [])
      view.unmount()
    }
  })

  it('누르면 바로 고르고, 이미 선택한 지역은 다시 알리지 않는다', async () => {
    const view = await mountPicker({ regions: regions(8), selected: 'R90' })
    await view.click(view.chip('지역2'))
    assert.deepEqual(view.selected, ['R89'])
    view.props.selected = 'R89'
    await view.nextTick()
    assert.equal(view.chip('지역2').props['aria-pressed'], 'true')
    await view.click(view.chip('지역2'))
    assert.deepEqual(view.selected, ['R89'])
    view.unmount()
  })

  it('좌우 화살표·Home·End는 초점만 옮기고 고르지 않는다(끝에서는 멈춘다)', async () => {
    const view = await mountPicker({ regions: regions(4), selected: 'R90' })
    const chips = view.chips()
    const focused = []
    chips.forEach((chip, i) => (chip.focus = () => focused.push(i)))
    view.scroller().querySelectorAll = () => chips
    let prevented = 0
    const press = (key, at) => view.scroller().props.onKeydown({ key, target: chips[at], preventDefault: () => (prevented += 1) })
    press('ArrowRight', 0)
    press('ArrowLeft', 0)
    press('End', 1)
    press('Home', 3)
    press('ArrowRight', 3)
    assert.deepEqual(focused, [1, 0, 3, 0, 3])
    assert.equal(prevented, 5)
    press('a', 0)
    assert.equal(prevented, 5, '다른 키는 그대로 둔다')
    assert.deepEqual(view.selected, [])
    view.unmount()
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

describe('홈 머리 (v5.1)', () => {
  const renderHome = async () => {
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
    return html
  }

  it('h1은 하나이고 지금 문구를 유지하며, 보조 문장은 지역·품목·개수를 쓰지 않는다. 풍경 그림은 없다', async () => {
    const html = await renderHome()
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1)
    assert.match(html, /<h1 id="page-title"[^>]*>오늘 우리 지역 소매가격을 큰 글씨로 편하게 확인하세요<\/h1>/)
    assert.doesNotMatch(html, /home-hero|art-sun/)
    const description = html.match(/<p class="page-description">([^<]*)<\/p>/)[1]
    assert.doesNotMatch(description, /춘천|강릉|청주|전주|포항/)
    assert.doesNotMatch(description, /배추|무·|양파|사과|[0-9]/)
  })

  it('바로가기는 출하 지켜보기·AI 도우미이고, 스위치가 꺼져 있으면(기본) 그리지 않는다', async () => {
    const template = read('src/components/home/HomeShortcuts.vue').split('<template>')[1]
    assert.match(template, /<li v-if="watchOn">\s*<RouterLink to="\/watch"[\s\S]*?출하 지켜보기[\s\S]*?<li v-if="aiOn">[\s\S]*?AI 도우미/)
    const script = read('src/components/home/HomeShortcuts.vue').split('<template>')[0]
    assert.match(script, /const watchOn = env\.shipmentWatch\nconst aiOn = env\.aiChat/)
    assert.doesNotMatch(await renderHome(), /home-shortcut|href="\/watch"|href="\/ai"/)
  })

  it('가격 카드가 초록 바탕에 겹치고, 768px 이상은 3열 칸이다', () => {
    const css = read('src/styles/base.css')
    assert.match(css, /\.price-page--home > \.home-head \+ \.price-explorer,[^{]*\{\s*margin-top: -40px;/)
    assert.match(css, /\.home-prices \.latest-list \{\s*grid-template-columns: repeat\(auto-fill, minmax\(320px, 1fr\)\);/)
    assert.match(mobileRules(), /\.price-explorer--home > \.notice--live \{\s*order: 1;/)
    // SCRUM-99: 홈에는 품목 상자가 아예 없다(마크업 확인은 mobilePriceHome.test.mjs).
    assert.doesNotMatch(css, /\.price-explorer--home[^{]*\.field--item/)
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
