import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { toChartPoints } from '../src/features/prices/priceFormat.js'

/**
 * SCRUM-86 3단계(가): 홈·가격 화면과 공통 상태 모양 회귀 테스트. 값은 전부 합성이다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const css = read('src/styles/base.css')

describe('색은 base.css 변수만 쓴다', () => {
  it('화면 컴포넌트의 style에 직접 쓴 색(#hex·rgb)이 없다', () => {
    for (const file of ['src/components/price/PriceChart.vue', 'src/components/price/PriceExplorer.vue', 'src/components/price/PricePage.vue']) {
      const style = read(file).match(/<style[\s\S]*?<\/style>/)?.[0] ?? ''
      assert.doesNotMatch(style, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, file)
    }
  })

  it('홈·가격·공통 상태 블록의 CSS에는 #hex 색이 하나도 없다', () => {
    const states = css.slice(css.indexOf('/* common states'), css.indexOf('/* table */'))
    const price = css.slice(css.indexOf('/* B1 홈'), css.indexOf('/* 주요 메뉴의 알림'))
    assert.ok(states.length > 500 && price.length > 2000, '블록을 찾지 못함')
    for (const block of [states, price]) assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/)
  })
})

describe('상승·하락은 색만으로 구분하지 않는다 (소스 확인)', () => {
  it('등락은 상승/하락 색 변수를 쓰고, 화면은 장식 화살표와 방향을 말하는 글자를 함께 낸다', () => {
    assert.match(css, /\[data-direction='up'\]:is\([^)]*\) \{\s*color: var\(--color-up\);/)
    assert.match(css, /\[data-direction='down'\]:is\([^)]*\) \{\s*color: var\(--color-down-text\);/)
    const format = read('src/features/prices/priceFormat.js')
    for (const mark of ['▲', '▼', '올랐어요', '내렸어요']) assert.ok(format.includes(mark), mark)
    // 수정 시안(SCRUM-156): 보이는 "▼ 60원"은 aria-hidden, 뜻("60원 내렸어요")은 visually-hidden으로 따로 읽힌다.
    for (const file of ['PriceExplorer', 'PriceLatestSummary']) {
      const source = read(`src/components/price/${file}.vue`)
      assert.match(source, /aria-hidden="true"[^>]*>\{\{ change\.shown \}\}/)
      assert.match(source, /class="visually-hidden"[^>]*>(?:<template[^>]*>[^<]*<\/template>)?\{\{ change\.text \}\}/)
    }
  })
})

describe('차트·예측 안내 렌더링', () => {
  let vite
  let render
  before(async () => {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'error',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
    })
    const [{ createSSRApp, h }, { renderToString }] = await Promise.all([import('vue'), import('vue/server-renderer')])
    render = async (file, props) => {
      const { default: Component } = await vite.ssrLoadModule(`/src/components/price/${file}.vue`)
      return renderToString(createSSRApp({ render: () => h(Component, props) }))
    }
  })
  after(() => vite?.close())

  const days = ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']
  const points = (price) => toChartPoints(days.map((date, i) => ({ date, price: price + i * 1000, status: 'TRADED' })))

  it('예측이 없으면(운영 기본) 예측선·예측 점·예측 범례를 그리지 않는다', async () => {
    const html = await render('PriceChart', { label: '합성', unit: '1kg', points: points(2000), predictions: [] })
    assert.doesNotMatch(html, /price-chart__prediction/)
    assert.doesNotMatch(html, /swatch--prediction/)
    assert.match(html, /class="price-chart__line"/)
  })

  it('가격이 커서 눈금 글자가 길어져도 왼쪽 여백이 글자를 가두지 않는다', async () => {
    const html = await render('PriceChart', { label: '합성', unit: '10kg', points: points(120000), predictions: [] })
    const ys = [...html.matchAll(/<text x="([\d.]+)"[^>]*text-anchor="end"[^>]*>\s*([\d,]+)\s*</g)].map((m) => ({ x: Number(m[1]), len: m[2].length }))
    assert.ok(ys.length > 0)
    // 글자 오른쪽 끝(x)이 12px 글자 폭(글자당 약 7px) 이상이어야 왼쪽이 잘리지 않는다.
    for (const y of ys) assert.ok(y.x >= y.len * 7, `${y.len}자 눈금의 여백 ${y.x}px`)
  })

  it('날짜 눈금은 12px 글자가 겹치지 않을 만큼 떨어져 있다', async () => {
    const wide = Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, price: 1000 + i, status: 'TRADED' }))
    const html = await render('PriceChart', { label: '합성', unit: '1kg', points: toChartPoints(wide), predictions: [] })
    const xs = [...html.matchAll(/<text x="([\d.]+)" y="184" text-anchor="(\w+)"[^>]*>/g)].map((m) => ({ x: Number(m[1]), a: m[2] }))
    assert.ok(xs.length >= 2)
    const span = (t) => (t.a === 'start' ? [t.x, t.x + 34] : t.a === 'end' ? [t.x - 34, t.x] : [t.x - 17, t.x + 17])
    for (let i = 1; i < xs.length; i += 1) assert.ok(span(xs[i])[0] >= span(xs[i - 1])[1], '눈금 글자가 겹침')
  })

  it('예측 미제공(unavailable)은 안내 문장만 낸다', async () => {
    const html = await render('PredictionStatus', {
      view: { kind: 'unavailable', title: '가격 예측은 현재 제공되지 않습니다', message: '', retryable: false, points: [] },
    })
    assert.match(html, /data-prediction-state="unavailable"/)
    assert.match(html, /가격 예측은 현재 제공되지 않습니다/)
    assert.doesNotMatch(html, /<button/)
  })
})
