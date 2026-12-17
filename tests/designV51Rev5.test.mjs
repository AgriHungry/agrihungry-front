import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { formatChartSourceLine } from '../src/features/prices/priceFormat.js'

/**
 * SCRUM-158(추가): 모바일 가격 화면의 출처 줄은 화면 맨 아래 한 번만, PC는 그래프 카드 안.
 * 위치는 소스 구조·CSS 규칙으로, 실제 좌표는 개발 서버(mock)에서 재서 .claude/scrum158b-report/report.md에 적었다.
 */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const explorer = read('src/components/price/PriceExplorer.vue')
const css = read('src/styles/base.css')
const SOURCE_BINDING = /chartSourceLine\(/g

describe('출처 줄 위치', () => {
  it('그래프 카드 안 출처 줄은 768px 이상(wide)일 때만 그린다', () => {
    assert.match(explorer, /<p v-if="wide" class="price-source chart-card__source">\{\{ wording\.chartSourceLine\(data\) \}\}<\/p>/)
  })

  it('모바일(!wide)은 관련 글 카드 아래에 한 줄만 그리고, 가격 기록이 있을 때(success)만이다', () => {
    assert.match(
      explorer,
      /<p v-if="!wide && shown\.visible && shown\.status === 'success'" class="price-source price-source--page">\s*\{\{ wording\.chartSourceLine\(shown\.data\) \}\}\s*<\/p>/,
    )
    const related = explorer.indexOf('class="held price-related"')
    const page = explorer.indexOf('price-source--page')
    const sheet = explorer.indexOf('<ItemSheet')
    assert.ok(related > 0 && related < page && page < sheet, '관련 글 다음, 품목 선택 창 앞')
  })

  it('같은 문구를 두 번 넣되 한쪽은 v-if로 아예 그리지 않아 낭독기에서 한 번만 읽힌다', () => {
    assert.equal(explorer.match(SOURCE_BINDING).length, 2)
    assert.doesNotMatch(explorer, /chartSourceLine[^\n]*aria-hidden/)
  })

  it('빈 결과 카드의 출처 표기(sourceLine)는 그대로다', () => {
    assert.match(explorer, /<p v-if="shown\.status === 'empty'" class="price-source">\{\{ wording\.sourceLine\(shown\.data\) \}\}<\/p>/)
  })

  it('관측 줄이 카드의 마지막 줄이 되어도 위 여백 10px이 유지된다(마지막 줄 규칙은 출처 줄 클래스에만)', () => {
    assert.doesNotMatch(css, /\.chart-card__data > \.price-source:last-child/)
    assert.match(css, /\.chart-card__data > \.chart-card__source \{\s*margin-top: 2px;/)
    assert.match(css, /\.chart-card__count \{\s*margin-top: 10px;/)
  })

  it('모바일 출처 줄: 12px·보조 글자색, 카드 글자와 같은 선(좌우 18px)', () => {
    assert.match(css, /\.price-source \{[^}]*font-size: 0\.75rem;[^}]*color: var\(--color-muted\);/)
    const media = css.slice(css.lastIndexOf('@media (max-width: 767px) {', css.indexOf('.price-source--page')))
    assert.match(media, /\.price-source--page \{\s*margin: 16px 0 0;\s*padding: 0 18px;/)
    assert.match(css, /\.price-explorer--prices \.chart-card \{\s*padding-bottom: 15px;/)
  })
})

describe('출처 문구 규칙(바뀌지 않음)', () => {
  const META = { source: 'KAMIS', priceType: 'RETAIL', currency: 'KRW', baseDate: '2026-12-11', prices: [{}] }
  it('수집 시각이 없으면 문구만, 있으면 수집 시각을 붙인다', () => {
    assert.equal(formatChartSourceLine({ ...META, collectedAt: null }), '출처: KAMIS 일별 소매가격')
    assert.equal(formatChartSourceLine({ ...META, collectedAt: '2026-12-11T00:10:00Z' }), '출처: KAMIS 일별 소매가격 · 수집 2026.12.11 09:10')
  })
})
