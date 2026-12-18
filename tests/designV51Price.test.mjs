import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { describeChange, describeComparison, formatRate } from '../src/features/prices/priceFormat.js'

// SCRUM-131: 디자인 v5.1 2차(가격 화면 본문·홈 맞춤)의 표시 형식과 머리 구성
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

describe('등락 문장 (v5.1)', () => {
  const day = { date: '2026-12-11', comparisonDate: '2026-12-10' }

  it('내림·오름은 금액과 방향을 글자로 읽히게 하고, 화살표는 따로 준다(장식)', () => {
    assert.deepEqual(describeChange(-60, day), { direction: 'down', arrow: '▼', amount: '60원', shown: '▼ 60원', text: '60원 내렸어요' })
    assert.deepEqual(describeChange(1200, day), { direction: 'up', arrow: '▲', amount: '1,200원', shown: '▲ 1,200원', text: '1,200원 올랐어요' })
    assert.doesNotMatch(describeChange(-60, day).text, /[▲▼−+%]/)
  })

  it('같으면 비교일이 전날일 때만 "어제와"라고 하고, 아니면 "이전과"라고 한다', () => {
    assert.equal(describeChange(0, day).text, '어제와 같아요')
    assert.equal(describeChange(0, { date: '2026-12-11', comparisonDate: '2026-12-08' }).text, '이전과 같아요')
    assert.equal(describeChange(0, {}).text, '이전과 같아요')
    assert.equal(describeChange(0, day).arrow, '')
    assert.equal(describeChange(0, day).shown, '-', '화면에는 "-"만 보인다')
  })

  it('값이 없으면 지어내지 않는다', () => {
    assert.deepEqual(describeChange(null, day), { direction: 'none', arrow: '', amount: '', shown: '비교 불가', text: '비교 불가' })
    assert.equal(formatRate(null), '')
    assert.equal(describeComparison(null, '2026-12-11'), '')
  })

  it('비교 기준일 문장과 등락률 보조 글자', () => {
    assert.equal(describeComparison('2026-12-10', '2026-12-11'), '전날(12.10)과 비교')
    assert.equal(describeComparison('2026-12-01', '2026-12-11'), '이전(12.01)과 비교')
    assert.equal(formatRate(-2.35), '−2.4%')
    assert.equal(formatRate(3.9), '+3.9%')
  })
})

describe('머리와 안내 (v5.1)', () => {
  const app = read('src/App.vue')
  const css = read('src/styles/base.css')

  it('비로그인 머리의 계정 동작은 "로그인" 하나이고, 가입 링크는 로그인 화면에 있다', () => {
    assert.match(app, /const guestNavItems = \[\{ to: '\/login', label: '로그인' \}\]/)
    assert.match(read('src/views/auth/LoginView.vue'), />회원가입 하기<\/RouterLink>/)
  })

  it('홈의 로그인 상태 안내는 가격 카드 안에 두고, 다른 화면은 본문 위에 둔다', () => {
    assert.match(app, /<div v-if="!isHome" class="container"><SessionNotice \/><\/div>/)
    assert.match(read('src/components/price/PricePage.vue'), /<template v-if="variant === 'home'" #notice>\s*<SessionNotice \/>/)
  })

  it('보이는 크기가 작은 버튼도 누르는 높이는 44px이다', () => {
    for (const rule of [/\.session-notice \.button \{[^}]*min-height: 44px;/, /\.region-button::after \{[^}]*inset: -2px 0;/, /\.price-detail \.period-chip \{[^}]*min-height: 44px;/]) {
      assert.match(css, rule)
    }
  })

  it('홈 품목 줄의 이름·등급 단위·등락은 한 줄이라 지역이 바뀌어도 높이가 같다', () => {
    assert.match(css, /\.latest-row__title,\s*\.latest-row__meta \{[^}]*text-overflow: ellipsis;\s*white-space: nowrap;/)
    assert.match(css, /\.latest-row__change \{[^}]*white-space: nowrap;/)
    assert.match(css, /\.home-prices \.latest-list li \{\s*height: 64px;/)
  })

  it('홈 머리 높이는 버튼 수와 상관없다: 바로가기 수에 따른 초록 영역 규칙은 없다 (SCRUM-161 사진 머리)', () => {
    assert.doesNotMatch(css, /\.home-head:has\(\.home-shortcuts/)
    assert.doesNotMatch(css, /\.home-head \.home-shortcut/)
  })
})
