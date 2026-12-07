import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { OAUTH_STARTED_KEY, startSocialLogin } from '../src/auth/socialLogin.js'
import { createBrowser, createMemoryStorage, createTab, delay, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 로그인·콜백 화면의 마운트 뒤 동작. 실제 SFC의 setup을 DOM 없는 Vue 렌더러에 마운트한다(템플릿은 그리지 않음).
 * '@/auth/appSession'만 대역이며, 콜백 화면에는 실제 session.js(개발용 인증 mock)를 연결한다. 실제 브라우저 검증이 아니다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-social-mount-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
// SCRUM-90: 화면은 Pinia 인증 저장소(src/stores/auth.js)를 거쳐 이 세션을 본다. 저장소가 쓰는 getState·subscribe만 대역으로 둔다.
export const baseSession = () => ({
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
})
export const authSession = baseSession()
export const takeAuthFlash = () => null
`
const LOGIN = '/src/views/auth/LoginView.vue'
const CALLBACK = '/src/views/auth/OAuthCallbackView.vue'

let vite
let server
before(async () => {
  server = await startMockServer()
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-social-mount-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
})
after(async () => {
  await vite?.close()
  await server.close()
})

const apps = []
const pinias = new Map() // app → pinia (SCRUM-90: 화면이 쓰는 저장소의 세션 구독을 테스트마다 해제한다)
beforeEach(() => {
  server.control('reset')
  const window = new EventTarget()
  window.sessionStorage = createMemoryStorage()
  globalThis.window = window
})
afterEach(async () => {
  for (const app of apps.splice(0)) {
    app.unmount()
    disposePinia(pinias.get(app))
  }
  delete globalThis.window
  await settleAuthHarness()
})

const noop = () => {}
const nodeOps = {
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  insert: noop,
  remove: noop,
  patchProp: noop,
  setText: noop,
  setElementText: noop,
  parentNode: () => null,
  nextSibling: () => null,
}

async function mount(path, url, { session, replace } = {}) {
  const [{ createRenderer }, { createRouter, createMemoryHistory }, stub, { default: View }] = await Promise.all([
    import('vue'),
    import('vue-router'),
    vite.ssrLoadModule('@/auth/appSession'),
    vite.ssrLoadModule(path),
  ])
  for (const key of Object.keys(stub.authSession)) delete stub.authSession[key]
  Object.assign(stub.authSession, stub.baseSession()) // SCRUM-90: 저장소가 쓰는 getState·subscribe는 항상 있다
  stub.state.value = { status: 'anonymous', busy: null, notice: null }
  if (session) {
    Object.assign(stub.authSession, session)
    if (session.getState) {
      stub.state.value = session.getState()
      session.subscribe((next) => (stub.state.value = next))
    }
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/auth/oauth/signup', name: 'social-signup', component: { render: () => null } }, { path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push(url)
  const realReplace = router.replace
  const replaced = []
  router.replace = (to) => {
    replaced.push(to)
    return replace ? replace(to, realReplace) : realReplace(to)
  }
  const app = createRenderer(nodeOps).createApp({ ...View, ssrRender: undefined, render: () => null })
  app.config.warnHandler = noop
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  const pinia = createPinia()
  pinias.set(app, pinia)
  app.use(pinia).use(router)
  app.provide(Symbol.for('v-scx'), {}) // SSR용으로 컴파일된 setup의 useSSRContext()
  const vm = app.mount({})
  apps.push(app)
  return { screen: vm.$.setupState, router, replaced, errors, stub, app }
}

async function until(check) {
  for (let i = 0; i < 100 && !check(); i += 1) await delay(5)
}

async function callbackTab({ cookie = true } = {}) {
  const browser = createBrowser(server.origin)
  if (cookie) {
    const other = createBrowser(server.origin)
    await createTab(other).session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
    browser.cookies.set(REFRESH_COOKIE, other.cookies.get(REFRESH_COOKIE))
  }
  return { browser, ...createTab(browser) }
}

const markStarted = () =>
  startSocialLogin('google', { apiBaseUrl: '/api/v1', storage: globalThis.window.sessionStorage, navigate: noop })

describe('2. 콜백 화면: 주소 정리나 이동이 거부돼도 로딩에 멈추지 않는다', () => {
  it('query를 지우는 replace가 거부되면 실패 안내로 끝난다', async () => {
    const tab = await callbackTab()
    markStarted()
    const { screen, errors } = await mount(CALLBACK, '/auth/oauth/callback?status=SUCCESS', {
      session: tab.session,
      replace: () => Promise.reject(new Error('replace failed')),
    })
    await until(() => screen.view !== 'SUCCESS')
    assert.equal(screen.view, 'FAILED')
    assert.deepEqual(errors, [])
    assert.equal(tab.session.getState().status, 'anonymous')
  })

  it('세션 단계가 예외를 던져도 실패 안내로 끝난다', async () => {
    markStarted()
    const session = {
      completeExternalLogin: () => {
        throw new Error('boom')
      },
      initialize: () => {
        throw new Error('boom')
      },
    }
    const { screen, errors, router } = await mount(CALLBACK, '/auth/oauth/callback?status=NEED_PROFILE', { session })
    await delay(20)
    assert.equal(screen.view, 'NEED_PROFILE')
    assert.equal(router.currentRoute.value.name, 'social-signup', '세션 단계의 예외와 관계없이 가입 화면으로 간다')
    assert.equal(router.currentRoute.value.fullPath, '/auth/oauth/signup', 'status query는 이미 지워졌다')
    assert.deepEqual(errors, [])
  })

  it('로그인 뒤 홈 이동이 거부되면 로그인됨 안내로 끝난다', async () => {
    const tab = await callbackTab()
    markStarted()
    const { screen, errors } = await mount(CALLBACK, '/auth/oauth/callback?status=SUCCESS', {
      session: tab.session,
      replace: (to, real) => (to === '/' ? Promise.reject(new Error('home failed')) : real(to)),
    })
    await until(() => screen.view !== 'SUCCESS')
    assert.equal(screen.view, 'SIGNED_IN')
    assert.deepEqual(errors, [])
  })
})

describe('6. 콜백 화면: A-5 503은 다시 시도', () => {
  it('다시 시도 안내를 보이고, 재발급 재시도가 성공하면 홈으로 간다', async () => {
    const tab = await callbackTab()
    markStarted()
    server.control('refresh-503')
    const { screen, router } = await mount(CALLBACK, '/auth/oauth/callback?status=SUCCESS', { session: tab.session })
    await until(() => screen.view !== 'SUCCESS')
    assert.equal(screen.view, 'UNAVAILABLE')
    tab.session.dismissNotice() // 위쪽 안내를 닫아도 화면의 다시 시도는 남는다
    await delay(5)
    assert.equal(screen.view, 'UNAVAILABLE')
    await tab.session.refresh()
    await until(() => router.currentRoute.value.path === '/')
    assert.equal(router.currentRoute.value.path, '/')
    assert.equal(tab.browser.storage.getItem('agrihungry-auth-login-seq'), '1')
  })

  it('다시 시도가 확정 실패하면 실패 안내로 바뀐다', async () => {
    const tab = await callbackTab()
    markStarted()
    server.control('refresh-503')
    const { screen } = await mount(CALLBACK, '/auth/oauth/callback?status=SUCCESS', { session: tab.session })
    await until(() => screen.view === 'UNAVAILABLE')
    server.control('revoke-all')
    await tab.session.refresh()
    await until(() => screen.view === 'FAILED')
    assert.equal(screen.view, 'FAILED')
  })
})

describe('7. 콜백 화면: query 없는 재진입', () => {
  it('세션이 복원되면 홈으로 간다', async () => {
    const tab = await callbackTab()
    const { router } = await mount(CALLBACK, '/auth/oauth/callback', { session: tab.session })
    await until(() => router.currentRoute.value.path === '/')
    assert.equal(router.currentRoute.value.path, '/')
  })

  it('복원할 세션이 없으면 실패 안내', async () => {
    const tab = await callbackTab({ cookie: false })
    const { screen } = await mount(CALLBACK, '/auth/oauth/callback', { session: tab.session })
    await until(() => screen.view === 'FAILED')
    assert.equal(screen.view, 'FAILED')
  })
})

describe('4. 로그인 화면: 표시 지우기', () => {
  const restored = (persisted) => Object.assign(new Event('pageshow'), { persisted })
  const marked = () => globalThis.window.sessionStorage.getItem(OAUTH_STARTED_KEY) !== null

  it('bfcache 복원(pageshow persisted)에서 지우고, 일반 pageshow와 화면을 벗어난 뒤에는 건드리지 않는다', async () => {
    const { app } = await mount(LOGIN, '/login')
    markStarted()
    globalThis.window.dispatchEvent(restored(false))
    assert.equal(marked(), true)
    globalThis.window.dispatchEvent(restored(true))
    assert.equal(marked(), false)
    app.unmount()
    disposePinia(pinias.get(app))
    apps.splice(apps.indexOf(app), 1)
    markStarted()
    globalThis.window.dispatchEvent(restored(true))
    assert.equal(marked(), true)
  })

  for (const [name, login, left] of [
    ['성공하면 지운다', async () => ({ ok: true }), false],
    ['실패하면 남긴다', async () => Promise.reject(new Error('nope')), true],
  ]) {
    it(`이메일 로그인이 ${name}`, async () => {
      const { screen } = await mount(LOGIN, '/login', { session: { login } })
      markStarted()
      screen.email = MOCK_ACCOUNT.email
      screen.password = MOCK_ACCOUNT.password
      await screen.onSubmit()
      assert.equal(marked(), left)
    })
  }
})

describe('3. 로그인 화면: 세션이 바쁘면 소셜 로그인을 시작하지 않는다', () => {
  for (const [name, state] of [
    ['initializing', { status: 'initializing', busy: null, notice: null }],
    ['refreshing', { status: 'anonymous', busy: 'refreshing', notice: null }],
    ['logging-in', { status: 'anonymous', busy: 'logging-in', notice: null }],
  ]) {
    it(`${name}: 클릭 처리도 표시를 남기거나 이동하지 않는다`, async () => {
      const { screen, stub } = await mount(LOGIN, '/login')
      const visited = []
      globalThis.window.location = { assign: (url) => visited.push(url) }
      stub.state.value = state
      screen.onSocialLogin('google')
      assert.deepEqual(visited, [])
      assert.equal(globalThis.window.sessionStorage.getItem(OAUTH_STARTED_KEY), null)
      stub.state.value = { status: 'anonymous', busy: null, notice: null }
      screen.onSocialLogin('google')
      assert.equal(visited.length, 1)
    })
  }
})
