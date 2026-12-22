import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/**
 * SCRUM-174: 운영 화면 QA 결함 가운데 CSS로 고친 것. 실제 폭·줄 수는 브라우저에서 따로 잰다.
 */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const base = read('src/styles/base.css')

describe('가격 화면, AI 패널이 열린 PC', () => {
  it('카드가 좁으면 버튼 묶음을 둘째 줄로 내린다. 패널이 열린 동안에만 건다', () => {
    assert.match(base, /\.ai-panel-open \.price-detail \{\s*container: price-detail \/ inline-size;/)
    assert.match(
      base,
      /@container price-detail \(max-width: 1079px\) \{\s*\.ai-panel-open \.price-top > \.price-actions \{\s*grid-column: 1 \/ -1;\s*grid-row: 2;/,
    )
  })
})

describe('일별 가격 표', () => {
  it('가격 값은 줄이 갈라지지 않고, 범위는 "~" 뒤에서만 나뉜다', () => {
    assert.match(base, /\n\.price-table \.table td:nth-child\(3\) \{[^}]*white-space: nowrap;/)
    assert.match(base, /\n\.price-table__range span \{\s*white-space: nowrap;/)
  })

  it('400px 미만에서는 날짜·상태 칸을 줄인다', () => {
    assert.match(base, /@media \(max-width: 399px\) \{\s*\.price-table \.table th:first-child \{\s*width: 90px;\s*\}\s*\.price-table \.table th:nth-child\(2\) \{\s*width: 84px;/)
  })
})

describe('문구·간격', () => {
  it('출하 지켜보기의 결과 안내만 낱말 단위로 줄을 바꾼다', () => {
    assert.match(read('src/styles/watch.css'), /\n\.watch-page \.notice--result \{\s*word-break: keep-all;\s*overflow-wrap: break-word;/)
    assert.doesNotMatch(base.match(/\n\.notice \{[^}]*\}/)[0], /word-break/)
  })

  it('인증 화면의 자리 줄에 오류가 차면 다음 칸과의 간격(모바일 18px, PC 20px)을 더한다', () => {
    const selector = String.raw`\.auth-page \.form \.field > \.field-message--slot\.field-message--error:not\(:empty\):last-child \{\s*margin-bottom: `
    assert.match(base, new RegExp(`\\n${selector}18px;`))
    assert.match(base, new RegExp(`\\n  ${selector}20px;`))
  })

  it('"글자 보기" 버튼은 글자가 바뀌어도 폭이 같다', () => {
    assert.match(base, /\n\.password-toggle \{[^}]*width: 5\.125rem;/)
  })
})

describe('좁은 휴대폰의 표 열 폭', () => {
  it('같은 선택자의 기본 폭보다 뒤에 있어야 이긴다', () => {
    assert.ok(base.indexOf('@media (max-width: 399px) {\n  .price-table') > base.indexOf('\n.price-table .table th:nth-child(2) {\n  width: 112px;'))
  })
})

describe('출하 지켜보기 결과 안내의 조사', () => {
  it('괄호 뒤 "을"이 다음 줄로 떨어지지 않게 붙인다(U+2060)', () => {
    const view = read('src/views/watch/WatchGroupDetailView.vue')
    assert.equal(view.split(String.raw`출하)\u2060을`).length - 1, 2)
  })
})
