import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { DEFAULT_PRICE_WORDING, formatChartSourceLine } from '../src/features/prices/priceFormat.js'
import { SYNTHETIC_PRICE_WORDING } from '../src/features/prices/syntheticPriceSource.js'

/**
 * SCRUM-158: v5.1 수정 시안(2026-12-17) 4차 — 운영 재측정에서 나온 차이. 값은 전부 합성이다.
 * 글 형식·이름표·읽히는 이름은 실제 렌더링으로, 위치·크기·숨김 조건은 CSS 소스 규칙으로 확인한다.
 * 실제 위치는 개발 서버(mock)에서 재서 .claude/scrum158-report/report.md에 적었다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
/** 선택자로 시작하는 첫 규칙의 본문 (from 뒤에서 찾는다) */
const rule = (source, selector, from = 0) => {
  const at = source.indexOf(`${selector} {`, from)
  assert.ok(at >= 0, `${selector} 규칙이 있어야 한다`)
  return source.slice(at, source.indexOf('}', at))
}
/** @media 머리글로 시작하는 블록 전체(중괄호 짝 맞춤) */
const mediaBlock = (source, header, from = 0) => {
  const at = source.indexOf(header, from)
  assert.ok(at >= 0, `${header} 블록이 있어야 한다`)
  let depth = 0
  for (let i = source.indexOf('{', at); i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(at, i + 1)
  }
  throw new Error('닫히지 않은 블록')
}

describe('그래프 아래 출처 한 줄 (formatChartSourceLine)', () => {
  const META = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW', baseDate: '2026-12-11', collectedAt: null, prices: [{}] }

  it('수집 시각이 없으면 "출처: KAMIS 일별 소매가격"만 있고 단위·수집 안내는 없다', () => {
    const line = formatChartSourceLine(META)
    assert.equal(line, '출처: KAMIS 일별 소매가격')
    assert.doesNotMatch(line, /단위|원\(KRW\)|수집 시각 정보 없음/)
  })

  it('수집 시각이 있을 때만 출처 줄 뒤에 붙인다', () => {
    assert.equal(formatChartSourceLine({ ...META, collectedAt: '2026-12-11T00:10:00Z' }), '출처: KAMIS 일별 소매가격 · 수집 2026.12.11 09:10')
  })

  it('자료가 전혀 없을 때만 "아직 수집된 값 없음"이고, 응답이 없으면 빈 줄이다', () => {
    assert.equal(formatChartSourceLine({ ...META, baseDate: null, prices: [] }), '출처: KAMIS 일별 소매가격 · 아직 수집된 값 없음')
    assert.equal(formatChartSourceLine(null), '')
  })

  it('값 이름 묶음에 chartSourceLine이 있다: 기본은 위 형식, 합성 시연은 합성임을 밝히고 단위·수집 시각을 두지 않는다', () => {
    assert.equal(DEFAULT_PRICE_WORDING.chartSourceLine, formatChartSourceLine)
    const synthetic = SYNTHETIC_PRICE_WORDING.chartSourceLine({ baseDate: '2026-12-11', prices: [{}] })
    assert.equal(synthetic, '출처: 합성 시험 데이터(SYNTHETIC) · 실제 가격 아님')
  })

  it('가격 화면은 그래프 아래에 "관측 N일 / 기준일 …"와 출처 한 줄만 둔다(기간·단위 줄 없음)', () => {
    const explorer = read('src/components/price/PriceExplorer.vue')
    assert.match(explorer, /관측 \{\{ points\.length \}\}일<template v-if="seriesLatest\?\.date"> \/ 기준일 \{\{ formatDate\(seriesLatest\.date\) \}\}<\/template>/)
    assert.match(explorer, /<p v-if="wide" class="price-source chart-card__source">\{\{ wording\.chartSourceLine\(data\) \}\}<\/p>/)
    assert.doesNotMatch(explorer, /formatDate\(data\.request\.from\)/)
  })
})

describe('렌더링: 예측 카드의 모델 줄, 관측 없음 칸', () => {
  let vite
  let render
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ default: PredictionStatus }, { default: WatchActualPanel }, { createSSRApp, h }, { renderToString }] = await Promise.all([
      vite.ssrLoadModule('/src/components/price/PredictionStatus.vue'),
      vite.ssrLoadModule('/src/components/watch/WatchActualPanel.vue'),
      import('vue'),
      import('vue/server-renderer'),
    ])
    render = (component, props) => renderToString(createSSRApp({ render: () => h(component, props) })).then((html) => html.replace(/<!--[^>]*-->/g, ''))
    render.prediction = (props) => render(PredictionStatus, props)
    render.actual = (props) => render(WatchActualPanel, props)
  })
  after(() => vite?.close())

  const view = (model) => ({
    kind: 'available',
    points: [],
    rows: [],
    baseDate: '2026-12-14',
    rangeNote: '범위는 10~90% 구간',
    message: '과거 가격으로 계산한 범위예요.',
    notes: [],
    model,
  })
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

  it('예측 모델 이름은 화면에 없고 카드의 data-model 속성으로만 남는다', async () => {
    const html = await render.prediction({ view: view('v1') })
    assert.doesNotMatch(text(html), /예측 모델/)
    assert.doesNotMatch(html, /prediction-card__model/)
    assert.match(html, /class="prediction-card" data-model="v1"/)
    assert.match(text(html), /예측 기준일 2026\.12\.14\. 범위는 10~90% 구간/)
  })

  it('모델 이름이 없으면 data-model도 없다', async () => {
    const html = await render.prediction({ view: view(null) })
    assert.doesNotMatch(html, /data-model/)
  })

  it('오늘까지의 날짜에 대한 예측 안내는 해당할 때 그대로 나온다', async () => {
    const html = await render.prediction({ view: { ...view('v1'), notes: ['차트 설명.', '오늘까지의 날짜에 대한 예측 2건이 포함되어 있습니다.'] } })
    assert.match(text(html), /오늘까지의 날짜에 대한 예측 2건이 포함되어 있습니다\./)
  })

  const base = { date: '2026-12-01', price: 2500 }
  const noNew = { status: 'NO_NEW_OBSERVATION', base, latest: base, changeAmount: null, changeRate: null }

  it('등록 뒤 새 관측이 없으면 이름표는 "등록할 때와 비교", 값은 "-", 읽히는 이름은 "등록한 뒤 새 관측 없음"이다', async () => {
    const html = await render.actual({ actual: noNew, unit: '1kg', today: '2026-12-12' })
    assert.match(html, /class="watch-actual__basis">등록할 때와 비교</)
    assert.match(html, /data-testid="actual-status">\s*<span aria-hidden="true">-<\/span><span class="visually-hidden">등록한 뒤 새 관측 없음<\/span>\s*<\/p>/)
    assert.doesNotMatch(html, /등록 후 새 관측 없음/)
    assert.match(html, /등록한 뒤로 새로 관측된 소매 시세가 아직 없어요\./) // 아래 안내 문장은 그대로
  })

  it('다른 상태는 그대로다: 오름은 변화량과 이름표, 가격 정보 없음은 이름표 없이 글자만', async () => {
    const up = await render.actual({ actual: { status: 'UP', base, latest: { date: '2026-12-10', price: 2900 }, changeAmount: 400, changeRate: 16 }, unit: '1kg', today: '2026-12-12' })
    assert.match(up, /class="watch-actual__basis">등록할 때와 비교/)
    assert.doesNotMatch(up, /aria-hidden="true">-</)
    const none = await render.actual({ actual: { status: 'NO_PRICE', base: null, latest: null, changeAmount: null, changeRate: null }, unit: '1kg' })
    assert.doesNotMatch(none, /watch-actual__basis/)
    assert.match(text(none), /가격 정보 없음/)
  })
})

describe('떠 있는 AI 버튼의 숨김 조건 (모바일 홈·가격)', () => {
  const hide = mediaBlock(css, '@media (max-width: 767px) {\n  #app:has(.price-page--home .home-shortcut--ai')

  it('767px 이하에서만, 다른 길(홈의 바로가기 카드 · 가격의 "이 시세 물어보기")이 있을 때만 숨긴다', () => {
    assert.match(hide, /#app:has\(\.price-page--home \.home-shortcut--ai, \.price-explorer--prices \.price-actions \.ai-ask\) > \.ai-fab \{\s*display: none;/)
    // 숨기는 규칙은 이 한 곳뿐이고, 폭 조건 밖(PC)에는 없다
    assert.equal(css.split('> .ai-fab {').filter((part) => /display: none/.test(part.slice(0, 40))).length, 1)
  })

  it('숨기면 버튼 자리로 둔 아래 여백도 기본값(32px)으로 되돌린다', () => {
    assert.match(hide, /\.app-main \{\s*padding-bottom: 32px;/)
    assert.match(css, /#app:has\(> \.ai-fab\) \.app-main \{\s*padding-bottom: 104px;/)
  })

  it('두 길은 실제 화면에 있다: 홈 바로가기는 AI 스위치가 켜졌을 때, "이 시세 물어보기"는 가격 내용이 있을 때', () => {
    assert.match(read('src/components/home/HomeShortcuts.vue'), /<li v-if="aiOn">\s*<a :href="AI_PATH" class="home-shortcut home-shortcut--ai"/)
    assert.match(read('src/components/price/PriceExplorer.vue'), /const canAsk = computed\(\(\) => env\.aiChat && hasContent\(shown\.value\.status\)/)
    assert.match(read('src/components/ai/AiEntry.vue'), /route\.name === 'home' \|\| route\.name === 'prices'/) // 다른 화면은 버튼이 원래 없다
  })
})

describe('모바일 하단 탭 · 홈 가격 줄', () => {
  it('하단 탭은 좌우 여백 없이 폭을 다섯 칸으로 나눈다(안전 영역만 남김)', () => {
    const mobile = mediaBlock(css, '@media (max-width: 767px) {\n  #app {')
    const nav = rule(mobile, '  .main-nav')
    assert.match(nav, /padding: 6px env\(safe-area-inset-right, 0px\) calc\(6px \+ env\(safe-area-inset-bottom, 0px\)\) env\(safe-area-inset-left, 0px\);/)
    assert.doesNotMatch(nav, /4px \+ env/)
    assert.match(rule(mobile, '  .main-nav .nav-list'), /grid-auto-columns: minmax\(0, 1fr\)/)
    assert.match(rule(mobile, '  .main-nav .nav-link'), /min-height: 56px/) // 누르는 영역 높이는 그대로
  })

  it('홈 가격 줄: 품목명은 줄 위에서 20px(두 줄 높이의 가운데가 아님), 품목명과 단위 사이 6px, PC는 그대로', () => {
    const name = rule(css, '.home-prices .latest-row__name', css.indexOf('/* 홈 가격 줄: 모바일은'))
    assert.match(name, /align-items: center;\s*gap: 6px;\s*align-self: start;[^}]*padding-top: 13px;/)
    const pc = mediaBlock(css, '@media (min-width: 768px) {\n  .home-prices .latest-row__name {')
    assert.match(rule(pc, '  .home-prices .latest-row__name'), /align-self: stretch;/)
  })
})

describe('가격 화면 모바일·PC 치수', () => {
  it('모바일: 요약 카드 아래 여백 36px, 범례는 그래프 아래 11px, 그래프 카드 아래 15px', () => {
    const block = mediaBlock(css, '@media (max-width: 767px) {\n  .app-main:has(> .price-page--prices)')
    assert.match(rule(block, '  .price-explorer--prices .price-top'), /padding-bottom: 36px;/)
    assert.match(rule(block, '  .price-explorer--prices .chart-card .price-chart__legend'), /margin-top: 11px;/)
    assert.match(rule(block, '  .price-explorer--prices .chart-card'), /padding-bottom: 15px;/)
    assert.doesNotMatch(block, /chart-card__count \{\s*position: relative;\s*top: 2px/)
  })

  it('PC: 제목 아래 첫 카드까지 33px(시안 제목 끝 155 → 카드 188), 다른 화면의 제목 간격은 건드리지 않는다', () => {
    assert.match(rule(css, '  .price-page .price-page__head .page-title', css.indexOf('/* 가격 화면 768px 이상')), /margin: 0 0 33px;/)
    assert.match(rule(css, '.page-title'), /margin: 4px 0 8px;/)
  })

  it('PC: 일별 표 "더 보기"는 15px', () => {
    const block = mediaBlock(css, '@media (min-width: 768px) {\n  /* 일별 표의 "더 보기"는 시안 15px')
    assert.match(rule(block, '  .price-table .price-more'), /font-size: 0\.9375rem;/)
  })

  it('PC 범례: 글자 x가 182·286·360이 되도록 막대 오른쪽 여백 8px(기본 6px보다 뒤에 오는 선택자), 칸 간격 29px', () => {
    const chart = read('src/components/price/PriceChart.vue')
    assert.match(chart, /column-gap: 29px;/)
    assert.match(chart, /\.price-chart__legend \.swatch \{\s*margin-right: 8px;/)
    assert.ok(chart.indexOf('.price-chart__legend .swatch {') < chart.indexOf('\n.swatch {\n  display: inline-block;'), '기본 규칙보다 선택자가 높아야 한다')
  })
})

describe('PC 홈·프로필·챌린지', () => {
  it('PC 홈 바로가기: 1024px 이상에서 설명 줄을 화면에서 빼고(읽히게 남김) 카드는 76px', () => {
    const block = mediaBlock(css, '@media (min-width: 1024px) {\n  .home-head .home-shortcut__hint')
    const hint = rule(block, '  .home-head .home-shortcut__hint')
    assert.match(hint, /position: absolute;\s*width: 1px;\s*height: 1px;\s*overflow: hidden;\s*clip: rect\(0, 0, 0, 0\);/)
    assert.doesNotMatch(hint, /display: none/) // 읽히는 이름에 남는다
    assert.match(css, /\.home-head \.home-shortcut \{\s*gap: 16px;\s*min-height: 76px;/)
    assert.match(read('src/components/home/HomeShortcuts.vue'), /<span class="home-shortcut__hint">시세를 쉬운 말로 물어보기<\/span>/)
  })

  it('홈 최근 글 2×2: 1024px 이상에서 카드 164px 고정, 줄 사이 24px, 제목·줄 정보는 한 줄', () => {
    const block = mediaBlock(css, '@media (min-width: 1024px) {\n  .price-explorer--home .post-preview .post-cards')
    assert.match(rule(block, '  .price-explorer--home .post-preview .post-cards'), /grid-auto-rows: 164px;/)
    assert.match(block, /height: 164px;\s*min-height: 0;/)
    assert.match(block, /-webkit-line-clamp: 1;/)
    assert.match(css, /\.price-explorer--home \.post-preview \.post-cards \{\s*gap: 24px;/)
  })

  it('프로필 요약(PC): 숫자 25px · 이름표 18px · 사이 3px (시안 y 360 → 388)', () => {
    const block = mediaBlock(css, '@media (min-width: 768px) {', css.lastIndexOf('@media (min-width: 768px) {', css.indexOf('시안: 숫자 25px(y 360)')))
    assert.match(block, /\.profile-stats > div \{\s*gap: 3px;/)
    assert.match(rule(block, '  .profile-stats dd'), /line-height: 25px;/)
    assert.match(rule(block, '  .profile-stats dt'), /line-height: 18px;/)
  })

  it('"+ 챌린지 만들기" 버튼: 최소 폭 163px', () => {
    assert.match(rule(read('src/styles/challenge.css'), '  .ch-filter-card .ch-filter-card__new'), /min-width: 163px;/)
  })
})

describe('모바일 알림 위 줄 · 관찰 그룹 메모', () => {
  const view = read('src/views/notifications/NotificationsView.vue')

  it('알림 제목은 글 상세 등 뒤로 가기형 화면과 같은 줄 높이(1.6)이고, "모두 읽음"은 3px 위로 올리며 오른쪽 끝이 20px 여백이다', () => {
    const block = mediaBlock(view, '@media (max-width: 767px) {\n  .notifications-page .sub-bar__title')
    assert.match(rule(block, '  .notifications-page .sub-bar__title'), /line-height: 1\.6;/)
    const action = rule(block, '  .notifications-page .notifications-read-all')
    assert.match(action, /top: -3px;/)
    assert.match(action, /padding: 0 14px 0 8px;/) // 오른쪽 끝 6px(위 줄 여백) + 14px = 20px
    assert.doesNotMatch(action, /height:/) // 누르는 영역 44px 유지
  })

  it('관찰 항목 메모 줄은 다른 보조 글자와 같은 대비 기준 색(--color-muted)이다', () => {
    const watchCss = read('src/styles/watch.css')
    assert.match(rule(watchCss, '.watch-item__label'), /color: var\(--color-muted\);/)
    assert.doesNotMatch(read('src/components/watch/WatchItemCard.vue'), /warn/)
  })
})
