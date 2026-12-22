import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-86 2단계·SCRUM-113: 공통 틀(주요 메뉴 4개(챌린지 스위치가 켜지면 5개)·헤더 프로필 메뉴·알림 표시 컴포넌트)과 틀 CSS 규칙.
 * 실제 App.vue를 Vite SSR로 렌더링하고(세션 자리에는 실제 session.js 탭을 꽂는다. loginUnconfirmedRender.test.mjs와 같은 방식),
 * 767px 이하 하단 탭/768px 이상 상단 메뉴 같은 화면 폭 동작은 CSS 규칙 원문을 검사한다. 실제 폭별 측정은 브라우저로 따로 한다(인수 기록).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

let server
let vite
let stub
let renderPath

before(async () => {
  server = await startMockServer()
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-app-session',
        enforce: 'pre',
        resolveId(source, importer) {
          if (importer && importer.replaceAll('\\', '/') === stubPath) return null
          const normalized = source.replaceAll('\\', '/')
          if (normalized === '@/auth/appSession' || /\/src\/auth\/appSession(\.js)?$/.test(normalized)) return stubPath
          return null
        },
      },
    ],
  })
  // 대역을 먼저 불러온다(SCRUM-105). 이 대역을 import하는 모듈과 동시에 불러오면 대역이 두 번 평가돼, 테스트가 쥔 대역과 화면·저장소가 쓰는 대역이 달라진다.
  stub = await vite.ssrLoadModule(stubPath)
  const [App, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    vite.ssrLoadModule('/src/App.vue'),
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  const empty = { render: () => null }
  renderPath = async (path) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: empty },
        { path: '/login', component: empty },
        { path: '/signup', component: empty },
        { path: '/prices', component: empty },
        { path: '/board', component: empty },
        { path: '/profile', component: empty },
        { path: '/notifications', component: empty },
        { path: '/:pathMatch(.*)*', component: empty },
      ],
    })
    router.push(path)
    await router.isReady()
    const app = createSSRApp(App.default)
    // SCRUM-90: 화면이 Pinia 저장소를 쓰므로 렌더링마다 새 pinia를 꽂고, 끝나면 해제한다(알림 폴링 타이머·세션 구독 정리).
    const pinia = createPinia()
    app.use(pinia).use(router)
    try {
      return await renderToString(app)
    } finally {
      disposePinia(pinia)
    }
  }
})
after(async () => {
  await vite?.close()
  await server?.close()
})
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

async function guestSession() {
  const browser = createBrowser(server.origin)
  const tab = createTab(browser, { hub: createChannelHub(), locks: createLockManager() })
  await tab.session.initialize()
  stub.useTestSession(tab.session)
}
async function loggedInSession() {
  const browser = createBrowser(server.origin)
  const tab = createTab(browser, { hub: createChannelHub(), locks: createLockManager() })
  await tab.session.login(credentials)
  await flushChannelDeliveries()
  stub.useTestSession(tab.session)
}

const header = (html) => html.slice(html.indexOf('<header'), html.indexOf('</header>')).replace(/<!--[\s\S]*?-->/g, '')
const section = (html, label) => {
  const start = html.indexOf(`aria-label="${label}"`)
  return html.slice(start, html.indexOf('</nav>', start))
}
const texts = (html) => [...html.matchAll(/>([^<>]+)</g)].map((m) => m[1].trim()).filter(Boolean)

describe('공통 틀: 주요 메뉴와 계정 동작', () => {
  it('비로그인: 주요 메뉴는 홈·가격·게시판·프로필 4개(챌린지 스위치 꺼짐, 알림 없음), 계정에는 로그인만 있다(가입은 로그인 화면)', async () => {
    await guestSession()
    const html = header(await renderPath('/prices'))
    assert.deepEqual(texts(section(html, '주요 메뉴')), ['홈', '가격', '게시판', '프로필'])
    assert.deepEqual(texts(section(html, '계정')), ['로그인'])
    assert.ok(!html.includes('로그아웃') && !html.includes('account-menu'))
    assert.ok(!html.includes('챌린지') && !html.includes('/notifications'))
  })

  it('로그인: 주요 메뉴는 그대로이고 계정에는 프로필 버튼만 있다(로그아웃 글자 버튼 없음, 메뉴는 닫힘)', async () => {
    await loggedInSession()
    const html = header(await renderPath('/prices'))
    assert.deepEqual(texts(section(html, '주요 메뉴')), ['홈', '가격', '게시판', '프로필'])
    const account = section(html, '계정')
    assert.match(account, /<button[^>]*data-testid="account-menu-button"[^>]*>/)
    assert.match(account, /aria-label="내 메뉴"/)
    assert.match(account, /aria-haspopup="menu"/)
    assert.match(account, /aria-expanded="false"/)
    assert.equal((account.match(/<button/g) ?? []).length, 1)
    assert.ok(!account.includes('로그아웃') && !account.includes('role="menu"'))
    assert.ok(!html.includes('>로그인<') && !html.includes('>회원가입<'))
    assert.ok(!section(html, '주요 메뉴').includes('/notifications'), '주요 메뉴에 알림이 없다')
  })

  it('현재 위치는 aria-current로 표시되고 한 곳뿐이다', async () => {
    await guestSession()
    const html = header(await renderPath('/board'))
    const current = [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>/g)]
    assert.equal(current.length, 1)
    assert.match(current[0][0], /href="\/board"/)
  })

  it('하위 화면(글 상세·작성, 프로필 하위, 다른 회원)에서는 그 메뉴가 aria-current="true"로 켜지고 홈은 켜지지 않는다', async () => {
    await guestSession()
    const currents = async (path) => {
      const html = section(header(await renderPath(path)), '주요 메뉴')
      return [...html.matchAll(/<a[^>]*aria-current="([^"]+)"[^>]*href="([^"]+)"[^>]*>|<a[^>]*href="([^"]+)"[^>]*aria-current="([^"]+)"[^>]*>/g)].map((m) => `${m[2] ?? m[3]}=${m[1] ?? m[4]}`)
    }
    assert.deepEqual(await currents('/board/posts/1'), ['/board=true'])
    assert.deepEqual(await currents('/board/new'), ['/board=true'])
    assert.deepEqual(await currents('/board/posts/1/edit'), ['/board=true'])
    assert.deepEqual(await currents('/profile/password'), ['/profile=true'])
    assert.deepEqual(await currents('/members/5'), ['/profile=true'])
    assert.deepEqual(await currents('/profile?tab=followers'), ['/profile=page'])
    assert.deepEqual(await currents('/'), ['/=page'])
    assert.deepEqual(await currents('/nope'), [])
    assert.deepEqual(await currents('/boardroom'), [], '접두 글자만 같은 경로는 하위 화면이 아니다')
  })

  it('"글 검색"은 어느 화면에서나 검색 화면으로 가는 링크이고 aria-current를 늘리지 않는다 (SCRUM-132)', async () => {
    await guestSession()
    const search = async (path) => {
      const found = [...header(await renderPath(path)).matchAll(/<a[^>]*class="header-search"[^>]*>.*?<\/a>/gs)]
      assert.equal(found.length, 1)
      assert.ok(!found[0][0].includes('aria-current'))
      // SCRUM-99: "글 "과 "검색"을 다른 span에 둔다(767px 이하는 "검색"만 보인다). 링크의 글자 전체는 그대로 "글 검색"이다.
      assert.equal(found[0][0].replace(/<[^>]+>/g, '').trim(), '글 검색')
      return found[0][0].match(/href="([^"]+)"/)[1]
    }
    assert.equal(await search('/prices?region=3211'), '/search')
    assert.equal(await search('/board?category=PEST'), '/search')
    await loggedInSession()
    assert.equal(await search('/'), '/search')
  })

  it('1200px 이상의 상단 검색창은 검색 화면으로 보내는 폼이다', async () => {
    await guestSession()
    const form = header(await renderPath('/')).match(/<form[^>]*class="header-search-form"[^>]*>.*?<\/form>/s)
    assert.ok(form)
    assert.match(form[0], /role="search"/)
    assert.match(form[0], /<input[^>]*type="search"[^>]*aria-label="글 검색어"/)
  })

  it('브랜드 링크 이름은 서비스명 "Agrimate" 하나이고, 로고(벼 아이콘)는 장식이며 덧붙임 글자가 없다 (SCRUM-155)', async () => {
    await guestSession()
    const brand = header(await renderPath('/')).match(/<a[^>]*class="(?:[^"]* )?brand"[^>]*>(.*?)<\/a>/s)[1]
    assert.equal(brand.replace(/<[^>]+>/g, ''), 'Agrimate')
    assert.match(brand, /<span class="brand-mark" aria-hidden="true"><\/span>/)
    assert.doesNotMatch(brand, /brand-sub|들녘/)
  })

  it('본문 바로가기·본문 영역·상태 안내가 유지된다', async () => {
    await guestSession()
    const html = await renderPath('/')
    assert.match(html, /<a class="skip-link" href="#main-content">본문 바로가기<\/a>/)
    assert.match(html, /<main id="main-content"[^>]*tabindex="-1"/)
    assert.match(html, /role="status" aria-live="polite"/)
  })

  it('개발 서버에서는 개발 진단 푸터가 메뉴 밖(header 바깥)에 보이고, 개발용 상태 확인 링크는 메뉴에 없다', async () => {
    await guestSession()
    const html = await renderPath('/')
    assert.ok(html.includes('data-testid="env-api-base"'), '개발 서버: 개발 진단 푸터')
    assert.ok(!header(html).includes('env-api-base'))
    assert.ok(!section(html, '주요 메뉴').includes('DEV'))
    assert.ok(!section(html, '계정').includes('DEV'))
  })

  it('프로필 메뉴 컴포넌트는 화면에 한 번만 그려지고 주요 메뉴 nav도 하나다 (하단 탭·상단 메뉴가 같은 요소)', async () => {
    await loggedInSession()
    const html = await renderPath('/')
    assert.equal((html.match(/data-testid="account-menu-button"/g) ?? []).length, 1)
    assert.equal((html.match(/aria-label="주요 메뉴"/g) ?? []).length, 1)
    assert.equal((read('src/App.vue').match(/<AccountMenu/g) ?? []).length, 1)
  })

  it('프로필 메뉴 컴포넌트는 보여 주기만 하고 구독·요청을 만들지 않는다 (구독 수는 앱 전역 store 하나로 변함 없음)', () => {
    const menu = read('src/components/account/AccountMenu.vue')
    const script = menu.slice(0, menu.indexOf('<template>'))
    assert.ok(!/\b(fetch|EventSource|onMounted|setInterval|setTimeout|openStream|ensureLoaded|refreshUnread|setUnreadPolling|openList)\b/.test(script))
    assert.ok(!/\.(start|refresh|load|connect|subscribe)\(/.test(script))
    assert.ok(!/createNotificationStore|defineStore|authSession|\.getMe\(/.test(script))
    // 프로필 이미지(M-1) 읽기는 App.vue가 사용자 저장소로 한 번 시작한다.
    assert.match(read('src/App.vue'), /onMounted\(\(\) => watchHeaderProfile\(auth, user\)\)/)
  })
})

describe('공통 틀 CSS 규칙', () => {
  const css = read('src/styles/base.css')
  const block = (re) => {
    const m = css.match(re)
    assert.ok(m, `${re} 규칙이 있어야 한다`)
    return m[0]
  }

  it('767px 이하: 주요 메뉴는 화면 아래 고정, 탭 56px 이상, 아래 안전 여백, 본문 아래 여백', () => {
    const mobile = block(/@media \(max-width: 767px\) \{\n  #app \{[\s\S]*?\n\}\n\n\/\* 768px 이상/)
    assert.match(mobile, /#app \{\s*padding-bottom: calc\(var\(--tabbar-height\) \+ env\(safe-area-inset-bottom/)
    assert.match(mobile, /\.main-nav \{\s*position: fixed;[\s\S]*?bottom: 0;[\s\S]*?env\(safe-area-inset-bottom/)
    assert.match(mobile, /grid-auto-flow: column;\s*grid-auto-columns: minmax\(0, 1fr\)/, '4개·5개 모두 고르게')
    assert.match(mobile, /\.main-nav \.nav-link \{[\s\S]*?min-height: 56px/)
    assert.match(mobile, /\.main-nav \.nav-link\.is-active \{[\s\S]*?font-weight: 800/)
    assert.match(read('index.html'), /viewport-fit=cover/)
  })

  it('768px 이상: 상단 한 줄(줄바꿈 없음), 1200px 이상은 v5.1 본문 폭 1200px(좌우 여백 포함 1232px)', () => {
    assert.match(block(/\.header-inner \{[^}]*\}/), /flex-wrap: nowrap/)
    assert.match(css, /@media \(min-width: 768px\) \{[\s\S]*?\.main-nav \.nav-icon \{\s*display: none;/)
    assert.match(css, /@media \(min-width: 1200px\) \{\s*:root \{\s*--container-max: 1232px;/)
  })

  it('14px 하한: small·sub·sup과 버튼·입력은 기본 축소 글자 크기를 쓰지 않는다', () => {
    assert.match(block(/\nsmall,\nsub,\nsup \{[^}]*\}/), /font-size: var\(--font-size-small\)/)
    assert.match(block(/\nbutton,\ninput,\nselect,\ntextarea \{[^}]*\}/), /font: inherit/)
  })

  it('지역은 가로 세그먼트가 아니라 버튼 하나와 선택 창으로 고른다(품목도 선택 창, SCRUM-156)', () => {
    assert.doesNotMatch(css, /\.region-scroll|\.region-chip|\.region-group/)
    assert.match(block(/\.region-button \{[^}]*\}/), /height: 40px/)
    assert.doesNotMatch(css, /\.field--item/)
  })

  it('틀에는 전환·애니메이션이 없다: 홈(초록)과 다른 화면(흰색) 사이에서 헤더 색이 섞여 깜빡이지 않는다 (SCRUM-155)', () => {
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
    // 메뉴 밑줄의 미끄러짐·흐려짐(SCRUM-172)만 예외다: 목록의 ::after라 바탕색은 전환하지 않는다.
    const shell = css.slice(css.indexOf('/* header / nav'), css.indexOf('/* main / footer */')).replace(/\.main-nav \.nav-list\[data-(?:slider|slide)\]::after \{[^}]*\}/g, '')
    assert.ok(!/animation|@keyframes|transition/.test(shell), '틀 규칙에 전환·애니메이션이 없다')
  })

  it('768px 이상: 72px 고정 헤더, 겹칠 때 바탕, 앵커·초점이 가리지 않는 여백, 현재 위치는 굵기+밑줄 (SCRUM-120·128)', () => {
    const wide = block(/@media \(min-width: 768px\) \{\n  :root \{\n    --header-height[\s\S]*?\n\}\n/)
    assert.match(wide, /html:has\(\.app-header\) \{\s*scroll-padding-top: var\(--header-height\);/)
    assert.match(wide, /\n  \.app-header \{\s*position: sticky;\s*top: 0;\s*z-index: 15;/)
    assert.match(wide, /\.app-header\.is-scrolled \{[^}]*background: var\(--color-header-veil\);/)
    assert.match(wide, /\.header-inner \{[^}]*border: 0;[^}]*background: none;/)
    assert.match(wide, /\.header-inner \{[^}]*min-height: 71px;/) // 아래 선 1px을 더해 72px
    assert.match(wide, /\.main-nav \.nav-link \{[^}]*min-height: 71px;/)
    assert.match(wide, /\.main-nav \.nav-link\.is-active \{[^}]*font-weight: 700;/)
    assert.match(wide, /\.main-nav \.nav-link\.is-active::after \{[^}]*height: 3px;/)
    assert.match(read('src/App.vue'), /'is-scrolled': scrolled/)
  })

  it('글꼴: Pretendard를 npm 고정 버전으로 가져오고 font-family 맨 앞에 둔다', () => {
    const pkg = JSON.parse(read('package.json'))
    assert.match(pkg.dependencies.pretendard, /^\d+\.\d+\.\d+$/, '정확한 버전 고정')
    assert.match(read('src/main.js'), /pretendard\/dist\/web\/variable\/pretendardvariable-dynamic-subset\.css/)
    assert.match(css, /font-family: 'Pretendard Variable', Pretendard,/)
  })
})
