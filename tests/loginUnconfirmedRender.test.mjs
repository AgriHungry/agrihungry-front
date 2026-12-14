import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-23 첫 로딩 재발급 503(AUTH_STATE_UNAVAILABLE)의 화면 렌더링 회귀 테스트.
 * 실제 App.vue·SessionNotice·NotificationsView·PasswordChangeView를 Vite SSR로 렌더링하고, 화면이 보는 세션 자리에는
 * 실제 session.js 탭을 개발용 인증 mock(HTTP, 테스트 대역)에 연결해 꽂는다. 실제 백엔드·Redis·브라우저 검증이 아니며,
 * 클릭은 버튼과 같은 공통 함수(authSession.refresh)를 직접 부른다. ProfileView는 onMounted에서 소스를 읽기 전까지
 * 로딩만 그리므로 SSR로는 확인하지 않는다(격리 브라우저 확인은 docs/scrum23-auth-acceptance.md).
 */

const root = fileURLToPath(new URL('..', import.meta.url))
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

const UNCONFIRMED_NOTICE = '서버 문제로 로그인 상태를 확인하지 못했습니다'
const HELD_NOTICE = '이 탭의 로그인은 그대로 두었습니다'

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
  const [App, Notifications, PasswordChange, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] =
    await Promise.all([
      vite.ssrLoadModule('/src/App.vue'),
      vite.ssrLoadModule('/src/views/notifications/NotificationsView.vue'),
      vite.ssrLoadModule('/src/views/profile/PasswordChangeView.vue'),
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
        { path: '/login', name: 'login', component: empty },
        { path: '/signup', name: 'signup', component: empty },
        { path: '/prices', component: empty },
        { path: '/board', component: empty },
        { path: '/profile', name: 'profile', component: empty },
        { path: '/profile/password', name: 'profile-password', component: PasswordChange.default },
        { path: '/notifications', name: 'notifications', component: Notifications.default },
        { path: '/:pathMatch(.*)*', component: empty },
      ],
    })
    router.push(path)
    await router.isReady()
    const app = createSSRApp(App.default)
    // SCRUM-90: 화면이 Pinia 저장소를 쓰므로 렌더링마다 새 pinia를 꽂고, 끝나면 해제한다(알림은 로그인 상태에서 미읽음 수 조회 타이머를 건다).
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

function openBrowser() {
  const browser = createBrowser(server.origin)
  const hub = createChannelHub()
  const locks = createLockManager()
  return { tab: (options) => createTab(browser, { hub, locks, ...options }) }
}

async function settleTabs(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
}

/** 헤더(nav)만 */
function header(html) {
  return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
}

/** 로그인한 탭 a와, 첫 로딩(새로고침) 재발급이 503이라 확인 실패 상태인 탭 b. 화면에는 b를 꽂는다 */
async function startupUnavailable() {
  const opened = openBrowser()
  const a = opened.tab()
  await a.session.login(credentials)
  await flushChannelDeliveries()
  const b = opened.tab()
  server.control('refresh-503')
  await b.session.initialize()
  stub.useTestSession(b.session)
  return { a, b }
}

function assertUnconfirmedScreen(html, { title }) {
  assert.ok(html.includes(UNCONFIRMED_NOTICE), '공통 안내: 확인하지 못함')
  assert.ok(html.includes('data-state="login-unconfirmed"'), '본문: 로그인 확인 실패 상태')
  assert.ok(html.includes('로그인 상태를 확인하지 못했습니다'))
  assert.equal((html.match(/>\s*다시 시도\s*</g) ?? []).length, 2, '공통 안내와 본문 모두 다시 시도를 제시한다')
  assert.ok(html.includes('로그인으로 이동'))
  assert.ok(html.includes(`>${title}<`))
  assert.ok(!html.includes('로그인이 필요합니다'), '로그인 필요라고 단정하지 않는다')
  assert.ok(!html.includes('data-state="login-required"'))
  assert.ok(!html.includes('그대로 유지'), '서버 세션이 유지된다고 단정하지 않는다')
  assert.ok(!html.includes(HELD_NOTICE))
  const nav = header(html)
  assert.ok(nav.includes('>로그인<') && !nav.includes('>회원가입<'), '머리글은 비로그인 표시')
  assert.ok(!nav.includes('data-testid="account-menu-button"'), '인증된 것처럼(프로필 버튼) 표시하지 않는다')
}

describe('첫 로딩 503: 화면은 로그인 확인 실패와 다시 시도를 보이고 로그인 필요라고 단정하지 않는다', () => {
  it('알림 화면과 비밀번호 변경 화면', async () => {
    await startupUnavailable()
    assertUnconfirmedScreen(await renderPath('/notifications'), { title: '알림' })
    const password = await renderPath('/profile/password')
    assertUnconfirmedScreen(password, { title: '비밀번호 변경' })
    assert.ok(!password.includes('현재 비밀번호'), '인증된 내용(변경 양식)을 보이지 않는다')
  })

  it('다시 시도가 또 503이면 같은 화면을 유지하고, 복구 뒤 다시 시도는 로그인 화면으로 바뀐다', async () => {
    const { b } = await startupUnavailable()
    server.control('refresh-503')
    assert.equal((await b.session.refresh()).outcome, 'unavailable')
    assertUnconfirmedScreen(await renderPath('/notifications'), { title: '알림' })

    assert.equal((await b.session.refresh()).ok, true)
    const html = await renderPath('/profile/password')
    assert.ok(!html.includes(UNCONFIRMED_NOTICE))
    assert.ok(!html.includes('data-state="login-unconfirmed"'))
    assert.ok(html.includes('현재 비밀번호'), '복원 뒤 변경 양식')
    assert.ok(header(html).includes('data-testid="account-menu-button"'), '머리글 프로필 버튼(로그인 표시)')
  })

  it('다른 탭이 로그아웃하면 종료 안내와 로그인 필요로 바뀐다', async () => {
    const { a, b } = await startupUnavailable()
    await a.session.logout()
    await settleTabs(a, b)
    const html = await renderPath('/notifications')
    assert.ok(html.includes('다른 탭에서 로그인이 종료되어 이 탭도 로그아웃되었습니다.'))
    assert.ok(html.includes('data-state="login-required"'))
    assert.ok(!html.includes('data-state="login-unconfirmed"'))
    assert.ok(!html.includes(UNCONFIRMED_NOTICE))
  })

  it('다른 탭의 재발급 결과가 불명확하면 재로그인 안내로 바뀐다', async () => {
    const { a, b } = await startupUnavailable()
    server.control('refresh-503-proxy')
    await a.session.refresh()
    await settleTabs(a, b)
    const html = await renderPath('/profile/password')
    assert.ok(html.includes('로그인 상태를 확인하지 못해 보안을 위해 로그인 유지를 멈췄습니다. 다시 로그인해 주세요.'))
    assert.ok(html.includes('로그인이 필요합니다'))
    assert.ok(!html.includes('data-state="login-unconfirmed"'))
    assert.ok(!html.includes(UNCONFIRMED_NOTICE))
  })
})

describe('토큰을 가진 탭의 503(기존 인증 탭): 로그인을 그대로 두는 안내와 인증 화면을 유지한다', () => {
  it('만료 뒤 재발급 503: held 안내, 머리글 로그아웃, 확인 실패 상태가 아니다', async () => {
    const opened = openBrowser()
    const a = opened.tab()
    await a.session.login(credentials)
    stub.useTestSession(a.session)
    server.control('expire-access')
    server.control('refresh-503')
    await assert.rejects(a.api.get('/members/me'))
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().notice?.session, 'held')

    const html = await renderPath('/profile/password')
    assert.ok(html.includes(HELD_NOTICE))
    assert.ok(!html.includes(UNCONFIRMED_NOTICE))
    assert.ok(!html.includes('data-state="login-unconfirmed"'))
    assert.ok(!html.includes('로그인이 필요합니다'))
    assert.ok(html.includes('현재 비밀번호'), '인증된 화면을 유지한다')
    assert.ok(header(html).includes('data-testid="account-menu-button"'), '머리글 프로필 버튼(로그인 표시)')
  })
})
