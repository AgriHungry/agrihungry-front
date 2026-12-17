import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import * as priceFormat from '../src/features/prices/priceFormat.js'
import * as synthetic from '../src/features/prices/syntheticPriceSource.js'
import { LIVE_PRICE_NOTICE } from '../src/features/prices/livePriceSource.js'

/**
 * SCRUM-159: 시안(v5.1)에는 홈·가격 화면과 사이트 하단에 가격 출처 줄이 없다. 지운 것과 남긴 것을 확인한다.
 * 위치·여백 값은 시안 tree에서 읽은 값(모바일 홈 카드 아래 19px, PC 그래프 카드 아래 35px, 모바일 가격 화면 24px)이다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const explorer = read('src/components/price/PriceExplorer.vue')
const css = read('src/styles/base.css')

describe('가격 출처 줄 코드가 없다', () => {
  it('화면 코드: 홈 카드·그래프 카드·빈 결과·모바일 맨 아래 줄이 모두 없다', () => {
    assert.doesNotMatch(explorer, /sourceLine|SourceLine|chart-card__source|price-source--page|home-prices__origin|home-prices__sep|출처:/)
    assert.doesNotMatch(read('src/components/common/SiteFooter.vue'), /site-footer__source|출처|KAMIS/)
  })

  it('문구 함수·값 이름 묶음·CSS가 없다', () => {
    for (const name of ['formatSourceLine', 'formatChartSourceLine', 'describeSource', 'formatCollectedAt']) assert.equal(priceFormat[name], undefined, name)
    assert.equal(priceFormat.DEFAULT_PRICE_WORDING.sourceLine, undefined)
    assert.equal(priceFormat.DEFAULT_PRICE_WORDING.chartSourceLine, undefined)
    assert.equal(synthetic.formatSyntheticSourceLine, undefined)
    assert.equal(synthetic.formatSyntheticChartSourceLine, undefined)
    assert.equal(synthetic.SYNTHETIC_PRICE_WORDING.sourceLine, undefined)
    assert.doesNotMatch(css, /site-footer__source|home-prices__origin|home-prices__sep|chart-card__source|price-source--page/)
  })

  it('안내 문구는 더 이상 출처가 각 영역에 표시된다고 말하지 않는다', () => {
    assert.doesNotMatch(LIVE_PRICE_NOTICE, /각 가격 영역/)
  })

  it('남긴 것: 그래프 카드의 관측 줄, "실제 값이 아님" 안내 띠', () => {
    assert.match(explorer, /class="price-source chart-card__count"/)
    assert.match(explorer, /class="notice notice--sample"/)
    assert.match(explorer, /home-prices__basis-inline/)
  })
})

describe('홈 가격 카드의 기준일 줄', () => {
  it('PC(wide)에서만 그리고 출처 문구·구분점이 붙지 않는다(모바일은 빈 문단도 없다)', () => {
    assert.match(explorer, /<p v-if="wide && latest\?\.baseDate" class="price-source home-prices__foot">\s*<span class="home-prices__basis"\s*>기준일 \{\{ formatDate\(latest\.baseDate\) \}\}<template v-if="comparisonText"> · \{\{ comparisonText \}\}<\/template><\/span\s*>\s*<\/p>/)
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

describe('사이트 하단 렌더링', () => {
  let vite
  let html
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ default: SiteFooter }, { createSSRApp, h }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
      vite.ssrLoadModule('/src/components/common/SiteFooter.vue'),
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    const app = createSSRApp({ render: () => h(SiteFooter) })
    app.use(router)
    await router.push('/')
    html = await renderToString(app)
  })
  after(() => vite?.close())

  it('"출처"가 없고 로고·서비스명·약관 링크 두 개만 있다', () => {
    assert.doesNotMatch(html, /출처|KAMIS|site-footer__source/)
    assert.match(html, /class="brand-mark"/)
    assert.match(html, /<span class="site-footer__name">Agrimate<\/span>/)
    assert.match(html, /<a href="\/legal\/v1\/terms"[^>]*>이용약관<\/a>/)
    assert.match(html, /<a href="\/legal\/v1\/privacy"[^>]*>개인정보처리방침<\/a>/)
  })

  it('약관 링크는 가운데 줄 없이도 오른쪽에 붙는다(auto 여백), 높이 60px, 767px 이하에는 없다', () => {
    assert.match(css, /\.site-footer__links \{[^}]*margin: 0 0 0 auto;/)
    assert.match(css, /min-height: 60px;/)
    assert.match(css, /\.site-footer \{\s*display: none;\s*\}/)
  })
})

describe('그대로 둔 곳', () => {
  it('관찰 그룹 상세의 안내 줄과 AI 근거 표기(KAMIS)는 남아 있다', () => {
    const watch = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(watch, /소매 시세\(KAMIS\) 기준, 원 단위/)
  })
})
