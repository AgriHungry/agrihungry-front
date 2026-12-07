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
const EMAIL_FOR_RENDER = MOCK_ACCOUNT.email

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

describe('설정 기본 켜짐: 설정이 없거나 비어 있거나 false가 아니면 켜짐', () => {
  // 빈 문자열은 "설정 없음"과 같다(Vite는 빈 값도 import.meta.env에 넣는다). 진짜 미설정은 아래에서 따로 확인한다.
  for (const value of ['', 'true', '1', 'yes', 'ture']) {
    it(`VITE_PASSWORD_RESET=${JSON.stringify(value)}: 링크가 보이고 라우트가 등록된다`, async () => {
      const { html, resolved } = await withVite({ VITE_PASSWORD_RESET: value }, async (vite) => ({
        html: await renderSsr(vite, LOGIN, '/login'),
        resolved: await resolveWithRealRouter(vite, '/password-reset'),
      }))
      assert.ok(html.includes('비밀번호를 잊으셨나요?'))
      assert.equal(resolved.name, 'password-reset')
    })
  }

  it('설정 자체가 없어도(환경 변수 없음) 링크가 보이고 라우트가 등록된다', async () => {
    const saved = process.env.VITE_PASSWORD_RESET
    delete process.env.VITE_PASSWORD_RESET
    try {
      const { html, resolved } = await withVite({}, async (vite) => ({
        html: await renderSsr(vite, LOGIN, '/login'),
        resolved: await resolveWithRealRouter(vite, '/password-reset'),
      }))
      assert.ok(html.includes('비밀번호를 잊으셨나요?'))
      assert.equal(resolved.name, 'password-reset')
    } finally {
      if (saved !== undefined) process.env.VITE_PASSWORD_RESET = saved
    }
  })
})

describe('설정 꺼짐: VITE_PASSWORD_RESET=false일 때만 링크 없음, 주소로 들어가도 화면 없음', () => {
  for (const value of ['false', ' False ', 'FALSE']) {
    it(`VITE_PASSWORD_RESET=${JSON.stringify(value)}: 로그인 화면에 링크가 없다`, async () => {
      const html = await withVite({ VITE_PASSWORD_RESET: value }, (vite) => renderSsr(vite, LOGIN, '/login'))
      assert.ok(!html.includes('비밀번호를 잊으셨나요?'))
      assert.ok(!html.includes('password-reset'))
      assert.ok(html.includes('id="login-email"'), '로그인 폼은 그대로')
    })
  }

  it('false 설정에서 /password-reset은 라우터에 없어 "페이지를 찾을 수 없음"이다', async () => {
    const resolved = await withVite({ VITE_PASSWORD_RESET: 'false' }, (vite) => resolveWithRealRouter(vite, '/password-reset'))
    assert.equal(resolved.name, 'not-found')
  })
})

describe('설정 켜짐: VITE_PASSWORD_RESET=true', () => {
  it('로그인 화면에 "비밀번호를 잊으셨나요?" 링크가 가입 링크와 같은 이동 줄(.form-footer a, 최소 높이 --touch-min)로 보인다', async () => {
    const html = await withVite({ VITE_PASSWORD_RESET: 'true' }, (vite) => renderSsr(vite, LOGIN, '/login'))
    // SCRUM-101: 이동 줄은 768px 이상 전용이 됐고, 767px 이하는 폼 안의 "비밀번호 찾기"(시안 A1)가 같은 곳으로 간다.
    assert.match(html, /<p class="auth-aside only-narrow">\s*<a href="\/password-reset" class="auth-aside-link">비밀번호 찾기<\/a>\s*<\/p>/)
    assert.match(html, /<p class="form-footer only-wide">\s*로그인이 안 되나요\?\s*<a href="\/password-reset"[^>]*>비밀번호를 잊으셨나요\?<\/a>\s*<\/p>/)
    for (const link of html.match(/<a href="\/password-reset"[^>]*>/g)) assert.doesNotMatch(link, /button/, '버튼 클래스와 .form-footer a 규칙이 겹치지 않는다')
    assert.equal((html.match(/class="form-footer[ "]/g) ?? []).length, 2, '비밀번호 찾기 줄 + 가입 줄')
    const css = readFileSync(new URL('../src/styles/base.css', import.meta.url), 'utf8')
    assert.match(css, /\.auth-page \.form-footer a,[\s\S]*?min-height: var\(--touch-min\)/)
    assert.match(css, /\.auth-page \.form-footer \+ \.form-footer \{[^}]*border-top: 0/, '구분선은 한 번만')
    assert.match(css, /--touch-min:\s*(5[2-9]|[6-9]\d)px/)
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
  it('남은 시간·재전송 대기는 눈에만 보이고(aria-hidden) 스크린 리더에는 정해진 때만 알린다', () => {
    // 여는 태그 하나를 통째로 잡는다(따옴표 안의 > 는 속성 값). aria-hidden이 같은 태그 안에 있어야 통과한다.
    const openingTag = (text, testid) =>
      text.match(new RegExp(`<[a-z]+(?:[^>"']|"[^"]*"|'[^']*')*?data-testid="${testid}"(?:[^>"']|"[^"]*"|'[^']*')*>`))?.[0]
    for (const testid of ['reset-remaining', 'reset-resend-wait']) {
      const tag = openingTag(source, testid)
      assert.ok(tag, testid)
      assert.match(tag, /\saria-hidden="true"(\s|>)/, testid)
    }
    // 이 검사가 aria-hidden 유무를 실제로 가르는지 확인한다
    assert.match(openingTag('<p v-if="a > 0" class="x" aria-hidden="true" data-testid="t">', 't'), /aria-hidden="true"/)
    assert.doesNotMatch(openingTag('<p v-if="a > 0" class="x" data-testid="t">', 't'), /aria-hidden/)
    assert.doesNotMatch(openingTag('<p data-testid="t" class="x">hello aria-hidden="true"</p>', 't'), /aria-hidden/)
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
  describe('SCRUM-28 검토 반영 (화면 동작)', () => {
    const EMAIL = MOCK_ACCOUNT.email
    let realNow
    // 화면 흐름과 인증 mock이 같은 Date.now()를 쓰므로 함께 멈추고 함께 흘린다(60초 재전송 간격·5분 만료를 기다리지 않는다)
    const freeze = () => {
      realNow = Date.now
      const base = realNow()
      let skew = 0
      Date.now = () => base + skew
      return { advance: (ms) => (skew += ms) }
    }
    afterEach(() => {
      if (realNow) Date.now = realNow
      realNow = undefined
    })
    const toPasswordStep = async (screen) => {
      screen.email = EMAIL
      await screen.onRequestCode()
      screen.code = MOCK_RESET_CODE
      await screen.onVerify()
      assert.equal(screen.step, 'password')
    }

    it('#1 코드 단계에서 "이메일 다시 입력" 뒤 같은 이메일: 요청 없이(429 없이) 코드 단계로 돌아오고 그 코드로 이어 갈 수 있다', async () => {
      const time = freeze()
      const { screen, errors } = await mount()
      screen.email = EMAIL
      await screen.onRequestCode()
      screen.code = '000000'
      await screen.onVerify() // 실패 1
      const before = screen.state
      time.advance(20_000)
      screen.onChangeEmail()
      assert.equal(screen.step, 'email')
      assert.equal(screen.email, EMAIL)
      await screen.onRequestCode() // 429가 아니라 코드 단계로 돌아온다
      assert.equal(counters().pwresetCode, 1, '서버에 다시 요청하지 않는다(보내면 재발급 간격으로 429)')
      assert.equal(screen.step, 'code')
      assert.equal(screen.state.notice, 'returned')
      assert.equal(screen.state.failCount, 1, '실패 횟수 유지')
      assert.equal(screen.state.resendAt, before.resendAt, '재전송 잠금 유지')
      assert.equal(screen.state.codeExpiresAt, before.codeExpiresAt, '남은 시간 유지')
      screen.code = MOCK_RESET_CODE
      await screen.onVerify()
      assert.equal(screen.step, 'password', '메일함의 유효한 코드로 이어 갈 수 있다')
      assert.deepEqual(errors, [])
    })

    it('#1 화면의 같은 이메일 다시 입력(onRequestCode)도 같다. 다른 이메일은 새로 시작한다', async () => {
      freeze()
      const { screen } = await mount()
      screen.email = EMAIL
      await screen.onRequestCode()
      screen.onChangeEmail()
      await screen.onRequestCode()
      assert.equal(screen.step, 'code')
      assert.equal(counters().pwresetCode, 1)
      screen.onChangeEmail()
      screen.email = 'someone-else@example.test'
      await screen.onRequestCode()
      assert.equal(counters().pwresetCode, 2)
      assert.equal(screen.state.notice, 'sent')
      assert.equal(screen.state.email, 'someone-else@example.test')
    })

    it('#1 새로고침 뒤 다시 요청해 429: 안내하고 "이미 받은 코드가 있으면 입력하기"로 코드 단계에 가서 메일함의 코드를 쓸 수 있다', async () => {
      freeze()
      const first = await mount()
      first.screen.email = EMAIL
      await first.screen.onRequestCode()
      first.app.unmount() // 새로고침: 화면 상태가 사라진다
      apps.splice(apps.indexOf(first.app), 1)

      const { screen } = await mount()
      screen.email = EMAIL
      await screen.onRequestCode()
      assert.equal(counters().pwresetCode, 2)
      assert.equal(screen.step, 'email')
      assert.equal(screen.errorMessage, '방금 코드를 보냈거나 요청이 많습니다. 1분 뒤에 다시 보낼 수 있습니다.')
      assert.equal(screen.state.canEnterReceivedCode, true)
      screen.onUseReceivedCode()
      assert.equal(screen.step, 'code')
      assert.equal(screen.state.codeKnown, false, '남은 시간은 알 수 없다')
      assert.equal(counters().pwresetCode, 2, '요청 없이 이동')
      await delay(0)
      assert.equal(screen.resendWaitText, '1분 뒤', '재전송은 서버가 말한 시간까지 잠긴다')
      screen.code = MOCK_RESET_CODE
      await screen.onVerify()
      assert.equal(screen.step, 'password')
    })

    it('#2 A-12가 토큰을 소비한 뒤 503: 안내 → 같은 토큰은 토큰 무효 → "비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요."', async () => {
      const { screen } = await mount()
      await toPasswordStep(screen)
      server.control('pwreset-503-consumed')
      screen.newPassword = PW
      screen.confirmPassword = PW
      await screen.onReset()
      assert.equal(screen.step, 'password')
      assert.equal(screen.errorMessage, '서버가 잠시 바쁩니다. 잠시 뒤에 다시 눌러 주세요. 계속 안 되면 처음부터 다시 해 주세요.')
      await screen.onReset()
      assert.equal(screen.step, 'email')
      assert.equal(screen.notice, '비밀번호가 바뀌지 않았습니다. 처음부터 다시 해 주세요.')
      assert.doesNotMatch(screen.notice, /이미 바뀌었다면|로그인/)
      assert.deepEqual(flashes, [])
    })

    it('#2 토큰을 소비하기 전의 503은 같은 토큰으로 다시 눌러 바뀐다(기존 변형)', async () => {
      const { screen } = await mount()
      await toPasswordStep(screen)
      server.control('pwreset-503')
      screen.newPassword = PW
      screen.confirmPassword = PW
      await screen.onReset()
      assert.equal(screen.step, 'password')
      await screen.onReset()
      assert.deepEqual(flashes, [PASSWORD_RESET_DONE_FLASH])
    })

    for (const [label, makeUnusable] of [
      [
        '횟수 초과',
        async (screen) => {
          for (let i = 0; i < 5; i += 1) {
            screen.code = '000000'
            await screen.onVerify()
          }
          assert.equal(screen.state.error.kind, 'attempts-exceeded')
        },
      ],
      [
        '만료',
        async (screen) => {
          server.control('pwreset-expired')
          screen.code = MOCK_RESET_CODE
          await screen.onVerify()
          assert.equal(screen.state.error.kind, 'code-expired')
        },
      ],
    ]) {
      it(`#4 ${label} 뒤 "다시 보내기"가 성공하면 코드 입력칸으로 포커스를 옮긴다`, async () => {
        const time = freeze()
        const { screen } = await mount()
        screen.email = EMAIL
        await screen.onRequestCode()
        await makeUnusable(screen)
        assert.equal(screen.state.codeUsable, false)
        const focused = []
        screen.codeRef = { focus: () => focused.push('code') }
        screen.headingRef = { focus: () => focused.push('heading') }
        time.advance(61_000)
        screen.clock = Date.now()
        await screen.onResend()
        await delay(0)
        assert.equal(screen.state.codeUsable, true)
        assert.equal(screen.state.notice, 'resent')
        assert.deepEqual(focused, ['code'])
      })
    }

    it('#5 코드 확인 요청 중에도 "다시 보낼 수 있습니다" 안내는 비었다가 채워지지 않는다(버튼만 잠긴다)', async () => {
      const time = freeze()
      const { screen } = await mount()
      screen.email = EMAIL
      await screen.onRequestCode()
      assert.equal(screen.resendAnnouncement, '')
      time.advance(61_000)
      screen.clock = Date.now()
      const announcement = '인증 코드를 다시 보낼 수 있습니다.'
      assert.equal(screen.resendAnnouncement, announcement)
      server.holdRequests('/auth/password-reset/verifications', 2, { maxWaitMs: 100 })
      screen.code = '000000'
      const pending = screen.onVerify()
      await delay(10)
      assert.equal(screen.busy, true)
      assert.equal(screen.resendAnnouncement, announcement, '요청 중에도 같은 문구')
      assert.equal(screen.canResend, false, '버튼은 요청 중 잠긴다')
      await pending
      assert.equal(screen.resendAnnouncement, announcement)
    })

    it('#6 남은 시간이 0이 되면 만료를 알리고 확인을 막는다. 눌러도 요청이 가지 않고 같은 안내를 한다', async () => {
      const time = freeze()
      const { screen } = await mount()
      screen.email = EMAIL
      await screen.onRequestCode()
      assert.equal(screen.timeUp, false)
      time.advance(299_000)
      screen.clock = Date.now()
      assert.equal(screen.timeUp, false)
      assert.equal(screen.timeAnnouncement, '코드 사용 시간이 1분 이하로 남았습니다.')
      time.advance(1_000)
      screen.clock = Date.now()
      assert.equal(screen.remainingSeconds, 0)
      assert.equal(screen.timeUp, true)
      screen.code = MOCK_RESET_CODE
      await screen.onVerify()
      assert.equal(counters().pwresetVerify, 0, '요청 없이')
      assert.equal(screen.step, 'code')
      assert.equal(screen.errorMessage, '코드 사용 시간이 지났습니다. "인증 코드 다시 보내기"를 눌러 새 코드를 받아 주세요.')
      // 다시 보내면 풀린다
      time.advance(60_000)
      screen.clock = Date.now()
      await screen.onResend()
      assert.equal(screen.timeUp, false)
      screen.code = MOCK_RESET_CODE
      await screen.onVerify()
      assert.equal(screen.step, 'password')
    })
  })

  describe('SCRUM-28 검토 반영 (실제 템플릿을 그린 결과)', () => {
    /** 실제 템플릿을 SSR로 그린다. run은 그리기 직전에 화면의 setup 상태로 흐름을 진행한다(실제 인증 mock에 요청). */
    async function renderScreen(run) {
      server.control('reset') // 같은 이메일의 재발급 간격(60초)·조작 대기열을 렌더마다 비운다
      return withVite({ VITE_PASSWORD_RESET: 'true' }, async (v) => {
        const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
          import('vue'),
          import('vue/server-renderer'),
          import('vue-router'),
        ])
        const stub = await v.ssrLoadModule('@/auth/appSession')
        stub.state.value = { status: 'anonymous', busy: null, notice: null }
        const { default: View } = await v.ssrLoadModule(RESET)
        const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
        await router.push('/password-reset')
        const app = createSSRApp(View)
        app.mixin({
          async serverPrefetch() {
            // createSSRApp은 루트 컴포넌트를 복사하므로 type 비교 대신 이 화면의 setup 상태인지로 알아본다
            if (typeof this.$.setupState?.onRequestCode === 'function') await run(this.$.setupState)
          },
        })
        const pinia = createPinia()
        app.use(pinia).use(router)
        try {
          return await renderToString(app)
        } finally {
          disposePinia(pinia)
        }
      })
    }
    const element = (html, pattern) => html.match(new RegExp(`<(?:button|p|input|strong)\\b(?:[^>"']|"[^"]*"|'[^']*')*?${pattern}(?:[^>"']|"[^"]*"|'[^']*')*>`))?.[0]
    const text = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ')
    let realNow
    afterEach(() => {
      if (realNow) Date.now = realNow
      realNow = undefined
    })
    const freezeNow = () => {
      realNow = Date.now
      const base = realNow()
      Date.now = () => base
    }
    const toCode = async (screen) => {
      screen.email = 'Typed.Address@example.test'
      await screen.onRequestCode()
    }

    it('#10 코드 단계: 입력한 이메일을 그대로 보여 준다(오타를 알아챌 수 있게). 가입 여부는 말하지 않는다', async () => {
      const html = await renderScreen(toCode)
      assert.match(html, /2단계 \/ 3단계/)
      const sentTo = html.match(/data-testid="reset-sent-to"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ''
      assert.match(text(sentTo), /입력한 이메일: Typed\.Address@example\.test/)
      assert.match(text(sentTo), /이메일 다시 입력/)
      assert.doesNotMatch(text(html), /가입되지 않|존재하지 않|없는 계정/)
    })

    it('#3 재전송 대기는 "840초"가 아니라 분으로 보인다(오류 문구와 같은 변환)', async () => {
      freezeNow()
      const html = await renderScreen(async (screen) => {
        await toCode(screen)
        screen.clock = Date.now() - 780_000 // 대기 840초
      })
      const wait = element(html, 'data-testid="reset-resend-wait"')
      assert.ok(wait, '대기 안내가 보인다')
      assert.match(wait, /aria-hidden="true"/, '매초 바뀌는 안내는 스크린 리더에서 숨긴다')
      assert.match(html, /data-testid="reset-resend-wait"[^>]*>14분 뒤에 다시 보낼 수 있습니다\./)
      assert.doesNotMatch(html, /840초/)
    })

    it('N3 재전송 성공 직후: 화면 시계를 갱신해 대기 "1분 뒤"·남은 시간 "5분 00초"로 보인다(1초 묵은 시계로 61초·"2분 뒤"로 올리지 않는다)', async () => {
      realNow = Date.now
      const base = realNow()
      let skew = 0
      Date.now = () => base + skew
      const html = await renderScreen(async (screen) => {
        await toCode(screen)
        skew += 61_000
        screen.clock = Date.now() // 1초 간격 시계가 마지막으로 돈 때
        skew += 900 // 시계가 다시 돌기 전에 재전송 응답이 온다
        await screen.onResend()
        assert.equal(screen.state.notice, 'resent')
      })
      assert.match(html, /data-testid="reset-resend-wait"[^>]*>1분 뒤에 다시 보낼 수 있습니다\./)
      assert.match(html, /남은 시간 5분 00초/)
      assert.doesNotMatch(html, /2분 뒤|5분 01초/)
    })

    it('#7 남은 시간은 aria-hidden으로 눈에만 보이고, 받은 코드를 직접 입력할 때(시간을 모를 때)는 아예 보이지 않는다', async () => {
      freezeNow()
      const known = await renderScreen(toCode)
      assert.match(element(known, 'data-testid="reset-remaining"') ?? '', /aria-hidden="true"/)
      assert.match(known, /남은 시간 5분 00초/)
      const unknown = await renderScreen(async (screen) => {
        screen.email = 'a@example.test'
        server.control('pwreset-429')
        await screen.onRequestCode()
        screen.onUseReceivedCode()
      })
      assert.match(unknown, /2단계 \/ 3단계/)
      assert.doesNotMatch(unknown, /reset-remaining|남은 시간/)
      assert.match(text(unknown), /코드는 받은 지 5분 동안 쓸 수 있습니다/)
    })

    it('#6 시간이 다 되면 화면에 만료를 알리고 확인 버튼이 잠긴다. 그 전에는 열려 있다', async () => {
      freezeNow()
      const open = await renderScreen(toCode)
      assert.doesNotMatch(open, /reset-time-up/)
      assert.doesNotMatch(open.match(/<button[^>]*type="submit"[^>]*>\s*코드 확인\s*<\/button>/)?.[0] ?? 'missing', /disabled|missing/)
      const over = await renderScreen(async (screen) => {
        await toCode(screen)
        screen.clock = Date.now() + 300_000
      })
      assert.match(over, /data-testid="reset-time-up"[^>]*role="status"|role="status"[^>]*data-testid="reset-time-up"/)
      assert.match(text(over), /코드 시간이 지났습니다\. 아래 "인증 코드 다시 보내기"를 눌러 주세요\./)
      const verify = over.match(/<button[^>]*type="submit"[^>]*>\s*코드 확인\s*<\/button>/)?.[0] ?? ''
      assert.match(verify, /disabled/)
    })

    it('#11 입력과 무관한 오류(발송 불가·요청 제한)에는 aria-invalid를 붙이지 않고, 입력 오류에는 붙인다', async () => {
      for (const control of ['pwreset-unavailable', 'pwreset-429']) {
        const html = await renderScreen(async (screen) => {
          server.control(control)
          screen.email = 'a@example.test'
          await screen.onRequestCode()
        })
        const input = html.match(/<input id="reset-email"[^>]*>/)?.[0] ?? ''
        assert.ok(input, control)
        assert.doesNotMatch(input, /aria-invalid/, control)
        assert.match(input, /aria-describedby="reset-error"/, '오류 문구와의 연결은 그대로')
        assert.match(html, /role="alert"/)
      }
      const invalid = await renderScreen(async (screen) => {
        screen.email = 'not-an-email'
        await screen.onRequestCode()
      })
      assert.match(invalid.match(/<input id="reset-email"[^>]*>/)?.[0] ?? '', /aria-invalid="true"/)
    })

    it('#11 코드 단계: 연결·서버 장애·만료에는 붙이지 않고, 틀린 코드에는 붙인다', async () => {
      const wrong = await renderScreen(async (screen) => {
        await toCode(screen)
        screen.code = '000000'
        await screen.onVerify()
      })
      assert.match(wrong.match(/<input id="reset-code"[^>]*>/)?.[0] ?? '', /aria-invalid="true"/)
      const expired = await renderScreen(async (screen) => {
        await toCode(screen)
        server.control('pwreset-expired')
        screen.code = MOCK_RESET_CODE
        await screen.onVerify()
      })
      assert.doesNotMatch(expired.match(/<input id="reset-code"[^>]*>/)?.[0] ?? '', /aria-invalid/)
    })

    it('#2 #11 3단계: 503은 입력 오류가 아니므로 비밀번호 칸에 aria-invalid가 없고, 안내와 "처음부터 다시 하기" 버튼이 있다', async () => {
      const html = await renderScreen(async (screen) => {
        screen.email = EMAIL_FOR_RENDER
        await screen.onRequestCode()
        screen.code = MOCK_RESET_CODE
        await screen.onVerify()
        server.control('pwreset-503-consumed')
        screen.newPassword = PW
        screen.confirmPassword = PW
        await screen.onReset()
      })
      assert.match(html, /3단계 \/ 3단계/)
      assert.match(text(html), /계속 안 되면 처음부터 다시 해 주세요/)
      assert.doesNotMatch(html.match(/<input id="reset-new-password"[^>]*>/)?.[0] ?? '', /aria-invalid/)
      assert.match(text(html), /처음부터 다시 하기/)
    })

    it('#14 3단계: 비밀번호 관리자가 계정을 알 수 있게 입력한 이메일을 autocomplete="username" 읽기 전용 칸으로 둔다', async () => {
      const html = await renderScreen(async (screen) => {
        screen.email = EMAIL_FOR_RENDER
        await screen.onRequestCode()
        screen.code = MOCK_RESET_CODE
        await screen.onVerify()
      })
      const input = html.match(/<input id="reset-account-email"[^>]*>/)?.[0] ?? ''
      assert.ok(input, '이메일 칸이 있다')
      assert.match(input, /autocomplete="username"/)
      assert.match(input, /\breadonly\b/)
      assert.match(input, /type="email"/)
      assert.match(input, new RegExp(`value="${EMAIL_FOR_RENDER}"`))
      assert.match(html, /<label for="reset-account-email">/)
      assert.equal((html.match(/autocomplete="new-password"/g) ?? []).length, 2)
      // username 칸은 새 비밀번호 칸보다 앞에 있다(관리자가 짝으로 읽는다)
      assert.ok(html.indexOf('reset-account-email"') < html.indexOf('id="reset-new-password"'))
    })

    it('1단계 429: "이미 받은 코드가 있으면 입력하기" 버튼이 보인다. 다른 오류에는 없다', async () => {
      const limited = await renderScreen(async (screen) => {
        server.control('pwreset-429')
        screen.email = 'a@example.test'
        await screen.onRequestCode()
      })
      assert.match(text(limited), /방금 코드를 보냈거나 요청이 많습니다\. 30초 뒤에 다시 보낼 수 있습니다\./)
      assert.match(limited, /data-testid="reset-use-received"/)
      assert.match(text(limited), /이미 받은 코드가 있으면 입력하기/)
      const unavailable = await renderScreen(async (screen) => {
        server.control('pwreset-unavailable')
        screen.email = 'a@example.test'
        await screen.onRequestCode()
      })
      assert.doesNotMatch(unavailable, /reset-use-received/)
    })
  })
})
