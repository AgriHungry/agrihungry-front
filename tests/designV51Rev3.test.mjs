import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { pageNavigation, pageNumberItems } from '../src/api/pagination.js'
import { DDAY_SOON_DAYS, shipDdayTone } from '../src/features/watch/watchContract.js'

/**
 * SCRUM-157: v5.1 수정 시안(2026-12-17) 3차 — 게시판·챌린지·알림·프로필·글 상세·관찰 그룹·로그인. 값은 전부 합성이다.
 * 번호 쪽 이동(순수 규칙 + 실제 PostPager 렌더), 만들기 버튼의 권한 조건, D-day 색 기준, 나머지는 소스·CSS 규칙으로 확인한다.
 * 실제 위치·크기는 개발 서버(mock)에서 재서 .claude/scrum157-report/report.md에 적었다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const css = read('src/styles/base.css')
/** 선택자(여러 줄 포함)로 시작하는 첫 규칙의 본문 */
const rule = (source, selector, from = 0) => {
  const at = source.indexOf(`${selector} {`, from)
  assert.ok(at >= 0, `${selector} 규칙이 있어야 한다`)
  return source.slice(at, source.indexOf('}', at))
}
const afterMarker = (source, marker) => {
  const at = source.indexOf(marker)
  assert.ok(at >= 0, `${marker} 뒤에 있어야 한다`)
  return at
}

describe('번호 쪽 이동의 줄임 규칙 (PC)', () => {
  it('7쪽 이하는 전부 보인다', () => {
    assert.deepEqual(pageNumberItems(1, 1), [1])
    assert.deepEqual(pageNumberItems(1, 5), [1, 2, 3, 4, 5])
    assert.deepEqual(pageNumberItems(4, 7), [1, 2, 3, 4, 5, 6, 7])
  })

  it('많으면 처음·끝과 현재 앞뒤 2개만 보이고 건너뛴 자리는 gap이다', () => {
    assert.deepEqual(pageNumberItems(1, 20), [1, 2, 3, 'gap', 20])
    assert.deepEqual(pageNumberItems(10, 20), [1, 'gap', 8, 9, 10, 11, 12, 'gap', 20])
    assert.deepEqual(pageNumberItems(20, 20), [1, 'gap', 18, 19, 20])
  })

  it('한 쪽만 건너뛰는 자리는 줄임표 대신 그 번호를 보인다', () => {
    assert.deepEqual(pageNumberItems(5, 20), [1, 2, 3, 4, 5, 6, 7, 'gap', 20])
    assert.deepEqual(pageNumberItems(6, 20), [1, 'gap', 4, 5, 6, 7, 8, 'gap', 20])
  })

  it('이상한 입력에도 목록이 비지 않는다(범위 밖 쪽은 끝으로 묶인다)', () => {
    assert.deepEqual(pageNumberItems(9, 3), [1, 2, 3])
    assert.deepEqual(pageNumberItems(0, 0), [1])
    assert.deepEqual(pageNumberItems(NaN, NaN), [1])
  })
})

describe('PostPager 렌더: 모바일 "1 / 5", PC 번호 버튼', () => {
  let vite
  let render
  const saved = globalThis.matchMedia
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ default: PostPager }, { createSSRApp, h }, { renderToString }] = await Promise.all([
      vite.ssrLoadModule('/src/components/board/PostPager.vue'),
      import('vue'),
      import('vue/server-renderer'),
    ])
    render = (props, { wide }) => {
      globalThis.matchMedia = () => ({ matches: wide, addEventListener() {}, removeEventListener() {} })
      return renderToString(createSSRApp({ render: () => h(PostPager, props) }))
    }
  })
  after(() => {
    globalThis.matchMedia = saved
    return vite?.close()
  })
  const nav = (page, totalPages) => pageNavigation({ page, totalPages })

  it('모바일: ‹ 1 / 5 › 이고 번호 버튼은 없다', async () => {
    const html = await render({ nav: nav(1, 5) }, { wide: false })
    assert.match(html, /aria-label="페이지 이동"/)
    assert.match(html, /class="post-pager__page" aria-current="page">1 \/ 5</)
    assert.doesNotMatch(html, /post-pager__number/)
  })

  it('PC: 번호 버튼이고 현재 쪽이 표시되며(is-current·aria-current) 이름은 "N쪽"이다', async () => {
    const html = await render({ nav: nav(3, 5) }, { wide: true })
    assert.match(html, /class="post-pager post-pager--numbers"/)
    for (const n of [1, 2, 3, 4, 5]) assert.match(html, new RegExp(`aria-label="${n}쪽"`))
    const current = html.match(/<button[^>]*is-current[^>]*>\s*3\s*<\/button>/)?.[0] ?? ''
    assert.match(current, /aria-current="page"/)
    assert.match(current, /aria-label="3쪽"/)
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1)
    assert.doesNotMatch(html, /post-pager__page"/)
    assert.match(html, /이전/)
    assert.match(html, /다음/)
  })

  it('PC: 첫 쪽에서 이전, 마지막 쪽에서 다음은 disabled다', async () => {
    const first = await render({ nav: nav(1, 5) }, { wide: true })
    assert.match(first, /post-pager__prev"[^>]*disabled/)
    assert.doesNotMatch(first, /post-pager__next"[^>]*disabled/)
    const last = await render({ nav: nav(5, 5) }, { wide: true })
    assert.match(last, /post-pager__next"[^>]*disabled/)
  })

  it('PC: 쪽이 많으면 줄임 자리는 읽히지 않는다(aria-hidden)', async () => {
    const html = await render({ nav: nav(10, 20) }, { wide: true })
    assert.match(html, /<span class="post-pager__gap" aria-hidden="true">…<\/span>/)
    assert.match(html, /aria-label="20쪽"/)
    assert.doesNotMatch(html, /aria-label="9쪽"[^>]*>[^<]*<\/button>.*aria-label="5쪽"/s)
  })

  it('compact(프로필의 글 목록)는 PC에서도 "1 / 2"다', async () => {
    const html = await render({ nav: nav(1, 2), compact: true }, { wide: true })
    assert.match(html, /1 \/ 2/)
    assert.doesNotMatch(html, /post-pager__number/)
  })

  it('번호 버튼 스타일: 32px 칸, 현재 쪽은 초록 바탕·흰 글씨', () => {
    const current = rule(css, '  .post-pager .post-pager__number.is-current')
    assert.match(current, /background: var\(--color-primary\)/)
    assert.match(current, /color: var\(--color-primary-contrast\)/)
    const number = rule(css, '  .post-pager .post-pager__number')
    assert.match(number, /width: 32px/)
    assert.match(number, /height: 32px/)
    assert.match(read('src/components/profile/ProfilePostList.vue'), /<PostPager [^\n]*\scompact\s/)
    assert.match(read('src/views/search/SearchView.vue'), /<PostPager /)
  })
})

describe('게시판: 모바일 떠 있는 글쓰기 버튼', () => {
  it('767px 이하에서 하단 탭 위 오른쪽에 고정된 104×48 둥근 초록 버튼이다', () => {
    const at = afterMarker(css, '/* 게시판: 화면 제목은 헤더가 보여 주고, 글쓰기는 오른쪽 아래에 띄운다. */')
    const body = rule(css, '  .board .board-write', at)
    assert.match(body, /position: fixed/)
    assert.match(body, /right: 16px/)
    assert.match(body, /bottom: calc\(var\(--tabbar-height\) \+ env\(safe-area-inset-bottom, 0px\) \+ 40px\)/)
    assert.match(body, /width: 104px/)
    assert.match(body, /min-height: 48px/)
    assert.match(body, /border-radius: 24px/)
    assert.match(body, /box-shadow:/)
  })

  it('버튼은 연필 아이콘 + "글쓰기"이고 비로그인에서도 글쓰기 화면 링크다(로그인 안내는 그 화면 가드가 한다)', () => {
    const view = read('src/views/board/BoardView.vue')
    assert.match(view, /class="button board-write" :to="\{ name: 'post-new', query: listQuery \}"/)
    assert.match(view, /<UiIcon name="pen"[^>]*\/>\s*<span>글쓰기<\/span>/)
  })

  it('PC의 글쓰기 버튼은 제목 줄에 있고 제목보다 5px 위다', () => {
    assert.match(css, /\.board \.board-write \{\s*position: relative;\s*top: -5px;/)
  })
})

describe('챌린지 목록: 탭·칩과 만들기 버튼', () => {
  const view = read('src/views/challenges/ChallengesView.vue')
  const chCss = read('src/styles/challenge.css')

  it('만들기 버튼은 관리자(만들 수 있는 사람)이고 PC일 때만 필터 줄 안에 있다. 조건·이동은 그대로다', () => {
    assert.match(view, /const isAdmin = computed\(\(\) => signedIn\.value && user\.profile\?\.role === 'ADMIN'\)/)
    assert.match(view, /<RouterLink v-if="isAdmin && wide" class="button ch-filter-card__new" :to="\{ name: 'challenge-new' \}">/)
    assert.match(view, /<UiIcon name="plus"[^>]*\/>\s*<span>챌린지 만들기<\/span>/)
    // 필터 카드 안에 있다
    const card = view.slice(view.indexOf('<div class="ch-filter-card">'), view.indexOf('<SkeletonBlock v-if="sourceState'))
    assert.match(card, /ch-filter-card__new/)
    // 모바일의 아래쪽 "챌린지 등록"은 그대로
    assert.match(view, /v-if="isAdmin && !wide" class="button v-button v-button--outline ch-new-bottom"/)
  })

  it('PC 만들기 버튼은 필터 줄과 같은 44px이고 오른쪽 끝, 모바일에서는 숨는다', () => {
    assert.match(chCss, /\.ch-filter-card__new \{\s*display: none;/)
    const pc = rule(chCss, '  .ch-filter-card .ch-filter-card__new')
    assert.match(pc, /display: inline-flex/)
    assert.match(pc, /min-height: 44px/)
    assert.match(pc, /margin-left: auto/)
  })

  it('모바일 탭은 초록 밑줄, 상태 칩은 둥근 칩(선택 = 초록 바탕·흰 글씨)이다', () => {
    assert.match(rule(chCss, '.ch-tab.is-active::after'), /height: 2px;\s*background: var\(--color-primary\)/)
    assert.match(rule(chCss, '.ch-tabs'), /border-bottom: 1px solid var\(--color-border\)/)
    assert.match(rule(chCss, '.ch-chip'), /border-radius: 16px/)
    const active = rule(chCss, '.ch-chip.is-active')
    assert.match(active, /background: var\(--color-primary\)/)
    assert.match(active, /color: var\(--color-primary-contrast\)/)
  })

  it('탭 이름에는 개수를 보이지 않고 읽히는 이름에만 붙인다', () => {
    assert.match(view, /\{\{ tabLabel\('all', null\) \}\}<span v-if="counts\.all !== null" class="visually-hidden"> \{\{ counts\.all \}\}개<\/span>/)
  })
})

describe('알림: 모바일 제목 옆 읽지 않은 수', () => {
  const view = read('src/views/notifications/NotificationsView.vue')

  it('0이면 배지가 없다(읽지 않은 수가 1 이상일 때만)', () => {
    assert.match(view, /const showBadge = computed\(\(\) => auth\.status === 'authenticated' && store\.active && \(unreadCount\.value \?\? 0\) > 0\)/)
    assert.match(view, /<span v-if="showBadge" class="notifications-badge" data-testid="unread-badge">/)
  })

  it('낭독기에는 "읽지 않은 알림 N개"가 전해지고, 눈에 보이는 숫자는 읽히지 않는다', () => {
    assert.match(view, /<span aria-hidden="true">\{\{ unreadCount > 99 \? '99\+' : unreadCount \}\}<\/span>/)
    assert.match(view, /<span class="visually-hidden">읽지 않은 알림 \{\{ unreadCount > 99 \? '99개 이상' : `\$\{unreadCount\}개` \}\}<\/span>/)
  })

  it('"읽지 않은 알림 N" 줄은 모바일에서 숨고 PC에서만 제목 오른쪽에 보인다', () => {
    assert.match(view, /\.notifications-summary \{\s*display: none;/)
    const pc = view.slice(view.indexOf('/* 제목 오른쪽 (SCRUM-157) */'))
    assert.match(pc, /\.notifications-summary \{\s*display: block;\s*grid-column: 2;\s*grid-row: 1;/)
    assert.match(view, /\.notifications-badge \{\s*display: none;/)
  })

  it('배지는 19×18 초록 원(모서리 9px)·흰 11px 굵은 글씨다', () => {
    const badge = rule(view, '.notifications-badge')
    assert.match(badge, /min-width: 19px/)
    assert.match(badge, /height: 18px/)
    assert.match(badge, /border-radius: 9px/)
    assert.match(badge, /background: var\(--color-primary\)/)
    assert.match(badge, /font-size: 0\.6875rem/)
  })
})

describe('프로필: 로그아웃 위치', () => {
  const panel = read('src/components/profile/MyProfilePanel.vue')

  it('767px 이하는 화면 맨 아래의 회색 글씨 버튼이고, 메뉴 목록의 줄은 숨는다', () => {
    const main = panel.indexOf('<div class="profile-main">')
    const bottom = panel.indexOf('class="profile-logout-bottom"')
    assert.ok(main > 0 && bottom > main, '아래 버튼은 내 글 카드(profile-main) 뒤에 있어야 한다')
    assert.match(css, /\.profile-menu \.profile-menu__logout-row \{\s*display: none;/)
    const bottomRule = rule(css, '.profile-logout-bottom')
    assert.match(bottomRule, /color: var\(--color-sub\)/)
    assert.match(bottomRule, /min-height: 44px/)
    assert.match(bottomRule, /background: none/)
  })

  it('768px 이상은 시안대로 메뉴 맨 끝 줄이고 아래 버튼은 숨는다', () => {
    const wide = css.slice(css.indexOf('.profile-logout-bottom:disabled'))
    assert.match(wide, /@media \(min-width: 768px\) \{\s*\.profile-menu \.profile-menu__logout-row \{\s*display: block;\s*\}\s*\.profile-logout-bottom \{\s*display: none;/)
  })

  it('두 버튼 모두 같은 로그아웃 동작이고 메뉴에는 실제 기능 항목이 남아 있다', () => {
    assert.equal((panel.match(/@click="onLogout"/g) ?? []).length, 2)
    for (const label of ['출하 지켜보기', '알림', '공개 프로필 보기', '비밀번호 변경']) assert.ok(panel.includes(label), label)
    assert.match(panel, /<component :is="ProfileSubscription" v-if="ProfileSubscription" part="row" \/>/)
  })
})

describe('글 상세: 댓글 입력창 순서와 작성자 줄', () => {
  it('모바일은 입력창이 목록 아래(order 1), 768px 이상은 목록 위(order 0)다', () => {
    assert.match(css, /\.post-comments__write \{\s*order: 1;/)
    const at = css.indexOf('.post-comments__write {\n    order: 0;')
    assert.ok(at > css.indexOf('@media (min-width: 768px)'), '768px 이상 규칙 안에 있다')
    const comments = read('src/components/board/PostComments.vue')
    assert.ok(comments.includes('class="post-comments__write"') && comments.includes('class="post-comments__list"'))
  })

  it('작성자 줄: 모바일 "12분 전, 조회 34", PC "닉네임 조회 34 12분 전"', () => {
    const vue = read('src/views/board/PostDetailView.vue')
    assert.match(vue, /<time [^>]*>\{\{ formatListDate\(p\.createdAt\) \}\}<\/time>\s*<span class="post-article__views">조회 \{\{ p\.viewCount \}\}<\/span>/)
    assert.match(css, /\.post-article__views::before \{\s*content: ', ';/)
    assert.match(css, /\.post-detail--side \.post-article__views::before \{\s*content: none;/)
    assert.match(css, /\.post-detail--side \.post-article__views \{\s*order: 1;/)
    assert.match(css, /\.post-detail--side \.post-article__byline time \{\s*order: 2;/)
    assert.doesNotMatch(css, /\.post-detail--side \.post-article__byline > \* \+ \*::before/)
  })

  it('수정됨·본문 언급 링크·삭제 안내 같은 기존 표시는 그대로다', () => {
    const vue = read('src/views/board/PostDetailView.vue')
    assert.match(vue, /post-article__date--edited">수정됨/)
    assert.match(read('src/components/board/PostComments.vue'), /post-comment__mention/)
  })
})

describe('관찰 그룹: D-day 배지의 색 기준(7일)', () => {
  const today = '2026-12-14'
  it('7일 이내(오늘 포함)는 주황(soon), 8일 이상은 초록(later), 지난 날은 회색(passed)이다', () => {
    assert.equal(DDAY_SOON_DAYS, 7)
    assert.equal(shipDdayTone('2026-12-14', today), 'soon') // 오늘
    assert.equal(shipDdayTone('2026-12-20', today), 'soon') // D-6
    assert.equal(shipDdayTone('2026-12-21', today), 'soon') // D-7
    assert.equal(shipDdayTone('2026-12-22', today), 'later') // D-8
    assert.equal(shipDdayTone('2027-01-05', today), 'later') // D-22
    assert.equal(shipDdayTone('2026-12-13', today), 'passed')
    assert.equal(shipDdayTone('', today), '')
    assert.equal(shipDdayTone('2026-13-45', today), '')
  })

  it('배지 색은 주황 #FFF1E6/#C2570C, 그 밖 초록 글씨다', () => {
    const wcss = read('src/styles/watch.css')
    assert.match(rule(wcss, ".watch-item__dday[data-tone='soon']"), /background: #fff1e6;\s*color: #c2570c/)
    assert.match(rule(wcss, ".watch-item__dday[data-tone='later']"), /color: var\(--color-primary\)/)
  })

  let vite
  let render
  before(async () => {
    vite = await createServer({ root, configFile: `${root}/vite.config.js`, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false } })
    const [{ default: WatchItemCard }, { createSSRApp, h }, { renderToString }] = await Promise.all([
      vite.ssrLoadModule('/src/components/watch/WatchItemCard.vue'),
      import('vue'),
      import('vue/server-renderer'),
    ])
    render = (item) => renderToString(createSSRApp({ render: () => h(WatchItemCard, { item, today }) }))
  })
  after(() => vite?.close())
  const item = (shipDate, extra = {}) => ({
    watchItemId: 1,
    item: { itemId: 1, name: '양파', kind: '양파', grade: null, unit: '1kg' },
    region: { regionCode: '1', name: '청주' },
    shipDate,
    shipDatePassed: false,
    label: null,
    offered: true,
    actual: { status: 'NO_NEW_OBSERVATION', base: { date: '2026-12-01', price: 2500 }, latest: { date: '2026-12-01', price: 2500 }, changeAmount: null, changeRate: null },
    prediction: { status: 'NO_DATA', baseDate: null, targetDate: null, price: null },
    ...extra,
  })

  it('카드에 배지(모바일)와 "N일 남음"(PC)이 둘 다 있고 폭마다 하나만 보인다', async () => {
    const soon = await render(item('2026-12-20'))
    assert.match(soon, /class="watch-item__dday only-narrow" data-tone="soon" data-testid="ship-dday">D-6</)
    assert.match(soon, /class="watch-item__countdown only-wide" data-testid="ship-countdown">6일 남음</)
    const later = await render(item('2027-01-05'))
    assert.match(later, /data-tone="later" data-testid="ship-dday">D-22</)
  })

  it('지난 날짜는 "출하일 지남"을 그대로 쓴다', async () => {
    const html = await render(item('2026-12-01', { shipDatePassed: true }))
    assert.match(html, /data-tone="passed" data-testid="ship-dday">출하일 지남</)
    assert.match(html, /data-testid="ship-countdown">출하일 지남</)
  })

  it('단위·지역과 메모 줄은 모바일은 띄어쓰기·"메모 1차", PC는 " · "다', async () => {
    const html = await render(item('2026-12-20', { label: '1차 저장고 출하' }))
    assert.match(html, /<span class="only-narrow">1kg 청주<\/span><span class="only-wide">1kg · 청주<\/span>/)
    assert.match(html, /메모<span class="only-wide"> ·<\/span> 1차 저장고 출하/)
  })
})

describe('로그인·간편 가입', () => {
  it('모바일 로그인: 위 줄 가운데에 "로그인" 제목이 보인다(숨기는 규칙이 없다)', () => {
    assert.doesNotMatch(css, /data-page='login'\] \.auth-topbar \.post-topbar__title/)
    assert.match(read('src/views/auth/LoginView.vue'), /<AuthTopBar @back="leaveLogin\(router\)">\s*<h1 id="page-title" class="page-title post-topbar__title">로그인<\/h1>/)
  })

  it('로고 아래 소개 문구가 없고, 간편 로그인 버튼 앞의 G·N 표시도 없다', () => {
    const login = read('src/views/auth/LoginView.vue')
    assert.doesNotMatch(login, /auth-brand__intro|우리 지역 농산물/)
    assert.doesNotMatch(css, /auth-brand__intro/)
    assert.doesNotMatch(login, /'G' : 'N'/)
  })

  it('간편 가입: 안내 문장은 "Agrimate", 제공자 이름은 쓰지 않고 "소셜 계정" 줄에는 주소만 둔다', () => {
    const vue = read('src/views/auth/SocialSignupView.vue')
    assert.match(vue, /<p>Agrimate에서 쓸 별명을 정하고 약관에 동의해 주세요\.<\/p>/)
    assert.match(vue, /<span>소셜 계정<\/span><strong>\{\{ state\.sentEmail \}\}<\/strong>/)
    assert.doesNotMatch(vue.slice(vue.indexOf('<template>')), /Google|구글|네이버|Naver/)
  })
})

describe('구분 기호: 폭마다 시안을 따른다', () => {
  it('챌린지 카드의 기간 줄: 모바일 쉼표, PC " · "', () => {
    const card = read('src/components/challenges/ChallengeCard.vue')
    assert.match(card, /\{\{ period \}\}<span class="only-narrow">, <\/span><span class="only-wide"> · <\/span>목표 \{\{ c\.goalCount \}\}회/)
  })

  it('관찰 그룹 카드: 모바일 쉼표·PC " · ", 남은 날은 붙이지 않는다', () => {
    const card = read('src/components/watch/WatchGroupCard.vue')
    assert.match(card, /작물 \{\{ group\.itemCount \}\}개<span class="only-wide"> · <\/span><span class="only-narrow">, <\/span>/)
    assert.doesNotMatch(card, /shipCountdown/)
  })

  it('관찰 그룹 상세의 머리글: 모바일은 "작물 N개"만, PC는 기준 안내까지', () => {
    const vue = read('src/views/watch/WatchGroupDetailView.vue')
    assert.match(vue, /작물 \{\{ items\.length \}\}개<span class="only-wide"> · 소매 시세\(KAMIS\) 기준, 원 단위<\/span>/)
    assert.match(vue, /<span class="only-narrow visually-hidden">, 소매 시세\(KAMIS\) 기준, 원 단위<\/span>/)
  })

  it('낱말 속 가운뎃점(닉네임 규칙 안내)은 그대로다', () => {
    assert.match(read('src/views/auth/SocialSignupView.vue'), /placeholder="한글·영문·숫자 2~12자"/)
  })
})
