import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** SCRUM-167 디자인 손질 2차: 규칙·마크업 확인(렌더 동작은 mobilePriceHome 등이 실제 렌더러로 본다). */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')

describe('A 홈 지역 선택은 제목 안 버튼', () => {
  const explorer = read('src/components/price/PriceExplorer.vue')
  const picker = read('src/components/price/RegionPicker.vue')

  it('홈 제목 h2 안에 heading 모드 지역 버튼이 있고, 상자·설명 줄·제목 옆 기준일은 없다', () => {
    assert.match(explorer, /<h2 id="latest-title" class="section-title home-prices__title" :aria-label="homeTitleLabel">\s*<RegionPicker v-if="regionsReady" heading /)
    assert.doesNotMatch(explorer, /home-prices__lead|home-prices__basis-inline|class="price-controls"/)
    assert.doesNotMatch(css, /home-prices__lead|home-prices__basis-inline/)
  })

  it('가격 화면의 지역 버튼은 heading 없이 지금 모양이다', () => {
    assert.match(explorer, /<RegionPicker v-if="regionsReady" ref="regionPicker" :regions/)
    assert.match(picker, /<div v-else class="region-picker">[\s\S]*class="region-button"/)
  })

  it('버튼 이름은 "지역 바꾸기, 현재 …", aria-haspopup 유지', () => {
    assert.match(picker, /:aria-label="`지역 바꾸기, 현재 \$\{current\?\.name \?\? '지역 선택'\}`"/)
    assert.match(picker, /class="region-title"\s+aria-haspopup="dialog"/)
  })

  it('서비스 초록·제목 글자 상속, 누르는 영역 44px(24+10+10, PC 34+5+5), 테두리는 :focus-visible만', () => {
    assert.match(css, /\.region-title \{[^}]*height: 24px;[^}]*color: var\(--color-primary\);[^}]*font: inherit;/)
    assert.match(css, /\.region-title::after \{\s*position: absolute;\s*inset: -10px -4px;/)
    assert.match(css, /\.region-title \{\s*height: 34px;\s*\}\s*\.region-title::after \{\s*inset: -5px -4px;/)
    assert.match(css, /\.region-title:focus-visible \{\s*outline: 3px solid var\(--color-focus\);/)
    assert.doesNotMatch(css, /\.region-title:focus \{/)
  })

  it('이름이 길면 말줄임으로 줄이고 "오늘의 가격"은 줄바꿈하지 않는다', () => {
    assert.match(css, /\.region-title__name \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/)
    assert.match(css, /\.home-prices__title-text \{\s*flex: none;\s*white-space: nowrap;/)
  })
})

describe('B 기간 칸 테두리는 키보드 이동에서만', () => {
  it('.period-chip은 안의 입력에 :focus-visible일 때만 테두리를 그린다', () => {
    assert.match(css, /\.period-chip:has\(input:focus-visible\) \{\s*outline: 3px solid var\(--color-focus\);/)
    assert.doesNotMatch(css, /\.period-chip:focus-within/)
  })
})
