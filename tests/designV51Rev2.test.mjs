import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import {
  FAINT_GAP_DAYS,
  describeActualOn,
  describeChange,
  formatRateAbs,
  itemMeta,
  toActualLine,
  toLineSegments,
} from '../src/features/prices/priceFormat.js'

/**
 * SCRUM-156: v5.1 수정 시안(2026-12-17) 2차 — 홈·가격. 값은 전부 합성이다.
 * 그래프 선 잇기·빈 날짜 안내(순수 함수 + 실제 PriceChart 렌더), 일별 표, 가격 요약, 품종·등급 표기, 홈 머리·지역 선택 CSS.
 * 지역 선택 창의 동작(열기·고르기·닫기·초점)과 가격 줄의 변동 표시는 mobilePriceHome.test.mjs가 실제 렌더러로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const day = (n) => `2026-11-${String(n).padStart(2, '0')}`
const pt = (n, price) => ({ date: day(n), price, status: price === null ? 'NO_TRADE' : 'TRADED' })

describe('그래프 선: 빈 날을 건너 이어 그린다 (사용자 결정 2026-12-17)', () => {
  it('하루 빈 날(값 없음)을 사이에 둬도 앞뒤 실제 값을 한 실선으로 잇는다', () => {
    const pieces = toActualLine([pt(1, 100), pt(2, null), pt(3, 120)])
    assert.deepEqual(pieces, [{ faint: false, points: [{ date: day(1), price: 100 }, { date: day(3), price: 120 }] }])
  })

  it('응답에 없는 날짜가 끼어도(여러 날 빈 구간, 7일 이하) 같은 실선이다', () => {
    const pieces = toActualLine([pt(1, 100), pt(4, 110), pt(11, 130)]) // 간격 3일, 7일
    assert.equal(FAINT_GAP_DAYS, 7)
    assert.equal(pieces.length, 1)
    assert.equal(pieces[0].faint, false)
    assert.deepEqual(pieces[0].points.map((p) => p.date), [day(1), day(4), day(11)])
  })

  it('이어진 두 실제 값 사이가 7일을 넘으면 그 구간만 옅은 선이다(앞뒤는 실선)', () => {
    const pieces = toActualLine([pt(1, 100), pt(2, 101), pt(10, 105), pt(11, 106)]) // 2 → 10: 8일
    assert.deepEqual(
      pieces.map((p) => [p.faint, p.points.map((x) => x.date)]),
      [
        [false, [day(1), day(2)]],
        [true, [day(2), day(10)]],
        [false, [day(10), day(11)]],
      ],
    )
  })

  it('실제 값이 하나뿐이면 점 하나이고, 값이 없으면 아무것도 그리지 않는다', () => {
    assert.deepEqual(toActualLine([pt(1, null), pt(2, 100), pt(3, null)]), [{ faint: false, points: [{ date: day(2), price: 100 }] }])
    assert.deepEqual(toActualLine([pt(1, null), pt(2, null)]), [])
    assert.deepEqual(toActualLine([]), [])
  })

  it('옅은 구간 옆의 외톨이 값은 점으로 남는다', () => {
    const pieces = toActualLine([pt(1, 100), pt(12, 110)])
    assert.deepEqual(pieces.map((p) => [p.faint, p.points.length]), [[false, 1], [true, 2], [false, 1]])
  })

  it('예측 선에 쓰는 toLineSegments는 그대로다(하루 빈 날에서 끊는다)', () => {
    assert.equal(toLineSegments([pt(1, 100), pt(2, null), pt(3, 120)]).length, 2)
    assert.equal(toLineSegments([pt(1, 100), pt(3, 120)]).length, 2)
  })

  it('빈 날짜를 가리키면 "거래 없음"이고, 값을 지어내지 않으며, 기간 밖은 말하지 않는다', () => {
    const points = [pt(1, 100), pt(2, null), pt(5, 130)]
    assert.equal(describeActualOn(points, day(2)), '거래 없음', '값이 null인 날')
    assert.equal(describeActualOn(points, day(3)), '거래 없음', '응답에 없는 날')
    assert.equal(describeActualOn(points, day(1)), '100원')
    assert.equal(describeActualOn(points, day(7)), null, '마지막 관측 뒤')
    assert.equal(describeActualOn([], day(1)), null)
  })
})

describe('PriceChart 렌더: 선 잇기와 안내 문구', () => {
  let vite
  let render
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ default: PriceChart }, { createSSRApp, h }, { renderToString }] = await Promise.all([
      vite.ssrLoadModule('/src/components/price/PriceChart.vue'),
      import('vue'),
      import('vue/server-renderer'),
    ])
    render = (props) => renderToString(createSSRApp({ render: () => h(PriceChart, { label: '테스트', unit: 'kg', ...props }) }))
  })
  after(() => vite?.close())
  const paths = (html, cls) => [...html.matchAll(new RegExp(`class="${cls}" d="([^"]*)"`, 'g'))].map((m) => m[1])
  const count = (html, re) => (html.match(re) ?? []).length

  it('하루 빈 날: 선 하나(두 점)로 이어지고 점·띠로만 남지 않는다. 값 없는 날의 회색 띠는 그대로다', async () => {
    const html = await render({ points: [pt(1, 100), pt(2, null), pt(3, 120)] })
    const solid = paths(html, 'price-chart__line')
    assert.equal(solid.length, 1)
    assert.equal(solid[0].match(/[ML]/g).length, 2)
    assert.equal(count(html, /price-chart__dot/g), 0)
    assert.equal(count(html, /class="price-chart__missing"/g), 1)
    assert.match(html, /앞뒤 값을 이어서 그림/)
  })

  it('7일 초과 구간: 그 구간만 옅은 선이고, 범례와 안내 글에도 나온다', async () => {
    const html = await render({ points: [pt(1, 100), pt(2, 101), pt(12, 105), pt(13, 106)] })
    assert.equal(paths(html, 'price-chart__line').length, 2)
    assert.equal(paths(html, 'price-chart__line price-chart__line--faint').length, 1)
    assert.match(html, /7일 넘게 값이 없는 구간/)
    const calm = await render({ points: [pt(1, 100), pt(2, null), pt(8, 105)] }) // 1일 → 8일: 간격이 딱 7일이면 실선
    assert.equal(count(calm, /price-chart__line--faint/g), 0)
  })

  it('실제 값이 하나뿐이면 점으로 보인다', async () => {
    const html = await render({ points: [pt(1, null), pt(2, 100), pt(3, null)] })
    assert.equal(paths(html, 'price-chart__line').length, 0)
    assert.equal(count(html, /class="price-chart__dot"/g), 1)
  })

  it('옅은 선은 같은 색에 낮은 투명도이고 색은 변수만 쓴다', () => {
    const vue = read('src/components/price/PriceChart.vue')
    assert.match(vue, /\.price-chart__line--faint \{\s*stroke-opacity: 0\.35;/)
    assert.doesNotMatch(vue.slice(vue.indexOf('<style')), /#[0-9a-fA-F]{3,8}\b|rgb\(/)
  })
})

describe('가격 요약·변동 표기', () => {
  const ctx = { date: '2026-12-11', comparisonDate: '2026-12-10' }
  it('보이는 글자(shown)와 읽는 글(text)이 나뉘고, 같으면 "-"이다', () => {
    assert.equal(describeChange(-60, ctx).shown, '▼ 60원')
    assert.equal(describeChange(120, ctx).shown, '▲ 120원')
    assert.equal(describeChange(0, ctx).shown, '-')
    assert.equal(describeChange(0, ctx).text, '어제와 같아요')
    assert.equal(formatRateAbs(-2.35), '2.4%')
    assert.equal(formatRateAbs(null), '')
  })

  let vite
  let render
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ createSSRApp, h }, { renderToString }, summary, table, prediction] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      vite.ssrLoadModule('/src/components/price/PriceLatestSummary.vue'),
      vite.ssrLoadModule('/src/components/price/PriceTable.vue'),
      vite.ssrLoadModule('/src/components/price/PredictionStatus.vue'),
    ])
    const components = { summary: summary.default, table: table.default, prediction: prediction.default }
    render = (name, props) => renderToString(createSSRApp({ render: () => h(components[name], props) })).then((html) => html.replace(/<!--[^>]*-->/g, ''))
  })
  after(() => vite?.close())

  const latest = { date: '2026-12-11', price: 2000, status: 'TRADED', comparisonDate: '2026-12-10', changeAmount: -60, changeRate: -2.4 }
  const range = { min: { price: 1900, date: '2026-12-02' }, max: { price: 2100, date: '2026-11-24' } }
  const base = { latest, summary: range, periodLabel: '3개월', priceWord: '소매가격' }

  it('모바일: "소매가격 (12.11 기준)", 큰 가격, "전날보다 ▼ 60원 (2.4%)" — 전날보다만 회색이고 뜻은 읽히게만 있다', async () => {
    const html = await render('summary', base)
    assert.match(html, /소매가격 \(12\.11 기준\)/)
    assert.match(html, /class="price-latest__than" aria-hidden="true">전날보다 <\/span>/)
    assert.match(html, /aria-hidden="true" class="price-latest__shown">▼ 60원 \(2\.4%\)<\/span>/)
    assert.match(html, /class="visually-hidden">전날보다 60원 내렸어요 \(2\.4%\)<\/span>/)
    assert.match(html, /3개월 최저<\/dt>\s*<dd><strong>1,900원<\/strong><small>12\.02<\/small>/)
    assert.doesNotMatch(html, /과 비교/)
  })

  it('PC: "최신 소매가격 · 12.11 기준", "▼ 60원"과 "전날(12.10)과 비교"(등락률 없음), 3개월 최저·최고', async () => {
    const html = await render('summary', { ...base, wide: true })
    assert.match(html, /최신 소매가격 · 12\.11 기준/)
    assert.match(html, /aria-hidden="true" class="price-latest__shown">▼ 60원<\/span>/)
    assert.match(html, /<p class="price-latest__basis">전날\(12\.10\)과 비교<\/p>/)
    assert.doesNotMatch(html, /price-latest__than/)
    assert.doesNotMatch(html.replace(/<span class="visually-hidden">.*?<\/span>/g, ''), /2\.4%/, '보이는 글자에는 등락률이 없다')
    assert.match(html, /3개월 최고<\/dt>\s*<dd><strong>2,100원<\/strong><small>11\.24<\/small>/)
  })

  it('같으면 화면에는 "-"이고 읽는 글은 "어제와 같아요"이다', async () => {
    const html = await render('summary', { ...base, latest: { ...latest, changeAmount: 0 } })
    assert.match(html, /aria-hidden="true" class="price-latest__shown">-<\/span>/)
    assert.match(html, /class="visually-hidden">어제와 같아요<\/span>/)
  })

  const actual = [pt(11, 2490), pt(10, 2550), pt(9, null), pt(8, 2520)].map((p) => ({ ...p })).reverse()
  const predictions = [
    { date: day(14), price: 2500, lowerBound: 2440, upperBound: 2580 },
    { date: day(20), price: 2510, lowerBound: 2380, upperBound: 2690 },
  ]
  const rowsOf = (html) => [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((m) => m[1].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'))

  it('일별 표: 예측 행(상태 "예측")과 실제 행 사이에 초록 구분선과 "오늘" 라벨이 한 번 있다', async () => {
    const html = await render('table', { points: actual, predictions, caption: '합성 표', subtitle: '품목하나 1kg, 가시' })
    const trs = [...html.matchAll(/<tr( class="([^"]*)")?[^>]*>/g)].map((m) => m[2] ?? '')
    const todayAt = trs.indexOf('price-table__today')
    assert.ok(todayAt > 0)
    assert.equal(trs.filter((c) => c === 'price-table__today').length, 1)
    assert.match(trs[todayAt - 1], /is-prediction/)
    assert.match(trs[todayAt - 1], /is-before-today/)
    assert.doesNotMatch(trs[todayAt + 1], /is-prediction/)
    assert.match(html, /<tr class="price-table__today"><td colspan="3"><span class="price-table__today-label">오늘<\/span><\/td><\/tr>/)
    assert.match(html, /<span class="price-table__tag">예측<span class="visually-hidden"> · 참고용<\/span><\/span>/)
    assert.doesNotMatch(html, /예측 · 참고용<\/span><\/span>/)
  })

  it('예측 행이 없으면 구분선도 없다', async () => {
    const html = await render('table', { points: actual, predictions: [], caption: '합성 표' })
    assert.doesNotMatch(html, /price-table__today/)
  })

  it('모바일: 제목 아래 "품목 단위, 지역" 줄, 값이 없는 날은 상태 "거래 없음"·가격 "–", 펼침 글자는 "58일 펼치기" 모양', async () => {
    const html = await render('table', { points: actual, predictions: [], caption: '합성 표', subtitle: '품목하나 1kg, 가시' })
    assert.match(html, /<p class="price-table__subtitle">품목하나 1kg, 가시<\/p>/)
    const rows = rowsOf(html)
    const missing = rows.find((r) => r.includes('거래 없음'))
    assert.ok(missing, rows.join('\n'))
    assert.match(missing, /^\|11\.09\|거래 없음\|\s*\(미거래\)\|–\|$/)
    assert.doesNotMatch(html, /자료 없음|값 없음/)
    assert.match(html, /4일(?:<!---->)?\s*<span class="price-table__toggle" aria-hidden="true">\s*<span class="price-table__open">펼치기<\/span>/)
    assert.doesNotMatch(html, /· <span class="price-table__open"/)
  })

  it('PC: 제목 아래 줄이 없고, 값이 없는 날은 지금 문구 "자료 없음"·"값 없음"이다', async () => {
    const html = await render('table', { points: actual, predictions: [], caption: '합성 표', subtitle: '품목하나 1kg, 가시', wide: true })
    assert.doesNotMatch(html, /price-table__subtitle/)
    const missing = rowsOf(html).find((r) => r.includes('자료 없음'))
    assert.match(missing, /^\|11\.09\|자료 없음\|\s*\(미거래\)\|값 없음\|/)
    assert.doesNotMatch(html, /거래 없음/)
  })

  it('예측 가격 카드: 모바일 제목 "예측 가격", PC "가격 예측", 기준일 줄에 "범위는 10~90% 구간"', async () => {
    const view = { kind: 'available', title: '참고용 예측', message: '안내', points: [{ date: day(14), price: 1 }], rows: [], basis: '무시', baseDate: '2026-12-14', rangeNote: '범위는 10~90% 구간', notes: [], model: null }
    const mobile = await render('prediction', { view })
    assert.match(mobile, /<strong>예측 가격<\/strong>\s*<span class="prediction-card__tag">참고용<\/span>/)
    assert.match(mobile, /예측 기준일 2026\.12\.14\. 범위는 10~90% 구간/)
    const pc = await render('prediction', { view, wide: true })
    assert.match(pc, /<strong>가격 예측<\/strong>/)
    assert.match(pc, /예측 기준일 2026\.12\.14 · 범위는 10~90% 구간/)
    assert.doesNotMatch(await render('prediction', { view: { ...view, rangeNote: '' } }), /10~90%/)
  })
})

describe('품종·등급 표기 (itemMeta)', () => {
  const a = { name: '품목하나', kind: '품목하나', grade: '상품', unit: '1kg' }
  it('이름이 겹치지 않으면 단위만이다(시안에는 "상품"·"후지"가 없다)', () => {
    assert.equal(itemMeta(a, [a, { name: '품목둘', kind: '갑', grade: '상품' }]), '1kg')
    const lone = { ...a, kind: '갑종' }
    assert.equal(itemMeta(lone, [lone]), '1kg', '혼자 있으면 종류도 뺀다')
  })
  it('이름이 같은 품목이 있으면 서로 다른 것만 단위 앞에 붙인다', () => {
    const b = { ...a, kind: '갑종' }
    const c = { ...a, kind: '을종' }
    assert.equal(itemMeta(b, [b, c]), '갑종 · 1kg')
    const d = { ...a, grade: '특' }
    assert.equal(itemMeta(d, [a, d]), '특 · 1kg')
    assert.equal(itemMeta(a, [a, d]), '상품 · 1kg')
  })
  it('가격 줄처럼 단위를 따로 받을 수 있다', () => {
    assert.equal(itemMeta(a, [a], '10개'), '10개')
  })
})

describe('홈 머리·지역 선택·파비콘 (소스 확인)', () => {
  const css = read('src/styles/base.css')
  it('홈 머리는 초록 그라데이션이고 높이는 모바일 334px(시안 378px−상태줄 44px)·PC 460px이다', () => {
    assert.match(css, /\.home-head \{\s*height: 270px;/)
    assert.match(css, /\.home-head::before \{[^}]*linear-gradient\(180deg, var\(--color-primary\) 0, var\(--color-primary\) 37%, var\(--color-bg\) 100%\)/)
    assert.match(css, /\.home-head \{\s*height: 460px;/)
    assert.match(css, /var\(--color-primary\) 54%, var\(--color-bg\) 100%\)/)
  })
  it('홈 머리 글: 제목 "농산물 가격을 한눈에", 부제는 모바일 마침표 없음·PC 마침표 있음, 출처 줄 없음', () => {
    const view = read('src/views/home/HomeView.vue')
    assert.match(view, /title="농산물 가격을 한눈에"/)
    assert.match(view, /wide \? '출하 전에 시세부터 확인하세요\.' : '출하 전에 시세부터 확인하세요'/)
    const head = read('src/components/home/HomeHead.vue')
    assert.doesNotMatch(head, /KAMIS|home-head__source|showSource/)
  })
  it('지역 선택 창은 품목 선택 창과 같은 시트·대화상자이고 3열(모바일)·4열(PC)이다', () => {
    assert.match(read('src/components/price/RegionSheet.vue'), /class="item-sheet item-picker region-sheet"/)
    assert.match(css, /\.region-sheet \.item-sheet__list \{\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/)
    assert.match(css, /\.region-sheet \.item-sheet__list \{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/)
  })
  it('출처(KAMIS) 줄은 홈 가격 카드 아래와 가격 흐름 카드에 남는다', () => {
    const explorer = read('src/components/price/PriceExplorer.vue')
    assert.match(explorer, /class="home-prices__origin">\{\{ wording\.sourceLine\(latest\) \}\}/)
    assert.match(explorer, /formatDate\(data\.request\.from\)[^\n]*wording\.sourceLine\(data\)/)
  })
})
