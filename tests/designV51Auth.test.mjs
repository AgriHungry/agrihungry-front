import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { isStartupCheckNotice } from '../src/auth/sessionNoticeView.js'
import { createBrowser, createChannelHub, createLockManager, createTab, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-135 디자인 v5.1 6차: 로그인 흔적이 없는 방문자의 세션 안내 띠, 인증 화면의 배치 규칙.
 * 세션은 실제 session.js를 개발용 인증 mock(HTTP, 대역)에 연결하고, 화면은 Vite SSR로 그린다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }

let server
let vite
let stub
let renderNotice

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
          return normalized === '@/auth/appSession' || /\/src\/auth\/appSession(\.js)?$/.test(normalized) ? stubPath : null
        },
      },
    ],
  })
  stub = await vite.ssrLoadModule(stubPath)
  const [Notice, { createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    vite.ssrLoadModule('/src/components/common/SessionNotice.vue'),
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  renderNotice = async () => {
    const empty = { render: () => null }
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: empty }, { path: '/login', component: empty }] })
    router.push('/')
    await router.isReady()
    const app = createSSRApp(Notice.default)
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
  return { browser, tab: (options) => createTab(browser, { hub, locks, ...options }) }
}
const band = (html) => html.includes('data-testid="session-notice"')

describe('로그인 상태 확인 실패 띠 (SCRUM-135)', () => {
  it('첫 확인 실패 안내만 해당한다: 재로그인·로그아웃 실패·토큰을 가진 탭의 장애는 아니다', () => {
    assert.equal(isStartupCheckNotice({ kind: 'startup-unknown' }), true)
    assert.equal(isStartupCheckNotice({ kind: 'refresh-unavailable', session: 'unconfirmed' }), true)
    for (const notice of [{ kind: 'refresh-unavailable', session: 'held' }, { kind: 'reauth-required' }, { kind: 'logout-failed' }, null]) {
      assert.equal(isStartupCheckNotice(notice), false, JSON.stringify(notice))
    }
  })

  it('로그인한 적 없는 브라우저: 첫 재발급이 불명확해도 띠를 그리지 않는다 (상태·차단 규칙은 그대로)', async () => {
    const opened = openBrowser()
    server.control('refresh-503-proxy')
    const first = opened.tab()
    await first.session.initialize()
    stub.useTestSession(first.session)
    assert.equal(first.session.getState().notice?.kind, 'startup-unknown')
    assert.equal(first.session.hasLoginTrace(), false)
    assert.equal(band(await renderNotice()), false)

    // 남은 표식 때문에 다음 탭도 같은 안내 상태지만 띠는 없다
    const next = opened.tab()
    await next.session.initialize()
    stub.useTestSession(next.session)
    assert.equal(next.session.getState().notice?.kind, 'startup-unknown')
    assert.equal(band(await renderNotice()), false)
  })

  it('로그인한 적 있는 브라우저: 지금처럼 띠를 보인다', async () => {
    const opened = openBrowser()
    const a = opened.tab()
    await a.session.login(credentials)
    await flushChannelDeliveries()
    assert.equal(a.session.hasLoginTrace(), true)
    server.control('refresh-503-proxy')
    const b = opened.tab()
    await b.session.initialize()
    stub.useTestSession(b.session)
    const html = await renderNotice()
    assert.ok(band(html))
    assert.match(html, /로그인 상태를 확인하지 못했습니다/)
  })

  it('저장소를 읽을 수 없으면 알 수 없으므로 흔적이 있다고 본다', async () => {
    const opened = openBrowser()
    const tab = opened.tab()
    opened.browser.storage.failRead = true
    assert.equal(tab.session.hasLoginTrace(), true)
  })
})

describe('인증 화면 배치 (v5.1)', () => {
  const views = ['src/views/auth/LoginView.vue', 'src/views/auth/SignupView.vue', 'src/views/auth/SocialSignupView.vue', 'src/views/auth/PasswordResetView.vue']

  it('화면마다 흰 카드 한 장이고, 오류 상자는 첫 입력칸보다 뒤에 있어 나타나도 입력칸이 밀리지 않는다', () => {
    for (const rel of [...views, 'src/views/profile/PasswordChangeView.vue']) assert.match(read(rel), /class="auth-card"/, rel)
    for (const [rel, first, box] of [
      ['src/views/auth/LoginView.vue', 'id="login-email"', 'id="login-error"'],
      ['src/views/auth/SignupView.vue', 'id="signup-email"', 'ref="errorSummaryRef"'],
      ['src/views/auth/PasswordResetView.vue', 'id="reset-email"', 'id="reset-error"'],
      ['src/views/profile/PasswordChangeView.vue', ':id="field.id"', 'ref="errorRef" class="form-error"'],
    ]) {
      const source = read(rel).split('<template>')[1]
      assert.ok(source.indexOf(first) < source.indexOf(box), rel)
    }
  })

  it('안내 한 줄의 자리를 늘 남긴다', () => {
    assert.match(read('src/styles/base.css'), /\.auth-page \.field-message--slot \{[^}]*min-height: 18px;/)
    assert.match(read('src/views/profile/PasswordChangeView.vue'), /field-message field-message--slot field-message--error/)
  })

  it('가입 입력 안내는 placeholder로 보이고 설명 글은 읽히게 남긴다', () => {
    const signup = read('src/views/auth/SignupView.vue')
    assert.match(signup, /id="signup-nickname-hint" class="field-hint visually-hidden"/)
    assert.match(signup, /placeholder="한글·영문·숫자 2~12자"/)
    assert.match(signup, /aria-describedby="`signup-password-hint/)
  })
})
