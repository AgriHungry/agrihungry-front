import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT, MOCK_RESET_CODE } from '../mock-server/authMock.js'
import { PASSWORD_RESET_DONE_FLASH } from '../src/auth/passwordReset.js'
import { createMemoryStorage, delay, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 비밀번호 찾기·재설정 화면과 설정(VITE_PASSWORD_RESET).
 * - 초기 렌더링은 Vite SSR(설정 꺼짐·켜짐의 로그인 링크, 재설정 화면의 첫 단계).
 * - 라우터 등록은 실제 router/index.js를 가짜 history로 불러 확인한다.
 * - 화면 동작은 실제 SFC의 setup을 DOM 없는 Vue 렌더러에 마운트하고 실제 인증 mock(HTTP)에 연결해 실행한다(템플릿은 그리지 않음).
 * '@/auth/appSession'만 대역이다. 실제 브라우저 검증은 README의 화면 확인 절을 따른다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-password-reset-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
import { createHttpClient } from '@/api/httpClient'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
}
export const takeAuthFlash = () => null
// 화면이 쓰는 모듈 그래프 안에서 만들어야 ApiError 클래스가 같다
export const authClient = createHttpClient({ baseUrl: globalThis.__resetBaseUrl })
export const setAuthFlash = (message) => globalThis.__resetStub.flashes.push(message)
`
const LOGIN = '/src/views/auth/LoginView.vue'
const RESET = '/src/views/auth/PasswordResetView.vue'
const PW = 'new-password-1234'

async function withVite(vars, run) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  Object.assign(process.env, { VITE_USE_MOCK: 'false', ...vars })
  let vite
  try {
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'test-password-reset-session',
          enforce: 'pre',
          resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
          load: (id) => (id === STUB ? stubSource : null),
        },
      ],
    })
    return await run(vite)
  } finally {
    await vite?.close()
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    delete process.env.VITE_USE_MOCK
  }
}

async function renderSsr(vite, viewPath, url, status = 'anonymous') {
  const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
    import('vue'),
    import('vue/server-renderer'),
    import('vue-router'),
  ])
  const stub = await vite.ssrLoadModule('@/auth/appSession')
  stub.state.value = { status, busy: null, notice: null }
  const { default: View } = await vite.ssrLoadModule(viewPath)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/password-reset', name: 'password-reset', component: { render: () => null } },
      { path: '/:p(.*)*', component: { render: () => null } },
    ],
  })
  const app = createSSRApp(View)
  const pinia = createPinia()
  app.use(pinia).use(router)
  try {
    await router.push(url)
    return await renderToString(app)
  } finally {
    disposePinia(pinia)
  }
}

describe('설정 꺼짐(기본): 링크 없음, 주소로 들어가도 화면 없음', () => {
  for (const value of [undefined, '', 'false', '1', 'yes']) {
    it(`VITE_PASSWORD_RESET=${JSON.stringify(value)}: 로그인 화면에 링크가 없다`, async () => {
      const vars = value === undefined ? { VITE_PASSWORD_RESET: '' } : { VITE_PASSWORD_RESET: value }
      const html = await withVite(vars, (vite) => renderSsr(vite, LOGIN, '/login'))
      assert.ok(!html.includes('비밀번호를 잊으셨나요?'))
      assert.ok(!html.includes('password-reset'))
      assert.ok(html.includes('id="login-email"'), '로그인 폼은 그대로')
    })
  }

  it('기본 설정에서 /password-reset은 라우터에 없어 "페이지를 찾을 수 없음"이다', async () => {
    const resolved = await withVite({ VITE_PASSWORD_RESET: '' }, (vite) => resolveWithRealRouter(vite, '/password-reset'))
    assert.equal(resolved.name, 'not-found')
  })
})

describe('설정 켜짐: VITE_PASSWORD_RESET=true', () => {
  it('로그인 화면에 "비밀번호를 잊으셨나요?" 링크가 보이고 52px 이상 누르는 요소(.button)다', async () => {
    const html = await withVite({ VITE_PASSWORD_RESET: 'true' }, (vite) => renderSsr(vite, LOGIN, '/login'))
    assert.match(html, /<a href="\/password-reset"[^>]*class="button button--secondary button--block"[^>]*>비밀번호를 잊으셨나요\?<\/a>/)
    assert.ok(html.includes('id="login-email"'))
  })

  it('로그인 상태에서는 링크가 보이지 않는다', async () => {
    const html = await withVite({ VITE_PASSWORD_RESET: 'true' }, (vite) => renderSsr(vite, LOGIN, '/login', 'authenticated'))
    assert.ok(!html.includes('비밀번호를 잊으셨나요?'))
  })

  it('/password-reset이 공개(guestOnly) 라우트로 등록된다', async () => {
    const resolved = await withVite({ VITE_PASSWORD_RESET: 'true' }, (vite) => resolveWithRealRouter(vite, '/password-reset'))
    assert.equal(resolved.name, 'password-reset')
    assert.equal(resolved.meta.guestOnly, true)
    assert.notEqual(resolved.meta.requiresAuth, true)
  })

  it('첫 단계는 이메일 입력이다(제목·입력칸·버튼). 코드·비밀번호 칸은 아직 없다', async () => {
    const html = await withVite({ VITE_PASSWORD_RESET: 'true' }, (vite) => renderSsr(vite, RESET, '/password-reset'))
    assert.match(html, /<h1 id="page-title"[^>]*>비밀번호 찾기<\/h1>/)
    assert.match(html, /<input id="reset-email"[^>]*type="email"[^>]*autocomplete="email"/)
    assert.match(html, /인증 코드 보내기/)
    assert.doesNotMatch(html, /reset-code|reset-new-password/)
    assert.match(html, /1단계 \/ 3단계/)
  })
})

describe('화면 구성 약속 (템플릿 원문)', () => {
  const source = readFileSync(new URL('../src/views/auth/PasswordResetView.vue', import.meta.url), 'utf8')
  it('코드 입력칸: 숫자 키패드·한 번 쓰는 코드 자동 입력', () => {
    assert.match(source, /id="reset-code"[\s\S]*?inputmode="numeric"[\s\S]*?autocomplete="one-time-code"/)
  })
  it('새 비밀번호 칸은 new-password 자동 완성, 오류는 aria-describedby로 입력칸과 연결', () => {
    assert.equal((source.match(/autocomplete="new-password"/g) ?? []).length, 2)
    assert.match(source, /id="reset-error"[^>]*role="alert"/)
    assert.match(source, /:aria-describedby="describedBy"/)
    assert.match(source, /aria-describedby="reset-resend-hint"/)
  })
  it('남은 시간은 눈에만 보이고(aria-hidden) 스크린 리더에는 정해진 때만 알린다', () => {
    assert.match(source, /<strong aria-hidden="true" data-testid="reset-remaining">/)
    assert.match(source, /data-testid="reset-resend-wait"[^>]*>|aria-hidden="true" data-testid="reset-resend-wait"/)
  })
  it('토큰·코드·비밀번호를 저장소·주소·콘솔에 쓰지 않는다', () => {
    const logic = readFileSync(new URL('../src/auth/passwordReset.js', import.meta.url), 'utf8')
    for (const text of [source, logic]) {
      assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|console\./)
      assert.doesNotMatch(text, /router\.(push|replace)\([^)]*(email|code|token|Token)/)
    }
  })
  it('글자 크기·색을 직접 정하지 않는다(base.css 변수와 기존 클래스만)', () => {
    assert.doesNotMatch(source, /<style|font-size|#[0-9a-fA-F]{3,6}\b|\bpx\b/)
  })
})

/** 실제 router/index.js를 불러 주소를 해석한다. 브라우저 history는 가짜다. */
async function resolveWithRealRouter(vite, path) {
  const location = { pathname: '/', search: '', hash: '', href: 'http://localhost/' }
  const history = { state: null, length: 1, pushState() {}, replaceState() {}, go() {}, back() {}, forward() {}, scrollRestoration: 'auto' }
  const window = { history, location, addEventListener() {}, removeEventListener() {}, scrollX: 0, scrollY: 0 }
  const saved = { window: globalThis.window, location: globalThis.location, history: globalThis.history }
  Object.assign(globalThis, { window, location, history })
  try {
    const { default: router } = await vite.ssrLoadModule('/src/router/index.js')
    const resolved = router.resolve(path)
    return { name: resolved.name, meta: resolved.meta }
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k]
      else globalThis[k] = v
    }
  }
}

describe('화면 동작 (실제 인증 mock 연결)', () => {
  let server
  let vite
  let flashes
  const apps = []
  const pinias = new Map()

  before(async () => {
    server = await startMockServer()
    globalThis.__resetBaseUrl = `${server.origin}/api/v1`
    process.env.VITE_USE_MOCK = 'false'
    process.env.VITE_PASSWORD_RESET = 'true'
    vite = await createServer({
      root,
      configFile: `${root}/vite.config.js`,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'test-password-reset-session',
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
    delete globalThis.__resetBaseUrl
    delete process.env.VITE_USE_MOCK
    delete process.env.VITE_PASSWORD_RESET
  })
  beforeEach(() => {
    server.control('reset')
    flashes = []
    const window = new EventTarget()
    window.sessionStorage = createMemoryStorage()
    window.localStorage = createMemoryStorage()
    globalThis.window = window
    globalThis.__resetStub = { flashes }
  })
  afterEach(async () => {
    for (const app of apps.splice(0)) {
      app.unmount()
      disposePinia(pinias.get(app))
    }
    delete globalThis.window
    delete globalThis.__resetStub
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

  async function mount() {
    const [{ createRenderer }, { createRouter, createMemoryHistory }, { default: View }] = await Promise.all([
      import('vue'),
      import('vue-router'),
      vite.ssrLoadModule(RESET),
    ])
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    await router.push('/password-reset')
    const app = createRenderer(nodeOps).createApp({ ...View, ssrRender: undefined, render: () => null })
    app.config.warnHandler = noop
    const errors = []
    app.config.errorHandler = (error) => errors.push(error)
    const pinia = createPinia()
    pinias.set(app, pinia)
    app.use(pinia).use(router)
    app.provide(Symbol.for('v-scx'), {})
    const vm = app.mount({})
    apps.push(app)
    return { screen: vm.$.setupState, router, errors, app }
  }
  const until = async (check) => {
    for (let i = 0; i < 200 && !check(); i += 1) await delay(5)
  }
  const counters = () => server.counters()
  // 화면과 같은 모듈 그래프의 입력 중 표시를 읽는다
  const hasUnsavedInput = async () => (await vite.ssrLoadModule('/src/router/unsavedInput.js')).hasUnsavedInput()

  it('성공 흐름: 단계마다 안내가 바뀌고, 끝나면 입력이 지워지고 로그인 화면으로 가며 안내가 전달된다(주소에 값 없음)', async () => {
    const { screen, router, errors } = await mount()
    assert.equal(screen.step, 'email')
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    assert.equal(screen.step, 'code')
    assert.equal(screen.notice, '가입된 이메일이면 인증 코드를 보냈습니다. 메일함을 확인해 주세요.')
    assert.equal(screen.canResend, false, '60초 잠금')
    assert.ok(screen.resendSeconds >= 59 && screen.resendSeconds <= 60)
    assert.ok(screen.remainingSeconds >= 299 && screen.remainingSeconds <= 300)
    assert.equal(screen.timeAnnouncement, '', '시간은 매초 알리지 않는다')
    assert.equal(await hasUnsavedInput(), true)

    screen.code = MOCK_RESET_CODE
    await screen.onVerify()
    assert.equal(screen.step, 'password')
    assert.equal(screen.code, '', '코드는 지워진다')

    screen.newPassword = PW
    screen.confirmPassword = PW
    await screen.onReset()
    assert.deepEqual(flashes, [PASSWORD_RESET_DONE_FLASH])
    assert.equal(PASSWORD_RESET_DONE_FLASH, '비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.')
    assert.equal(router.currentRoute.value.fullPath, '/login', '주소에 이메일·코드·토큰이 없다')
    assert.equal(screen.newPassword, '')
    assert.equal(screen.confirmPassword, '')
    assert.deepEqual(errors, [])
    // 저장소에 아무것도 남지 않는다
    assert.equal(globalThis.window.sessionStorage.length ?? 0, 0)
    assert.equal(globalThis.window.localStorage.length ?? 0, 0)
    assert.deepEqual(counters(), { ...counters(), pwresetCode: 1, pwresetVerify: 1, pwresetReset: 1 })
  })

  it('중복 제출 방지: 코드 요청·확인·재설정을 연달아 눌러도 요청은 한 번씩이다', async () => {
    const { screen } = await mount()
    screen.email = MOCK_ACCOUNT.email
    await Promise.all([screen.onRequestCode(), screen.onRequestCode(), screen.onRequestCode()])
    assert.equal(counters().pwresetCode, 1)
    screen.code = MOCK_RESET_CODE
    await Promise.all([screen.onVerify(), screen.onVerify()])
    assert.equal(counters().pwresetVerify, 1)
    screen.newPassword = PW
    screen.confirmPassword = PW
    await Promise.all([screen.onReset(), screen.onReset()])
    assert.equal(counters().pwresetReset, 1)
    assert.deepEqual(flashes, [PASSWORD_RESET_DONE_FLASH])
  })

  it('다시 보내기는 60초 동안 요청을 보내지 않고, 코드 입력칸·남은 안내가 유지된다', async () => {
    const { screen } = await mount()
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    screen.code = '12'
    await screen.onResend()
    assert.equal(counters().pwresetCode, 1, '잠긴 동안은 요청 없음')
    assert.equal(screen.code, '12')
    assert.equal(screen.step, 'code')
  })

  it('오류 안내: 코드 틀림(남은 기회)·발송 불가·토큰 무효 후 처음부터', async () => {
    const { screen } = await mount()
    server.control('pwreset-unavailable')
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    assert.equal(screen.step, 'email')
    assert.match(screen.errorMessage, /지금은 사용할 수 없습니다/)
    assert.doesNotMatch(screen.errorMessage, /mock-internal/)

    await screen.onRequestCode()
    assert.equal(screen.step, 'code')
    screen.code = '000000'
    await screen.onVerify()
    assert.match(screen.errorMessage, /맞지 않습니다.*남은 기회는 4번/)
    screen.code = MOCK_RESET_CODE
    await screen.onVerify()
    assert.equal(screen.step, 'password')

    server.control('pwreset-token-invalid')
    screen.newPassword = PW
    screen.confirmPassword = PW
    await screen.onReset()
    assert.equal(screen.step, 'email')
    assert.match(screen.notice, /처음부터 다시 해 주세요/)
    assert.equal(screen.newPassword, '', '새 비밀번호는 지워진다')
    assert.equal(screen.email, MOCK_ACCOUNT.email)
    assert.deepEqual(flashes, [])
  })

  it('결과 불명: 로그인 안내 단계로 가고 자동으로 다시 보내지 않으며 입력은 지워진다', async () => {
    const { screen, router } = await mount()
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    screen.code = MOCK_RESET_CODE
    await screen.onVerify()
    server.control('pwreset-unknown-committed')
    screen.newPassword = PW
    screen.confirmPassword = PW
    await screen.onReset()
    assert.equal(screen.step, 'unknown')
    assert.match(screen.notice, /먼저 새 비밀번호로 로그인해 보세요/)
    assert.equal(screen.newPassword, '')
    assert.equal(counters().pwresetReset, 1)
    assert.equal(router.currentRoute.value.fullPath, '/password-reset')
    assert.deepEqual(flashes, [], '성공 안내를 띄우지 않는다')
  })

  it('화면을 떠나면 진행 중 요청을 취소하고 늦은 응답은 버리며 입력·토큰을 지운다', async () => {
    const { screen, app } = await mount()
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    screen.code = MOCK_RESET_CODE
    server.holdRequests('/auth/password-reset/verifications', 2, { maxWaitMs: 100 }) // 두 번째가 오지 않으므로 상한까지 붙잡힌다
    const pending = screen.onVerify()
    await delay(10)
    assert.equal(screen.busy, true)
    app.unmount()
    apps.splice(apps.indexOf(app), 1)
    await pending
    await delay(150) // 붙잡아 둔 요청이 서버에서 처리되고 응답이 돌아올 시간
    assert.equal(screen.code, '', '언마운트 때 입력을 지운다')
    assert.equal(await hasUnsavedInput(), false, '입력 중 표시가 해제된다')
    assert.equal(screen.step, 'code', '늦은 응답은 단계를 바꾸지 않는다')
    assert.deepEqual(flashes, [])
  })

  it('이메일 다시 입력: 단계가 처음으로, 코드·진행 상태가 지워진다', async () => {
    const { screen } = await mount()
    screen.email = MOCK_ACCOUNT.email
    await screen.onRequestCode()
    screen.code = '123'
    screen.onChangeEmail()
    assert.equal(screen.step, 'email')
    assert.equal(screen.code, '')
    assert.equal(screen.email, MOCK_ACCOUNT.email)
  })
})
