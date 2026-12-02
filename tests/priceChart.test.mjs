import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { priceAxisDomain, scalePriceY } from '../src/features/prices/priceFormat.js'

/**
 * 모든 값이 같은 시계열(0 포함)에서 y축 범위가 0이 되어 좌표가 NaN이 되던 문제 회귀 테스트.
 * PriceChart.vue를 Vite SSR로 실제 렌더링해 선·점·눈금 좌표가 유한한지 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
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
  const [{ default: PriceChart }, { createSSRApp, h }, { renderToString }] = await Promise.all([
    vite.ssrLoadModule('/src/components/price/PriceChart.vue'),
    import('vue'),
    import('vue/server-renderer'),
  ])
  render = (props) => renderToString(createSSRApp({ render: () => h(PriceChart, { label: '테스트', unit: 'kg', ...props }) }))
})
after(() => vite?.close())

const numbersIn = (html, re) => [...html.matchAll(re)].map((m) => m[1])
const pathCoords = (html) => numbersIn(html, /class="price-chart__line" d="([^"]*)"/g).flatMap((d) => d.match(/-?[\d.]+|NaN|Infinity/g))
const attrValues = (html, attr) => numbersIn(html, new RegExp(`\\s${attr}="([^"]*)"`, 'g'))
const yTickLabels = (html) =>
  numbersIn(html, /<text[^>]*text-anchor="end"[^>]*>\s*([^<]*?)\s*<\/text>/g)

function assertFiniteGeometry(html) {
  assert.doesNotMatch(html, /NaN|Infinity/)
  for (const v of [...pathCoords(html), ...attrValues(html, 'y1'), ...attrValues(html, 'y2'), ...attrValues(html, 'cy')]) {
    assert.ok(Number.isFinite(Number(v)), `유한하지 않은 좌표: ${v}`)
  }
}

const PLOT_TOP = 12
const PLOT_BOTTOM = 220 - 26

describe('PriceChart: 값이 모두 같은 시계열', () => {
  it('0이 이어지는 시계열은 유한한 좌표로 바닥(0) 위치에 선을 그리고 축은 0부터 시작한다', async () => {
    const html = await render({
      points: [
        { date: '2026-11-27', price: 0, status: 'TRADED' },
        { date: '2026-11-28', price: 0, status: 'TRADED' },
      ],
    })
    assertFiniteGeometry(html)
    const coords = pathCoords(html).map(Number)
    assert.equal(coords.length, 4)
    assert.equal(coords[1], PLOT_BOTTOM)
    assert.equal(coords[3], PLOT_BOTTOM)
    const ticks = yTickLabels(html)
    assert.equal(ticks[0], '0')
    assert.ok(ticks.length >= 2, '축 눈금이 두 개 이상이어야 한다')
    assert.ok(!ticks.some((t) => t.startsWith('-')), '가격 축이 음수로 내려가지 않는다')
  })

  it('0 하나뿐인 시계열은 유한한 점 하나를 그린다', async () => {
    const html = await render({ points: [{ date: '2026-11-28', price: 0, status: 'TRADED' }] })
    assertFiniteGeometry(html)
    const cy = attrValues(html, 'cy').map(Number)
    assert.deepEqual(cy, [PLOT_BOTTOM])
    assert.ok(attrValues(html, 'cx').every((x) => Number.isFinite(Number(x))))
  })

  it('양수 상수 시계열은 플롯 안쪽에 수평선을 그리고 값이 축 범위 안에 있다', async () => {
    const html = await render({
      points: [
        { date: '2026-11-26', price: 4300, status: 'TRADED' },
        { date: '2026-11-27', price: 4300, status: 'TRADED' },
        { date: '2026-11-28', price: 4300, status: 'TRADED' },
      ],
    })
    assertFiniteGeometry(html)
    const ys = pathCoords(html).map(Number).filter((_, i) => i % 2 === 1)
    assert.equal(new Set(ys).size, 1)
    assert.ok(ys[0] > PLOT_TOP && ys[0] < PLOT_BOTTOM, `y=${ys[0]}`)
  })

  it('상수 실측 + 같은 값의 예측도 유한한 좌표', async () => {
    const html = await render({
      points: [{ date: '2026-11-27', price: 0, status: 'TRADED' }],
      predictions: [{ date: '2026-11-28', price: 0 }],
    })
    assertFiniteGeometry(html)
  })
})

describe('priceAxisDomain / scalePriceY', () => {
  it('값이 없으면 null', () => {
    assert.equal(priceAxisDomain([]), null)
    assert.equal(priceAxisDomain([null, undefined, Number.NaN]), null)
  })

  for (const [name, values] of [
    ['0 상수', [0, 0]],
    ['0 하나', [0]],
    ['양수 상수', [4300, 4300]],
    ['음수 상수', [-50, -50]],
    ['일반 범위', [3200, 4100, 3900]],
  ]) {
    it(`${name}: max > min, 값이 범위 안, 좌표가 유한`, () => {
      const d = priceAxisDomain(values)
      assert.ok(d.max > d.min && d.step > 0)
      for (const v of values) {
        assert.ok(v >= d.min && v <= d.max)
        const y = scalePriceY(d, v, 12, 182)
        assert.ok(Number.isFinite(y) && y >= 12 && y <= 194)
      }
    })
  }

  it('0 이상 값의 축은 0 아래로 내려가지 않는다', () => {
    assert.equal(priceAxisDomain([0]).min, 0)
    assert.equal(priceAxisDomain([5]).min >= 0, true)
  })

  it('양수 상수의 범위는 기존과 같다 (±10% 후 눈금 정렬)', () => {
    assert.deepEqual(priceAxisDomain([4300]), { min: 3500, max: 5000, step: 500 })
  })
})
