import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import * as priceFormat from '../src/features/prices/priceFormat.js'
import * as synthetic from '../src/features/prices/syntheticPriceSource.js'
import { LIVE_PRICE_NOTICE } from '../src/features/prices/livePriceSource.js'

/**
 * SCRUM-159: 시안(v5.1)에는 홈·가격 카드 안에 가격 출처 줄이 없다. 출처 표기는 사이트 하단 한 곳에만 둔다(PC 전 화면, 모바일은 홈·가격). 지운 것과 남긴 것을 확인한다.
 * 위치·여백 값은 시안 tree에서 읽은 값(모바일 홈 카드 아래 19px, PC 그래프 카드 아래 35px, 모바일 가격 화면 24px)이다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const explorer = read('src/components/price/PriceExplorer.vue')
const css = read('src/styles/base.css')

describe('가격 출처 줄 코드가 없다', () => {
  it('카드 안 코드: 홈 카드·그래프 카드·빈 결과·모바일 맨 아래 줄이 모두 없다', () => {
    assert.doesNotMatch(explorer, /sourceLine|SourceLine|chart-card__source|price-source--page|home-prices__origin|home-prices__sep|출처:/)
  })

  it('문구 함수·값 이름 묶음·CSS가 없다', () => {
    for (const name of ['formatSourceLine', 'formatChartSourceLine', 'describeSource', 'formatCollectedAt']) assert.equal(priceFormat[name], undefined, name)
    assert.equal(priceFormat.DEFAULT_PRICE_WORDING.sourceLine, undefined)
    assert.equal(priceFormat.DEFAULT_PRICE_WORDING.chartSourceLine, undefined)
    assert.equal(synthetic.formatSyntheticSourceLine, undefined)
    assert.equal(synthetic.formatSyntheticChartSourceLine, undefined)
    assert.equal(synthetic.SYNTHETIC_PRICE_WORDING.sourceLine, undefined)
    assert.doesNotMatch(css, /home-prices__origin|home-prices__sep|chart-card__source|price-source--page/)
  })

  it('안내 문구는 출처가 화면 하단에 있다고 말한다(각 가격 영역이라 하지 않는다)', () => {
    assert.doesNotMatch(LIVE_PRICE_NOTICE, /각 가격 영역/)
    assert.match(LIVE_PRICE_NOTICE, /화면 하단/)
  })

  it('남긴 것: 그래프 카드의 관측 줄, "실제 값이 아님" 안내 띠', () => {
    assert.match(explorer, /class="price-source chart-card__count"/)
    assert.match(explorer, /class="notice notice--sample"/)
    assert.doesNotMatch(explorer, /home-prices__basis-inline|home-prices__lead/, '제목 옆 기준일·설명 줄은 없다(SCRUM-167)')
  })
})

describe('홈 가격 카드의 기준일 줄', () => {
  it('PC·모바일 모두 카드 맨 아래에 같은 꼴로 그리고 출처 문구·구분점이 붙지 않는다(SCRUM-167)', () => {
    assert.match(explorer, /<p v-if="latest\?\.baseDate" class="price-source home-prices__foot">\s*<span class="home-prices__basis"\s*>기준일 \{\{ formatDate\(latest\.baseDate\) \}\}<template v-if="comparisonText"> · \{\{ comparisonText \}\}<\/template><\/span\s*>\s*<\/p>/)
  })
})

describe('여백은 시안 값', () => {
  it('모바일 홈 가격 카드 아래 19px, 모바일 가격 화면 마지막 카드 아래 24px, PC 그래프 카드 아래 35px', () => {
    assert.match(css, /\.price-explorer--home \.home-prices \{\s*padding-bottom: 19px;/)
    assert.match(css, /#app:has\(\.price-explorer--prices \.price-actions \.ai-ask\) \.app-main \{\s*padding-bottom: 24px;/)
    assert.match(css, /\.app-main:has\(> \.price-page--prices\) \{\s*padding-top: 16px;\s*padding-bottom: 24px;/)
    assert.match(css, /\.price-page \.chart-card \{\s*padding-bottom: 35px;/)
  })
})

const SOURCE_RE = /출처: KAMIS 일별 소매가격 · 단위: 원\(KRW\)/

describe('사이트 하단 렌더링', () => {
  let vite
  const renderAt = async (path) => {
    const [{ default: SiteFooter }, { createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
      vite.ssrLoadModule('/src/components/common/SiteFooter.vue'),
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    const app = createSSRApp({ render: () => h(SiteFooter) })
    app.use(router)
    await router.push(path)
    return renderToString(app)
  }
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
  })
  after(() => vite?.close())

  it('PC 하단: 로고·서비스명, 출처 줄(한 번), 약관 링크 두 개', async () => {
    const html = await renderAt('/board')
    assert.match(html, /class="brand-mark"/)
    assert.match(html, /<span class="site-footer__name">Agrimate<\/span>/)
    assert.match(html, /<p class="site-footer__source">출처: KAMIS 일별 소매가격 · 단위: 원\(KRW\)<\/p>/)
    assert.equal((html.match(/출처/g) ?? []).length, 1)
    assert.match(html, /<a href="\/legal\/v1\/terms"[^>]*>이용약관<\/a>/)
    assert.match(html, /<a href="\/legal\/v1\/privacy"[^>]*>개인정보처리방침<\/a>/)
  })

  it('모바일 한 줄 표시 표지(site-footer--price)는 홈(/)·가격(/prices)에만 붙는다', async () => {
    for (const path of ['/', '/prices', '/prices/']) assert.match(await renderAt(path), /class="site-footer site-footer--price"/, path)
    for (const path of ['/board', '/challenges', '/profile', '/login', '/prices/extra', '/watch-groups']) {
      const html = await renderAt(path)
      assert.doesNotMatch(html, /site-footer--price/, path)
      assert.match(html, SOURCE_RE, `${path}: 문구는 PC용으로 DOM에 한 번(767px 이하에서는 숨김)`)
    }
  })

  it('CSS: 767px 이하에서는 기본 숨김, 표지가 있을 때만 출처 한 줄(12px·muted·가운데)이고 로고·링크는 숨긴다', () => {
    assert.match(css, /\.site-footer \{\s*display: none;\s*\}/)
    assert.match(css, /@media \(max-width: 767px\) \{\s*\.site-footer--price \{\s*display: block;/)
    assert.match(css, /\.site-footer--price \.site-footer__brand,\s*\.site-footer--price \.site-footer__links \{\s*display: none;/)
    assert.match(css, /\.site-footer--price \.site-footer__source \{[^}]*color: var\(--color-muted\);[^}]*font-size: 0\.75rem;[^}]*text-align: center;/)
    assert.doesNotMatch(css, /\.site-footer--price \{[^}]*background/)
  })

  it('CSS: 본문 아래 여백 0은 AI 버튼 요소가 없을 때와 숨겨진 상태 둘 다에 걸리고, 32px·24px·104px 규칙보다 뒤에 있다', () => {
    const none = '#app:has(.site-footer--price):not(:has(> .ai-fab)) .app-main:has(.price-page--home, .price-page--prices)'
    const hidden = '#app:has(.site-footer--price):has(.price-page--home .home-shortcut--ai, .price-explorer--prices .price-actions .ai-ask) .app-main:has(.price-page--home, .price-page--prices)'
    assert.ok(css.includes(`${none},\n  ${hidden} {\n    padding-bottom: 0;`))
    const zero = css.indexOf(hidden)
    for (const rule of ['#app:has(> .ai-fab) .app-main {', '#app:has(.price-explorer--prices .price-actions .ai-ask) .app-main {\n    padding-bottom: 24px;', '.ai-ask) .app-main {\n    padding-bottom: 32px;']) {
      const at = css.indexOf(rule)
      assert.ok(at >= 0 && at < zero, rule)
    }
    assert.equal(css.split(hidden).length, 2)
  })

  it('CSS: PC 하단 높이 60px, 출처 줄은 가운데에 늘어나고 약관 링크는 오른쪽에 붙는다', () => {
    assert.match(css, /\.site-footer__links \{[^}]*margin: 0 0 0 auto;/)
    assert.match(css, /min-height: 60px;/)
    assert.match(css, /\.site-footer__source \{\s*flex: 1 1 auto;[^}]*font-size: 0\.75rem;/)
  })
})

describe('출처 문구는 소스 한 곳', () => {
  it('src 안에서 "출처: KAMIS" 문구는 SiteFooter.vue에만 있다', () => {
    const hits = []
    const walk = (dir) => {
      for (const e of readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) walk(rel)
        else if (/\.(vue|js|css)$/.test(e.name) && read(rel).includes('출처: KAMIS')) hits.push(rel)
      }
    }
    walk('src')
    assert.deepEqual(hits, ['src/components/common/SiteFooter.vue'])
  })
})

describe('그대로 둔 곳', () => {
  it('관찰 그룹 상세의 안내 줄과 AI 근거 표기(KAMIS)는 남아 있다', () => {
    const watch = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(watch, /소매 시세\(KAMIS\) 기준, 원 단위/)
  })
})
