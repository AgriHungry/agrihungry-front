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

  it('heading 모드의 지역 선택 창은 body로 옮겨 그려 제목(h2) 안에 들어가지 않는다', () => {
    const heading = picker.match(/<span v-if="heading"[\s\S]*?<\/span>\n  <div v-else/)[0]
    assert.match(heading, /<Teleport to="body">\s*<RegionSheet v-if="open"[^>]*\/>\s*<\/Teleport>/)
    assert.equal(heading.replace(/<Teleport[\s\S]*?<\/Teleport>/, '').includes('<RegionSheet'), false)
    assert.doesNotMatch(picker.split('<div v-else')[1], /Teleport/) // 가격 화면은 그대로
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

describe('D 출하 지켜보기 작물 추가 창', () => {
  const add = read('src/components/watch/WatchItemAddSheet.vue')
  const fields = read('src/components/watch/WatchShipFields.vue')
  const watchCss = read('src/styles/watch.css')

  it('품목 칸은 목록을 받았을 때만 칸 전체가 버튼 하나이고(data-testid 그대로, 중첩 버튼 없음) 다른 상태는 지금 그대로다', () => {
    const button = add.match(/<button\s+v-if="items\.status === 'success'"[\s\S]*?<\/button>/)[0]
    assert.match(button, /class="watch-pick watch-pick--button v-input"/)
    assert.match(button, /aria-haspopup="dialog"/)
    assert.match(button, /data-testid="pick-item"/)
    assert.match(button, /@click="pickerOpen = true"/)
    assert.equal((button.match(/<button/g) ?? []).length, 1, '중첩 버튼 금지')
    assert.match(button, /<span class="watch-pick__change">\{\{ selectedItem \? '바꾸기' : '고르기' \}\}<\/span>/)
    assert.match(add, /<div v-else class="watch-pick v-input">[\s\S]*불러오는 중…[\s\S]*품목을 불러오지 못했어요[\s\S]*고를 수 있는 품목이 없어요[\s\S]*다시 시도/)
    assert.match(watchCss, /\.watch-pick--button \{[^}]*width: 100%;[^}]*cursor: pointer;/)
  })

  it('출하 예정일 칸은 눌렀을 때 달력을 열고 v-model·min·max·aria·직접 입력은 그대로다', () => {
    assert.match(fields, /ref="shipInput"[\s\S]*v-model="shipDate"[\s\S]*type="date"[\s\S]*:min="bounds\.min"[\s\S]*:max="bounds\.max"[\s\S]*aria-describedby[\s\S]*@click="openCalendar"/)
    assert.match(fields, /openDatePicker\(shipInput\.value, props\.disabled\)/)
  })
})

describe('D openDatePicker', async () => {
  const { openDatePicker } = await import('../src/features/watch/openDatePicker.js')

  it('showPicker가 있으면 부르고, 없으면 오류 없이 넘어간다', () => {
    let called = 0
    assert.equal(openDatePicker({ showPicker: () => called++ }), true)
    assert.equal(called, 1)
    assert.equal(openDatePicker({}), false)
    assert.equal(openDatePicker(null), false)
  })

  it('예외는 삼키고, disabled일 때는 열지 않는다', () => {
    assert.equal(openDatePicker({ showPicker: () => { throw new Error('NotAllowedError') } }), false)
    let called = 0
    assert.equal(openDatePicker({ showPicker: () => called++ }, true), false)
    assert.equal(called, 0)
  })
})

describe('E 가격 화면 위쪽 버튼 줄바꿈', () => {
  const tail = css.slice(css.indexOf('/* 가격 화면 위쪽 버튼 (SCRUM-167)'))
  it('768px 이상 두 버튼은 줄바꿈하지 않는다', () => {
    assert.match(tail, /@media \(min-width: 768px\) \{\s*\.price-actions \.watch-entry__button,\s*\.price-actions \.ai-ask \{\s*white-space: nowrap;/)
  })
  it('768~1199px에서도 한 줄이다: 품목·지역은 남는 폭을 나누고(품목이 더 넓다) 버튼 묶음은 셋째 칸 오른쪽 끝이다 (SCRUM-168)', () => {
    const range = tail.match(/@media \(min-width: 768px\) and \(max-width: 1199px\) \{[\s\S]*?\n\}\n/)[0]
    assert.match(range, /\.price-top \{\s*grid-template-columns: minmax\(0, 1\.25fr\) minmax\(0, 1fr\) auto;/)
    assert.match(range, /\.price-top:not\(:has\(\.price-actions > \*\)\) \{\s*grid-template-columns: minmax\(0, 1\.25fr\) minmax\(0, 1fr\);/)
    assert.match(range, /\.price-top > \.price-actions \{[^}]*grid-column: 3;[^}]*grid-row: 1;[^}]*justify-content: flex-end;/)
    assert.doesNotMatch(range, /grid-column: 1 \/ -1/)
    assert.doesNotMatch(range, /\d+px\) minmax/)
  })
  it('상자가 좁으면 "품목 바꾸기"·"지역 바꾸기" 글자만 상자 폭 기준(컨테이너 쿼리)으로 숨기고 화살표는 남긴다', () => {
    const range = tail.match(/@media \(min-width: 768px\) and \(max-width: 1199px\) \{[\s\S]*?\n\}\n/)[0]
    assert.match(range, /@container price-item-box \(max-width: \d+px\) \{\s*\.item-row__action-text \{[^}]*clip-path: inset\(50%\)/)
    assert.match(range, /@container price-region-box \(max-width: \d+px\) \{\s*\.region-button__action-text \{[^}]*clip-path: inset\(50%\)/)
    assert.match(range, /\.item-row__meta \{[^}]*text-overflow: ellipsis;/)
    const explorer = readFileSync(new URL('../src/components/price/PriceExplorer.vue', import.meta.url), 'utf8')
    const picker = readFileSync(new URL('../src/components/price/RegionPicker.vue', import.meta.url), 'utf8')
    assert.match(explorer, /<span class="item-row__action-text">품목 바꾸기<\/span>/)
    assert.match(picker, /<span class="region-button__action-text">지역 바꾸기<\/span>/)
  })
  it('1200px 이상의 세 칸 격자(360·280·1fr)와 767px 이하는 건드리지 않는다', () => {
    assert.match(css, /\.price-top \{\s*grid-template-columns: minmax\(0, 360px\) minmax\(0, 280px\) minmax\(0, 1fr\);/)
    assert.doesNotMatch(tail, /max-width: 767px/)
  })
})

describe('F 글 정보 줄 닉네임', () => {
  it('닉네임과 날짜 사이 12px, 닉네임만 더 진한 색·굵기 500(날짜·조회 등은 muted 그대로)', () => {
    assert.match(css, /\.post-card__by \{[^}]*gap: 0 12px;/)
    assert.match(css, /\.post-card__author \{\s*color: var\(--color-text-sub\);\s*font-weight: 500;\s*\}/)
    assert.match(css, /\.post-card__meta \{[^}]*color: var\(--color-muted\);/)
    assert.match(css, /\.post-card__stats \{[^}]*color: var\(--color-muted\);/)
  })
  it('글 목록(PostRows)과 미리보기(PostPreviewCards) 모두 닉네임이 .post-card__author로 감싸져 있다', () => {
    for (const file of ['src/components/board/PostRows.vue', 'src/components/price/PostPreviewCards.vue']) {
      assert.match(read(file), /<span class="post-card__by"><span class="post-card__author">/, file)
    }
  })
})

describe('G 가격 화면 관련 글은 홈 최근 글과 같은 구조', () => {
  const pc = css.slice(css.indexOf('/* 홈 최근 글·가격 화면 관련 글(PC, SCRUM-167)'))
  it('홈 전용(.price-explorer--home) 선택자가 아니라 .price-explorer 공통이다', () => {
    assert.doesNotMatch(pc.slice(0, pc.indexOf('/* 가격 화면: 품목 선택 버튼은')), /price-explorer--home/)
    assert.match(pc, /\.price-explorer \.post-preview\.price-section \{\s*padding: 32px 36px 36px;\s*border-radius: 20px;\s*background: var\(--color-surface\);/)
    assert.match(pc, /\.price-explorer \.post-preview \.post-card,\s*\.price-explorer \.post-preview \.post-card \+ \.post-card \{\s*background: var\(--color-bg\);/)
  })
  it('흰 카드의 안쪽 여백·모서리는 글이 없을 때의 카드와 같다', () => {
    assert.match(css, /\.post-preview\.post-preview--write \{\s*padding: 32px 36px 36px;\s*border-radius: 20px;/)
  })
  it('글 카드는 768~1199px 1열, 1200px 이상 2열(1개면 왼쪽 열)이고 767px 이하 규칙은 건드리지 않는다', () => {
    assert.match(css, /\.post-preview \.post-cards \{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 24px;\s*\}\s*\}\s*@media \(min-width: 1200px\) \{\s*\.post-preview \.post-cards \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
    assert.match(css, /\.post-preview \.post-cards \{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 0;\s*\}/) // 모바일 기본
  })
})

describe('SCRUM-168 C 모달 창을 열어도 뒤 화면이 옆으로 밀리지 않는다', () => {
  it('html에 스크롤바 자리를 항상 잡고, 창이 열린 동안 그 자리에 창의 어두운 배경 색을 깐다', () => {
    assert.match(css, /\nhtml \{\s*scrollbar-gutter: stable;\s*\}/)
    assert.match(css, /html:has\(dialog:modal\) \{\s*background-image: linear-gradient\(var\(--color-scrim\), var\(--color-scrim\)\);/)
    assert.match(css, /html:has\(\.lightbox:modal\) \{\s*background-image: linear-gradient\(var\(--color-viewer\), var\(--color-viewer\)\);/)
  })
  it('뒤 화면 스크롤 잠금(overflow hidden)은 그대로다', () => {
    assert.match(read('src/composables/useModalDialog.js'), /root\.style\.overflow = 'hidden'/)
  })
})
