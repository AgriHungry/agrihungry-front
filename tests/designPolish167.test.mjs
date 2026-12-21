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

describe('C 챌린지 목록 세그먼트 슬라이딩', () => {
  const view = read('src/views/challenges/ChallengesView.vue')
  const ch = read('src/styles/challenge.css')
  const wide = ch.slice(ch.lastIndexOf('@media (min-width: 768px) {'))

  it('탭과 상태 필터에 v-seg-slider가 붙고, 선택 클래스는 둘 다 is-active다(슬라이더가 찾는 것)', () => {
    assert.match(view, /<nav v-seg-slider class="ch-tabs"/)
    assert.match(view, /v-seg-slider class="ch-filters"/)
    assert.equal((view.match(/'is-active': view\./g) ?? []).length, 3) // 탭 둘 + 상태 칩
  })

  it('767px 이하: 탭의 초록 밑줄만 미끄러지고 상태 칩에는 미끄러짐 규칙이 없다', () => {
    const mobile = ch.slice(0, ch.lastIndexOf('@media (min-width: 768px) {'))
    assert.match(mobile, /\.ch-tabs\[data-slider\]::after \{[^}]*height: 2px;[^}]*background: var\(--color-primary\);/)
    assert.match(mobile, /\.ch-tabs\[data-slide\]::after \{\s*transition:\s*transform 0\.2s ease/)
    assert.match(mobile, /\.ch-tabs\[data-slider\] \.ch-tab\.is-active::after \{\s*display: none;/)
    assert.doesNotMatch(mobile, /\.ch-filters\[data-slide/)
  })

  it('768px 이상: 둘 다 알약 표시 하나가 0.2초 ease로 미끄러지고, 칸 자신의 알약은 끈다', () => {
    assert.match(wide, /\.ch-tabs\[data-slider\]::after,\s*\.ch-filters\[data-slider\]::after \{[^}]*height: calc\(var\(--seg-h\) - 8px\);[^}]*border-radius: 8px;/)
    assert.match(wide, /\.ch-filters\[data-slide\]::after \{\s*transition:\s*transform 0\.2s ease,\s*width 0\.2s ease,\s*height 0\.2s ease;/)
    assert.match(wide, /\.ch-tabs\[data-slider\] \.ch-tab\.is-active::before,\s*\.ch-filters\[data-slider\] \.ch-chip\.is-active::before \{\s*background: none;\s*box-shadow: none;/)
    assert.match(wide, /\.ch-tabs\[data-slider\] \.ch-tab,\s*\.ch-filters\[data-slider\] \.ch-chip \{\s*z-index: 1;/)
  })
})
