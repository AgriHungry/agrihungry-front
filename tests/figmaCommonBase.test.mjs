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

describe('지역 버튼 (v5.1 수정 시안, SCRUM-156)', () => {
  // 선택 창의 열기·고르기·닫기·초점은 mobilePriceHome.test.mjs가 실제 렌더러로 확인한다. 여기서는 닫힌 모습만 본다.
  async function renderPicker(props) {
    const [{ createSSRApp, h }, { renderToString }, { default: Picker }] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      vite.ssrLoadModule('/src/components/price/RegionPicker.vue'),
    ])
    return renderToString(createSSRApp({ render: () => h(Picker, props) }))
  }
  // 합성 지역: 코드의 크기 순서와 응답 순서가 다르다
  const regions = (count) => Array.from({ length: count }, (_, i) => ({ regionCode: `R${90 - i}`, name: `지역${i + 1}` }))

  it('가로 칸 대신 현재 지역 이름과 "지역 바꾸기"가 있는 버튼 하나이고, 창은 눌러야 열린다', async () => {
    const html = (await renderPicker({ regions: regions(14), selected: 'R89' })).replace(/<!--[^>]*-->/g, '')
    assert.equal((html.match(/<button/g) ?? []).length, 1)
    assert.match(html, /class="region-button"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/)
    assert.match(html, /<span class="visually-hidden">선택한 지역: <\/span>지역2/)
    assert.match(html, /지역 바꾸기/)
    assert.doesNotMatch(html, /region-chip|region-scroll|<fieldset|<dialog|aria-pressed/)
  })

  it('고른 지역이 목록에 없으면 이름 자리에 "지역 선택"을 보인다(지어내지 않는다)', async () => {
    assert.match(await renderPicker({ regions: regions(3), selected: null }), /지역 선택/)
  })
})

/** base.css의 max-width: 767px 구간 전부 */
const mobileRules = () => read('src/styles/base.css').match(/@media \(max-width: 767px\) \{[\s\S]*?\n\}/g).join('\n')

describe('모바일 가격 화면', () => {
  it('기간 선택 글자는 좁은 폭에서 줄을 바꾸지 않는다', () => {
    assert.match(mobileRules(), /\.period-chip \{\s*padding: 8px 2px;\s*white-space: nowrap;/)
  })

  it('빈 상태에는 그림이 없고(v5.1) CSS에 제어 문자가 없다', () => {
    const css = read('src/styles/base.css')
    assert.doesNotMatch(css, /\.state--empty::before/)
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
    assert.match(html, /<h1 id="page-title"[^>]*>농산물 가격을 한눈에<\/h1>/)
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

  it('가격 카드가 사진 머리에 겹치고(모바일), 768px 이상은 첫 화면 + 100px에서 시작하는 3열 칸이다', () => {
    const css = read('src/styles/base.css')
    // 모바일 머리 높이는 334px(시안 378px − 상태 표시줄 44px)이고 카드는 그 안으로 겹친다. PC(SCRUM-161)는 시안 y=1000에서 카드가 시작한다.
    assert.match(css, /\.price-page--home > \.home-head \+ \.price-explorer,[^{]*\{\s*margin-top: -173px;/)
    assert.match(css, /\.price-page--home > \.home-head \+ \.price-explorer,[^{]*\{\s*margin-top: 0;/)
    assert.match(css, /height: calc\(var\(--home-first\) \+ 100px - var\(--header-height\)\);/)
    assert.match(css, /\.home-prices \.latest-list \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
    // SCRUM-99: 홈에는 품목 상자가 아예 없다(마크업 확인은 mobilePriceHome.test.mjs).
    assert.doesNotMatch(css, /\.price-explorer--home[^{]*\.field--item/)
  })
})
