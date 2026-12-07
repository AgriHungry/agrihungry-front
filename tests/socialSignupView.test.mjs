import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { SOCIAL_MESSAGES, SOCIAL_SIGNUP_DONE_FLASH } from '../src/auth/socialSignup.js'
import { createMemoryStorage, delay } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 소셜 가입 화면(A-9·A-13·A-14)의 화면 동작. 실제 SFC의 setup을 DOM 없는 Vue 렌더러에 마운트하고,
 * 요청은 테스트 안의 가짜 BE(fetch 대역)가 받는다. '@/auth/appSession'만 대역이다. 실제 브라우저·제공자·BE 검증이 아니다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-social-signup-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { mockEnv } from '@/mocks/mockTransport.js'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
  initialize: async () => {},
  skipInitialRestore: () => {},
}
export const takeAuthFlash = () => null
// 화면이 쓰는 모듈 그래프 안에서 만들어야 ApiError 클래스가 같다
export const authClient = createHttpClient({ baseUrl: '/api/v1', env: mockEnv((...args) => globalThis.__social.fetch(...args)) })
export const checkNicknameAvailability = (nickname, signal) => authClient.get('/members/nickname-availability', { query: { nickname }, signal })
export const setAuthFlash = (message) => globalThis.__social.flashes.push(message)
`
const SIGNUP = '/src/views/auth/SocialSignupView.vue'
const CALLBACK = '/src/views/auth/OAuthCallbackView.vue'
const EMAIL = 'social-user@example.com'
const CODE = '123456'

let vite
before(async () => {
  Object.assign(process.env, { VITE_USE_MOCK: 'false' })
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-social-signup-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
})
after(async () => {
  await vite?.close()
  delete process.env.VITE_USE_MOCK
})

const problemResponse = (status, code, { headers = {}, errors } = {}) =>
  new Response(JSON.stringify({ status, code, ...(errors ? { errors } : {}) }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  })
const created = () =>
  new Response(JSON.stringify({ memberId: 7, email: EMAIL, nickname: 'n', createdAt: '2026-12-07T00:00:00Z' }), {
    status: 201,
    headers: { 'content-type': 'application/json', Location: '/api/v1/members/7' },
  })
const codeSent = (expiresIn = 300) => new Response(JSON.stringify({ expiresIn }), { status: 202, headers: { 'content-type': 'application/json' } })
const noContent = () => new Response(null, { status: 204 })
const available = () => new Response(JSON.stringify({ available: true }), { status: 200, headers: { 'content-type': 'application/json' } })

/** 가짜 BE: 경로별로 응답을 순서대로 꺼낸다. 닉네임 확인(A-2)은 기본으로 사용 가능. */
function fakeBackend(script = {}) {
  const requests = []
  const queues = Object.fromEntries(Object.entries(script).map(([k, v]) => [k, [...v]]))
  return {
    requests,
    fetch: async (url, init = {}) => {
      const { pathname } = new URL(url, 'http://localhost')
      const key = `${init.method ?? 'GET'} ${pathname.replace('/api/v1', '')}`
      const body = init.body ? JSON.parse(init.body) : null
      requests.push({ key, credentials: init.credentials, type: init.headers?.get?.('content-type') ?? null, body, url })
      const next = queues[key]?.shift()
      if (next === undefined) {
        if (key === 'GET /members/nickname-availability') return available()
        throw new Error(`unscripted request ${key}`)
      }
      if (next instanceof Error) throw next
      return typeof next === 'function' ? next(init) : next
    },
    count: (key) => requests.filter((r) => r.key === key).length,
    only: (key) => requests.filter((r) => r.key === key),
  }
}
const A9 = 'POST /auth/oauth2/signup'
const A13 = 'POST /auth/oauth2/signup-email/codes'
const A14 = 'POST /auth/oauth2/signup-email/verifications'

const apps = []
const pinias = new Map()
let backend
let storage
beforeEach(() => {
  storage = { session: createMemoryStorage(), local: createMemoryStorage() }
  const window = new EventTarget()
  window.sessionStorage = storage.session
  window.localStorage = storage.local
  globalThis.window = window
  globalThis.__social = { flashes: [], fetch: (...args) => backend.fetch(...args) }
  backend = fakeBackend()
  skewMs = 0
  Date.now = () => realNow() + skewMs
})
afterEach(async () => {
  Date.now = realNow
  for (const app of apps.splice(0)) {
    app.unmount()
    disposePinia(pinias.get(app))
  }
  delete globalThis.window
  delete globalThis.__social
  await delay(0)
})

// 화면의 흐름은 Date.now()로 시각을 잰다. 60초 간격·코드 수명을 기다리지 않도록 시계를 앞으로 돌린다.
const realNow = Date.now
let skewMs = 0
const advance = (ms) => (skewMs += ms)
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

async function mountView(path, url, { failReplace = false, guard = null } = {}) {
  const [{ createRenderer }, { createRouter, createMemoryHistory }, { default: View }] = await Promise.all([
    import('vue'),
    import('vue-router'),
    vite.ssrLoadModule(path),
  ])
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/auth/oauth/signup', name: 'social-signup', component: { render: () => null } },
      { path: '/:p(.*)*', component: { render: () => null } },
    ],
  })
  if (guard) router.beforeEach(guard)
  await router.push(url)
  if (failReplace) router.replace = async () => Promise.reject(new Error('chunk load failed'))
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
  return { screen: vm.$.setupState, router, errors, instance: vm.$, View }
}

/**
 * 템플릿을 실제로 그린다: 이미 마운트해 상태를 움직인 화면의 setup 상태에 그 화면의 SSR 렌더 함수(실제 템플릿)를 대 문자열로 만든다.
 * 단계별 v-if 분기·disabled·링크·id를 확인하는 데 쓴다. DOM·브라우저가 아니므로 포커스·스크린 리더·스타일은 확인하지 못한다.
 */
async function renderHtml({ instance, router, View }) {
  const [{ createSSRApp }, { renderToString }] = await Promise.all([import('vue'), import('vue/server-renderer')])
  const app = createSSRApp({
    ssrRender: (_ctx, push, parent) => View.ssrRender(instance.proxy, push, parent, {}, instance.props, instance.setupState, {}, instance.type),
  })
  app.use(router)
  return renderToString(app)
}
const openTag = (html, testid) => html.match(new RegExp(`<[^<>]*data-testid="${testid}"[^<>]*>`))?.[0] ?? null
const isDisabled = (tag) => /\sdisabled(=|\s|>|\/)/.test(tag)
const textOf = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ')
/** aria-describedby·aria-labelledby가 가리키는 id가 모두 그려진 문서 안에 있는지: 없는 id의 목록 */
function missingIds(html) {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))
  const refs = [...html.matchAll(/aria-(?:describedby|labelledby)="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/))
  return refs.filter((id) => !ids.has(id))
}
/** 가입 화면. start가 있으면 콜백 화면이 하던 대로 진입 표시를 먼저 남긴다. */
async function mountSignup(start) {
  const entry = await vite.ssrLoadModule('/src/auth/socialSignup.js')
  entry.setSocialSignupEntry(start ?? null)
  return mountView(SIGNUP, '/auth/oauth/signup')
}
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i += 1) await delay(5)
}
// 입력을 바꾸면 감시자(닉네임 확인 무효화)가 다음 틱에 돈다. 사용자의 입력과 제출 사이에는 항상 틱이 있다.
const fillProfile = async (screen, nickname = '농부1호') => {
  screen.form.nickname = nickname
  screen.form.terms = true
  screen.form.privacy = true
  await delay(0)
}

describe('콜백 → 소셜 가입 화면', () => {
  it('NEED_PROFILE: 콜백 화면이 주소의 status를 지우고 가입 화면으로 보내며, 가입 화면은 닉네임·약관 단계로 시작한다', async () => {
    const { screen, router, errors } = await mountView(CALLBACK, '/auth/oauth/callback?status=NEED_PROFILE&code=secret')
    await until(() => router.currentRoute.value.name === 'social-signup')
    assert.equal(router.currentRoute.value.fullPath, '/auth/oauth/signup', '주소에 status·code·단계가 없다')
    assert.equal(screen.view, 'NEED_PROFILE')
    assert.deepEqual(errors, [])
    const signup = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(signup.screen.step, 'profile')
  })

  it('NEED_EMAIL_VERIFICATION: 가입 화면은 이메일 입력 단계로 시작한다', async () => {
    const { router } = await mountView(CALLBACK, '/auth/oauth/callback?status=NEED_EMAIL_VERIFICATION')
    await until(() => router.currentRoute.value.name === 'social-signup')
    const signup = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(signup.screen.step, 'email')
    assert.equal(backend.requests.length, 0, '화면이 열리는 것만으로 요청을 보내지 않는다')
  })

  it('가입 화면을 열지 못하면(이동 실패) 실패 안내로 끝난다. 진입 표시는 남지 않는다', async () => {
    const { screen } = await mountView(CALLBACK, '/auth/oauth/callback?status=NEED_PROFILE', { failReplace: true })
    await until(() => screen.view === 'FAILED')
    assert.equal(screen.view, 'FAILED')
    const signup = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(signup.screen.step, 'profile', '실패한 이동의 진입 표시는 남지 않아 직접 접근과 같다')
  })

  it('/auth/oauth/signup은 로그인 없이(guestOnly) 열리고 로그인한 탭에는 보이지 않는다', async () => {
    const source = (await import('node:fs/promises')).readFile(new URL('../src/router/index.js', import.meta.url), 'utf8')
    assert.match(await source, /path: '\/auth\/oauth\/signup',\s*name: 'social-signup',[\s\S]*?guestOnly: true/)
  })
})

describe('닉네임·약관 → A-9 → 로그인 화면', () => {
  it('201: 로그인 화면으로 이동하고 안내를 남긴다. 자동 로그인·A-5 호출은 없고 요청은 쿠키를 포함한 JSON이다', async () => {
    backend = fakeBackend({ [A9]: [created()] })
    const { screen, router, errors } = await mountSignup('NEED_PROFILE')
    assert.equal(screen.step, 'profile')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(router.currentRoute.value.fullPath, '/login')
    assert.deepEqual(globalThis.__social.flashes, [SOCIAL_SIGNUP_DONE_FLASH])
    assert.match(SOCIAL_SIGNUP_DONE_FLASH, /가입이 끝났습니다.*다시 로그인/)
    assert.deepEqual(errors, [])
    const [a9] = backend.only(A9)
    assert.deepEqual(a9.body, { nickname: '농부1호', agreements: { terms: true, privacy: true, marketing: false } })
    assert.equal(a9.credentials, 'include')
    assert.equal(a9.type, 'application/json')
    // 닉네임 확인(A-2)은 이메일 가입과 같이 제출 전에 한다. 그 밖의 요청은 없다.
    assert.deepEqual([...new Set(backend.requests.map((r) => r.key))].sort(), [A9, 'GET /members/nickname-availability'].sort())
    assert.doesNotMatch(JSON.stringify(a9.body), /email|provider|proof|google|naver/i)
  })

  it('닉네임 형식·약관 미동의는 요청을 보내지 않고 같은 규칙의 문구를 보인다(이메일 가입과 같은 함수)', async () => {
    const { screen } = await mountSignup('NEED_PROFILE')
    screen.form.nickname = 'a'
    await delay(0)
    await screen.onSubmit()
    assert.equal(backend.requests.length, 0)
    assert.equal(screen.nicknameMessage.text, '닉네임은 한글·영문·숫자 2~12자입니다.')
    assert.equal(screen.agreementsMessage, '필수 약관에 동의해 주세요.')
  })

  it('A-2에서 사용할 수 없는 닉네임이면 A-9를 보내지 않는다', async () => {
    backend = fakeBackend({
      'GET /members/nickname-availability': [new Response(JSON.stringify({ available: false, reason: 'DUPLICATED' }), { status: 200, headers: { 'content-type': 'application/json' } })],
    })
    const { screen } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(backend.count(A9), 0)
    assert.equal(screen.nicknameMessage.text, '이미 사용 중인 닉네임입니다.')
  })

  it('NICKNAME_DUPLICATED 뒤 닉네임을 바꿔 다시 보낼 수 있다', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(409, 'NICKNAME_DUPLICATED'), created()] })
    const { screen, router } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.step, 'profile')
    assert.equal(screen.nicknameMessage.text, '이미 사용 중인 닉네임입니다.')
    screen.form.nickname = '농부2호'
    await delay(0)
    await screen.onSubmit()
    assert.equal(router.currentRoute.value.fullPath, '/login')
    assert.equal(backend.count(A9), 2)
  })

  it('TERMS_REQUIRED는 약관 항목 오류, TERMS_VERSION_MISMATCH는 새로고침 안내와 동의 초기화(이메일 가입과 같음)', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(400, 'TERMS_REQUIRED'), problemResponse(400, 'TERMS_VERSION_MISMATCH')] })
    const { screen } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.agreementsMessage, '필수 약관에 동의해 주세요.')
    await screen.onSubmit()
    assert.equal(screen.documentsOutdated, true)
    assert.deepEqual([screen.form.terms, screen.form.privacy], [false, false])
    assert.match(screen.profileFormError, /가입 문서 버전/)
    await screen.onSubmit()
    assert.equal(backend.count(A9), 2, '문서를 다시 확인하기 전에는 보내지 않는다')
  })

  it('INVALID_INPUT(닉네임)은 닉네임 필드 오류', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(400, 'INVALID_INPUT', { errors: [{ field: 'nickname', message: 'x' }] })] })
    const { screen } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.step, 'profile')
    assert.equal(screen.nicknameMessage.text, '닉네임을 확인해 주세요.')
  })

  it('SOCIAL_EMAIL_CONFLICT: 같은 이메일의 기존 계정으로 로그인하라는 안내', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(409, 'SOCIAL_EMAIL_CONFLICT')] })
    const { screen } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.step, 'conflict')
    assert.equal(screen.error.message, SOCIAL_MESSAGES.conflict)
    assert.equal(globalThis.__social.flashes.length, 0)
  })

  it('EMAIL_VERIFICATION_REQUIRED: 이메일 단계로 옮긴다', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(400, 'EMAIL_VERIFICATION_REQUIRED')] })
    const { screen } = await mountSignup() // 새로고침·직접 접근: 단계 정보 없음
    assert.equal(screen.step, 'profile', '기본은 닉네임·약관 단계')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.step, 'email')
    assert.equal(screen.notice, SOCIAL_MESSAGES.verificationRequired)
  })

  it('SIGNUP_TOKEN_INVALID: 소셜 로그인을 다시 시작하라는 안내(직접 접근에서도 같다)', async () => {
    backend = fakeBackend({ [A9]: [problemResponse(400, 'SIGNUP_TOKEN_INVALID')] })
    const { screen } = await mountSignup()
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(screen.step, 'restart')
    assert.equal(screen.error.message, '가입 시간이 지났거나 이미 처리됐습니다. 소셜 로그인을 다시 시작해 주세요.')
  })

  for (const [name, response] of [
    ['503 AUTH_STATE_UNAVAILABLE', () => problemResponse(503, 'AUTH_STATE_UNAVAILABLE')],
    ['503 OAUTH_UNAVAILABLE', () => problemResponse(503, 'OAUTH_UNAVAILABLE')],
    ['500', () => problemResponse(500, 'INTERNAL_ERROR')],
    ['네트워크 오류', () => new TypeError('Failed to fetch')],
  ]) {
    it(`${name}: 자동 재전송 없이 "계정이 만들어졌을 수 있으니 소셜 로그인을 다시 시작"을 안내한다`, async () => {
      backend = fakeBackend({ [A9]: [response(), created()] })
      const { screen, router } = await mountSignup('NEED_PROFILE')
      await fillProfile(screen)
      await screen.onSubmit()
      assert.equal(screen.step, 'uncertain')
      assert.match(screen.error.message, /계정이 만들어졌을 수 있으니 소셜 로그인을 다시 시작/)
      await delay(30)
      await screen.onSubmit() // 사용자가 다시 눌러도 이 화면에는 보내는 단추가 없고 흐름도 보내지 않는다
      assert.equal(backend.count(A9), 1)
      assert.notEqual(router.currentRoute.value.fullPath, '/login')
    })
  }

  it('중복 제출: 요청 중에 다시 눌러도 A-9는 한 번만 나간다', async () => {
    let release
    backend = fakeBackend({ [A9]: [() => new Promise((resolve) => (release = () => resolve(created())))] })
    const { screen, router } = await mountSignup('NEED_PROFILE')
    await fillProfile(screen)
    const first = screen.onSubmit()
    await until(() => backend.count(A9) === 1)
    await screen.onSubmit()
    await screen.onSubmit()
    assert.equal(backend.count(A9), 1)
    release()
    await first
    assert.equal(router.currentRoute.value.fullPath, '/login')
    assert.equal(backend.count(A9), 1)
  })
})

describe('이메일 확인 → A-13 → A-14 → A-9', () => {
  it('성공 흐름: 이메일 입력 → 코드 → 닉네임·약관 → 가입 → 로그인 화면. 요청 본문에 이메일·코드가 섞이지 않는다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(240)], [A14]: [noContent()], [A9]: [created()] })
    const { screen, router, errors } = await mountSignup('NEED_EMAIL_VERIFICATION')
    assert.equal(screen.step, 'email')
    screen.email = EMAIL
    await screen.onRequestCode()
    assert.equal(screen.step, 'code')
    assert.equal(screen.remainingSeconds > 235 && screen.remainingSeconds <= 240, true, '남은 시간은 A-13의 expiresIn')
    assert.equal(screen.resendSeconds > 55 && screen.resendSeconds <= 60, true, '재전송은 60초 뒤')
    screen.code = CODE
    await screen.onVerify()
    assert.equal(screen.step, 'profile')
    assert.equal(screen.code, '', '입력한 코드는 지운다')
    await fillProfile(screen)
    await screen.onSubmit()
    assert.equal(router.currentRoute.value.fullPath, '/login')
    assert.deepEqual(errors, [])
    assert.deepEqual(backend.only(A13)[0].body, { email: EMAIL })
    assert.deepEqual(backend.only(A14)[0].body, { code: CODE })
    assert.doesNotMatch(JSON.stringify(backend.only(A9)[0].body), new RegExp(`${EMAIL}|${CODE}`))
    for (const key of [A13, A14, A9]) {
      const [r] = backend.only(key)
      assert.equal(r.credentials, 'include', key)
      assert.equal(r.type, 'application/json', key)
      assert.doesNotMatch(r.url, new RegExp(`${EMAIL}|${CODE}|%40`), '주소에 이메일·코드 없음')
    }
    // 이메일·코드는 주소와 저장소 어디에도 없다
    assert.equal(router.currentRoute.value.fullPath.includes(EMAIL), false)
    for (const store of [storage.session, storage.local]) assert.equal(store.data.size, 0, '저장소에 아무것도 쓰지 않는다')
  })

  it('A-13 429: Retry-After 만큼 기다리라는 안내, 이메일 단계에 남고 "이미 받은 코드 입력"을 권한다', async () => {
    backend = fakeBackend({ [A13]: [problemResponse(429, 'TOO_MANY_REQUESTS', { headers: { 'retry-after': '120' } })] })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = EMAIL
    await screen.onRequestCode()
    assert.equal(screen.step, 'email')
    assert.match(screen.errorMessage, /2분 뒤에 다시 보낼 수 있습니다/)
    assert.equal(screen.state.canEnterReceivedCode, false, '코드를 보낸 적 없는 이메일이라 "이미 받은 코드 입력"은 없다')
    await screen.onRequestCode()
    assert.equal(backend.count(A13), 1, '잠긴 동안 같은 이메일로 다시 요청하지 않는다')
    screen.onUseReceivedCode()
    assert.equal(screen.step, 'email')
  })

  it('A-13 후 60초 안의 다시 보내기는 나가지 않는다', async () => {
    backend = fakeBackend({ [A13]: [codeSent()] })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = EMAIL
    await screen.onRequestCode()
    assert.equal(screen.canResend, false)
    await screen.onResend()
    assert.equal(backend.count(A13), 1)
  })

  it('A-13 INVALID_INPUT은 이메일 칸 오류, SIGNUP_TOKEN_INVALID는 재시작, 503 OAUTH_UNAVAILABLE은 "지금은 이메일 확인을 할 수 없습니다"', async () => {
    backend = fakeBackend({
      [A13]: [problemResponse(400, 'INVALID_INPUT'), problemResponse(503, 'OAUTH_UNAVAILABLE'), problemResponse(400, 'SIGNUP_TOKEN_INVALID')],
    })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = EMAIL
    await screen.onRequestCode()
    assert.equal(screen.errorMessage, SOCIAL_MESSAGES.invalidEmail)
    assert.equal(screen.inputInvalid, true)
    await screen.onRequestCode()
    assert.match(screen.errorMessage, /지금은 이메일 확인을 할 수 없습니다/)
    assert.equal(screen.inputInvalid, false, '장애는 입력 오류가 아니다')
    await screen.onRequestCode()
    assert.equal(screen.step, 'restart')
  })

  it('A-14: 형식이 틀리면 요청하지 않고, INVALID는 다시 입력, EXPIRED·429는 새 코드를 받게 한다', async () => {
    backend = fakeBackend({
      [A13]: [codeSent(), codeSent()],
      [A14]: [problemResponse(400, 'EMAIL_CODE_INVALID'), problemResponse(400, 'EMAIL_CODE_EXPIRED'), problemResponse(429, 'TOO_MANY_REQUESTS', { headers: { 'retry-after': '45' } })],
    })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = EMAIL
    await screen.onRequestCode()
    screen.code = '12ab'
    await screen.onVerify()
    assert.equal(backend.count(A14), 0)
    assert.equal(screen.errorMessage, '인증 코드는 숫자 6자리입니다.')

    screen.code = '111111'
    await screen.onVerify()
    assert.equal(screen.errorMessage, SOCIAL_MESSAGES.codeInvalid)
    assert.doesNotMatch(screen.errorMessage, /남은|\d+번/, '남은 횟수를 지어내지 않는다')
    assert.equal(screen.state.codeUsable, true)
    assert.equal(screen.inputInvalid, true)

    await screen.onVerify()
    assert.equal(screen.errorMessage, SOCIAL_MESSAGES.codeExpired)
    assert.equal(screen.state.codeUsable, false)
    assert.equal(screen.step, 'code')
  })

  it('A-14 429: 이 코드는 잠기고 Retry-After 뒤에 새 코드를 받을 수 있다는 안내', async () => {
    backend = fakeBackend({ [A13]: [codeSent()], [A14]: [problemResponse(429, 'TOO_MANY_REQUESTS', { headers: { 'retry-after': '90' } })] })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = EMAIL
    await screen.onRequestCode()
    screen.code = CODE
    await screen.onVerify()
    assert.equal(screen.state.codeUsable, false)
    assert.match(screen.errorMessage, /2분 뒤에 새 인증 코드를 받을 수 있습니다/)
    assert.equal(screen.resendSeconds > 85, true)
  })
})

describe('화면을 떠날 때와 접근', () => {
  it('입력 중인 동안은 첫 로딩 복원이 이 화면에서 옮기지 못하도록 표시한다. 떠나면 풀린다', async () => {
    const guard = await vite.ssrLoadModule('/src/router/unsavedInput.js')
    const { screen, router } = await mountSignup('NEED_PROFILE')
    assert.equal(guard.hasUnsavedInput(), false)
    screen.form.nickname = '농부1호'
    assert.equal(guard.hasUnsavedInput(), true)
    assert.ok(router)
    apps.splice(0).forEach((app) => app.unmount())
    assert.equal(guard.hasUnsavedInput(), false)
  })

  it('진입 표시는 한 번만 쓰인다: 같은 탭에서 다시 열면(새로고침과 같음) 닉네임·약관 단계로 시작한다', async () => {
    const first = await mountSignup('NEED_EMAIL_VERIFICATION')
    assert.equal(first.screen.step, 'email')
    const second = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(second.screen.step, 'profile')
  })
})

const tooMany = (seconds) => problemResponse(429, 'TOO_MANY_REQUESTS', { headers: { 'retry-after': String(seconds) } })
const lifetimeOf = (html) => textOf(html.match(/<p[^>]*data-testid="social-lifetime"[\s\S]*?<\/p>/)?.[0] ?? '')

describe('템플릿을 그려 확인: 단계별 분기·disabled·링크·aria id (재검토 지적 9)', () => {
  it('이메일 단계: 이메일 폼만 보이고 제출은 열려 있으며 "이미 받은 코드" 단추·코드 입력은 없다', async () => {
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    const html = await renderHtml(view)
    assert.ok(html.includes('id="social-email"'))
    assert.ok(!html.includes('id="social-code"') && !html.includes('id="social-nickname"') && !openTag(html, 'social-end'))
    assert.match(textOf(html), /이메일 확인 · 이메일 입력/)
    assert.equal(isDisabled(html.match(/<button[^>]*type="submit"[^>]*>/)[0]), false)
    assert.equal(openTag(html, 'social-use-received'), null)
    assert.deepEqual(missingIds(html), [])
  })

  it('요청 중에는 제출 단추가 잠기고 "보내는 중…"이 보인다', async () => {
    let release
    backend = fakeBackend({ [A13]: [() => new Promise((resolve) => (release = () => resolve(codeSent())))] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    const pending = view.screen.onRequestCode()
    await until(() => backend.count(A13) === 1)
    const html = await renderHtml(view)
    const button = html.match(/<button[^>]*type="submit"[^>]*>[^<]*<\/button>/)[0]
    assert.equal(isDisabled(button), true)
    assert.match(button, /보내는 중/)
    release()
    await pending
  })

  it('코드 단계: 입력한 이메일·남은 시간·재전송(60초 안은 잠김)·코드 확인 단추. 남은 시간을 알면 "5분"이라 말하지 않는다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(90)] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    const html = await renderHtml(view)
    assert.match(textOf(html), /입력한 이메일: social-user@example\.com/)
    assert.match(lifetimeOf(html), /코드 남은 시간 1분 (2\d|30)초/)
    assert.doesNotMatch(lifetimeOf(html), /5분|최대/, '남은 시간을 아는 코드는 그 값만 보인다')
    assert.equal(isDisabled(openTag(html, 'social-resend-button')), true, '60초 안의 재전송')
    assert.equal(isDisabled(openTag(html, 'social-verify')), false)
    assert.ok(!html.includes('id="social-email"'), '이메일 폼은 이 단계에 없다')
    assert.equal(openTag(html, 'social-continue'), null)
    assert.deepEqual(missingIds(html), [], '재전송 단추의 aria-describedby 대상이 그려져 있다')
    advance(61_000)
    view.screen.clock = Date.now() // 시계가 한 번 돈 것과 같다
    assert.equal(isDisabled(openTag(await renderHtml(view), 'social-resend-button')), false, '60초가 지나면 열린다')
  })

  it('expiresIn이 없어 남은 시간을 모르는 코드는 "최대 5분"과 "알 수 없습니다"만 말한다', async () => {
    backend = fakeBackend({ [A13]: [new Response('{}', { status: 202, headers: { 'content-type': 'application/json' } })] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    const text = lifetimeOf(await renderHtml(view))
    assert.match(text, /최대 5분/)
    assert.match(text, /알 수 없습니다/)
    assert.doesNotMatch(text, /받은 지 5분|5분 안/)
  })

  it('닉네임·약관 단계: 폼과 가입 단추. 오류가 나면 그 id가 그려지고 aria 참조가 모두 이어진다', async () => {
    const view = await mountSignup('NEED_PROFILE')
    let html = await renderHtml(view)
    assert.ok(html.includes('id="social-nickname"') && html.includes('서비스 이용약관 (필수)'))
    assert.ok(!html.includes('id="social-email"') && !html.includes('id="social-code"'))
    assert.equal(isDisabled(html.match(/<button[^>]*type="submit"[^>]*>/)[0]), false)
    assert.deepEqual(missingIds(html), [])
    view.screen.form.nickname = '농부1호'
    await delay(0)
    await view.screen.onSubmit() // 약관 미동의
    html = await renderHtml(view)
    assert.ok(html.includes('id="social-agreements-msg"'), '약관 오류 문구의 id')
    assert.match(html, /aria-describedby="social-agreements-msg"/)
    assert.deepEqual(missingIds(html), [])
  })

  it('"이미 받은 코드" 단추: 코드를 보낸 이메일에서만 보이고, 보낸 적 없는 이메일에서는 보이지 않는다', async () => {
    // 보낸 적 없는 이메일(429): 없다
    backend = fakeBackend({ [A13]: [tooMany(300)] })
    const first = await mountSignup('NEED_EMAIL_VERIFICATION')
    first.screen.email = 'never-sent@example.com'
    await first.screen.onRequestCode()
    let html = await renderHtml(first)
    assert.match(textOf(html), /5분 뒤에 다시 보낼 수 있습니다/)
    assert.equal(openTag(html, 'social-use-received'), null)

    // 보낸 이메일: 60초 간격 안에서 다시 요청하면 보인다. 다른 이메일을 쓰면 보이지 않는다
    backend = fakeBackend({ [A13]: [codeSent(300)] })
    const second = await mountSignup('NEED_EMAIL_VERIFICATION')
    second.screen.email = EMAIL
    await second.screen.onRequestCode()
    second.screen.onChangeEmail()
    second.screen.email = EMAIL
    await second.screen.onRequestCode()
    html = await renderHtml(second)
    assert.equal(backend.count(A13), 1, '간격 안이라 요청은 나가지 않았다')
    const tag = openTag(html, 'social-use-received')
    assert.ok(tag && !isDisabled(tag))
    second.screen.email = 'someone-else@example.com'
    await second.screen.onRequestCode()
    assert.equal(openTag(await renderHtml(second), 'social-use-received'), null)
  })
})

describe('A-13: 429 대기는 이메일에 묶인다 (재검토 지적 1)', () => {
  it('주소 A가 1시간 한도에 걸려도 주소 B의 요청은 실제로 나간다', async () => {
    backend = fakeBackend({ [A13]: [tooMany(3600), codeSent(240)] })
    const { screen } = await mountSignup('NEED_EMAIL_VERIFICATION')
    screen.email = 'a@example.com'
    await screen.onRequestCode()
    assert.match(screen.errorMessage, /1시간 뒤/)
    await screen.onRequestCode()
    assert.equal(backend.count(A13), 1, '같은 주소는 요청 없이 기다린다')
    screen.email = 'b@example.com'
    await screen.onRequestCode()
    assert.deepEqual(backend.only(A13).map((r) => r.body.email), ['a@example.com', 'b@example.com'])
    assert.equal(screen.step, 'code')
    assert.equal(screen.state.email, 'b@example.com')
  })
})

describe('A-14 결과 불명 (재검토 지적 2)', () => {
  const toCodeStep = async (script) => {
    backend = fakeBackend({ [A13]: [codeSent()], ...script })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    view.screen.code = CODE
    return view
  }

  it('연결 실패 뒤: 안내와 "넘어가기" 단추가 보이고, 넘어가 가입하면 A-9가 성공한다. 같은 코드의 다시 확인도 남는다', async () => {
    const view = await toCodeStep({ [A14]: [new TypeError('Failed to fetch')], [A9]: [created()] })
    await view.screen.onVerify()
    let html = await renderHtml(view)
    assert.match(textOf(html), /확인 결과를 받지 못했습니다/)
    assert.equal(isDisabled(openTag(html, 'social-continue')), false)
    assert.equal(isDisabled(openTag(html, 'social-verify')), false, '같은 코드로 다시 확인할 수 있다')
    assert.equal(backend.count(A14), 1, '자동으로 다시 보내지 않는다')
    assert.equal(view.screen.step, 'code', '자동으로 넘기지 않는다')
    assert.equal(view.screen.code, CODE, '입력한 코드는 그대로다')
    assert.deepEqual(missingIds(html), [])

    view.screen.onContinue()
    assert.equal(view.screen.step, 'profile')
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.router.currentRoute.value.fullPath, '/login')
    assert.equal(backend.count(A9), 1)
    assert.equal(backend.count(A14), 1)
  })

  it('15초 초과(시간 제한)와 5xx도 같다. 같은 코드로 다시 확인하면 그 결과를 따른다', async () => {
    const view = await toCodeStep({ [A14]: [problemResponse(500, 'INTERNAL_ERROR'), noContent()] })
    await view.screen.onVerify()
    assert.ok(openTag(await renderHtml(view), 'social-continue'))
    await view.screen.onVerify()
    assert.equal(view.screen.step, 'profile')
    assert.equal(openTag(await renderHtml(view), 'social-continue'), null)
  })

  it('넘어간 뒤 A-9가 EMAIL_VERIFICATION_REQUIRED이면 이메일 단계로 돌아온다', async () => {
    const view = await toCodeStep({ [A14]: [new TypeError('Failed to fetch')], [A9]: [problemResponse(400, 'EMAIL_VERIFICATION_REQUIRED')] })
    await view.screen.onVerify()
    view.screen.onContinue()
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.screen.step, 'email')
    assert.equal(view.screen.notice, SOCIAL_MESSAGES.verificationRequired)
  })

  it('EMAIL_CODE_INVALID 같은 분명한 실패에는 "넘어가기"가 없다', async () => {
    const view = await toCodeStep({ [A14]: [problemResponse(400, 'EMAIL_CODE_INVALID')] })
    await view.screen.onVerify()
    assert.equal(openTag(await renderHtml(view), 'social-continue'), null)
  })
})

describe('A-13 다시 보내기 결과 불명 (재검토 지적 3)', () => {
  it('이전 발급의 남은 시간으로 잠그지 않는다: "알 수 없음"으로 바뀌고 입력·확인이 열려 있다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(100), new TypeError('Failed to fetch')], [A14]: [noContent()] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    advance(61_000)
    view.screen.clock = Date.now() // 화면의 1초 시계가 한 번 돈 것과 같다
    await view.screen.onResend()
    assert.equal(backend.count(A13), 2)
    let html = await renderHtml(view)
    assert.match(lifetimeOf(html), /알 수 없습니다/)
    assert.doesNotMatch(lifetimeOf(html), /남은 시간 \d/)
    assert.match(textOf(html), /새 코드가 이미 보내졌을 수 있습니다/)
    assert.ok(!/id="social-code"[^>]*\sdisabled/.test(html), '코드 입력칸이 열려 있다')
    assert.equal(isDisabled(openTag(html, 'social-verify')), false)
    advance(400_000) // 이전 발급의 수명(100초)은 한참 지났다
    view.screen.code = CODE
    await view.screen.onVerify()
    assert.equal(backend.count(A14), 1, '요청 없이 만료로 막지 않고 서버에 묻는다')
    assert.equal(view.screen.step, 'profile')
  })
})

describe('"입력한 이메일" 표시 (재검토 지적 4)', () => {
  it('받은 코드를 입력하러 가면 표시는 코드가 실제로 간 이메일이다(입력한 대소문자가 아니라)', async () => {
    backend = fakeBackend({ [A13]: [codeSent(300)] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = 'Farmer@Example.com'
    await view.screen.onRequestCode()
    view.screen.onChangeEmail()
    view.screen.email = 'farmer@example.com'
    await view.screen.onRequestCode() // 간격 안: 요청 없이 막힌다
    view.screen.onUseReceivedCode()
    const html = await renderHtml(view)
    assert.equal(view.screen.step, 'code')
    assert.match(textOf(html), /입력한 이메일: Farmer@Example\.com/)
    assert.equal(backend.count(A13), 1)
  })

  it('보낸 적 없는 이메일로는 단추도 없고 호출해도 단계가 바뀌지 않는다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(300)] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    view.screen.onChangeEmail()
    view.screen.email = 'other@example.com'
    await view.screen.onRequestCode()
    view.screen.onUseReceivedCode()
    assert.equal(view.screen.step, 'email')
    assert.equal(openTag(await renderHtml(view), 'social-use-received'), null)
  })
})

describe('끝 단계: SIGNUP_EMAIL_UNAVAILABLE (재검토 지적 7)', () => {
  const expectEnd = async (view) => {
    const html = await renderHtml(view)
    assert.match(openTag(html, 'social-end'), /data-social-end="unavailable"/)
    assert.match(textOf(html), /지금은 이 소셜 계정으로 가입할 수 없습니다\. 이메일로 회원가입하거나 나중에 다시 시도해 주세요/)
    assert.match(openTag(html, 'social-end-signup'), /href="\/signup"/)
    assert.match(openTag(html, 'social-end-login'), /href="\/login"/)
    assert.ok(html.includes('id="social-error"') && /role="alert"/.test(html))
    assert.ok(!html.includes('id="social-email"') && !html.includes('인증 코드 보내기'), '다시 누르게 하는 단추가 없다')
    assert.deepEqual(missingIds(html), [])
  }

  it('A-13의 503 SIGNUP_EMAIL_UNAVAILABLE: 끝 단계와 이메일 회원가입·로그인 링크', async () => {
    backend = fakeBackend({ [A13]: [problemResponse(503, 'SIGNUP_EMAIL_UNAVAILABLE')] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    assert.equal(view.screen.step, 'unavailable')
    await expectEnd(view)
  })

  it('A-14의 같은 코드도 같은 끝 단계', async () => {
    backend = fakeBackend({ [A13]: [codeSent()], [A14]: [problemResponse(503, 'SIGNUP_EMAIL_UNAVAILABLE')] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    view.screen.code = CODE
    await view.screen.onVerify()
    await expectEnd(view)
  })

  it('OAUTH_UNAVAILABLE·AUTH_STATE_UNAVAILABLE(A-13)는 끝 단계가 아니라 잠시 뒤 다시 시도 안내', async () => {
    backend = fakeBackend({ [A13]: [problemResponse(503, 'OAUTH_UNAVAILABLE'), problemResponse(503, 'AUTH_STATE_UNAVAILABLE')] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    for (let i = 0; i < 2; i += 1) {
      await view.screen.onRequestCode()
      assert.equal(view.screen.step, 'email')
      assert.match(textOf(await renderHtml(view)), /잠시 뒤 다시 시도해 주세요/)
    }
  })

  it('다른 끝 단계(충돌·재시작·불명·실패)는 각자의 문구와 링크', async () => {
    const cases = [
      ['SOCIAL_EMAIL_CONFLICT', 409, 'conflict', /이메일로 로그인/],
      ['SIGNUP_TOKEN_INVALID', 400, 'restart', /소셜 로그인 다시 시작/],
      ['INTERNAL_ERROR', 500, 'uncertain', /소셜 로그인 다시 시작/],
      ['AUTH_FORBIDDEN', 403, 'failed', /소셜 로그인 다시 시작/],
    ]
    for (const [code, status, step, link] of cases) {
      backend = fakeBackend({ [A9]: [problemResponse(status, code)] })
      const view = await mountSignup('NEED_PROFILE')
      await fillProfile(view.screen)
      await view.screen.onSubmit()
      const html = await renderHtml(view)
      assert.match(openTag(html, 'social-end'), new RegExp(`data-social-end="${step}"`), code)
      assert.match(textOf(html), link, code)
      assert.equal(openTag(html, 'social-end-signup'), null, '이메일 회원가입 링크는 SIGNUP_EMAIL_UNAVAILABLE에만')
      assert.match(html, /href="\/login"/)
      assert.deepEqual(missingIds(html), [])
    }
  })
})

describe('done 단계 (재검토 지적 8)', () => {
  it('A-9 성공 뒤 이동은 replace다(뒤로 가기가 소비된 증명의 빈 가입 폼으로 돌아오지 않는다)', async () => {
    backend = fakeBackend({ [A9]: [created()] })
    const view = await mountSignup('NEED_PROFILE')
    let pushed = 0
    const replaced = []
    const { push, replace } = view.router
    view.router.push = (...args) => (pushed += 1, push(...args))
    view.router.replace = (...args) => (replaced.push(args[0]), replace(...args))
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(pushed, 0)
    assert.deepEqual(replaced, ['/login'])
    assert.equal(view.router.currentRoute.value.fullPath, '/login')
  })

  it('로그인 화면으로 옮기지 못해도 빈 화면이 아니라 완료 안내와 로그인 링크가 보인다', async () => {
    backend = fakeBackend({ [A9]: [created()] })
    const view = await mountView(SIGNUP, '/auth/oauth/signup', { failReplace: true })
    // 콜백이 남긴 표시 없이 직접 열린 화면: 닉네임·약관 단계
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.screen.step, 'done')
    assert.deepEqual(view.errors, [], '이동 실패가 처리되지 않은 오류로 번지지 않는다')
    const html = await renderHtml(view)
    assert.ok(openTag(html, 'social-done'))
    assert.match(textOf(html), /가입이 끝났습니다\. 가입에 쓴 소셜 로그인으로 다시 로그인해 주세요/)
    assert.match(openTag(html, 'social-done-login'), /href="\/login"/)
    assert.ok(!html.includes('id="social-nickname"'), '입력 폼으로 돌아가지 않는다')
    assert.deepEqual(missingIds(html), [])
    assert.equal(backend.count(A9), 1)
  })

  it('새로고침·탭 닫기(SCRUM-105): 입력 중에는 막고, 가입에 성공한 뒤에는 화면에 남아도 막지 않는다', async () => {
    const unloadAsks = () => {
      const event = new Event('beforeunload', { cancelable: true })
      globalThis.window.dispatchEvent(event)
      return event.defaultPrevented
    }
    backend = fakeBackend({ [A9]: [created()] })
    const view = await mountView(SIGNUP, '/auth/oauth/signup', { failReplace: true })
    assert.equal(unloadAsks(), false)
    await fillProfile(view.screen)
    assert.equal(unloadAsks(), true)
    await view.screen.onSubmit()
    assert.equal(view.screen.step, 'done')
    assert.equal(unloadAsks(), false)
  })
})

describe('콜백이 남긴 진입 표시 정리 (재검토 지적 6)', () => {
  const loggedInGuard = (to) => (to.name === 'social-signup' ? '/' : true)

  it('로그인한 탭이라 가드가 가입 화면을 열지 않으면 표시를 지운다(나중에 직접 연 가입 화면이 이메일 단계로 시작하지 않는다)', async () => {
    const { router } = await mountView(CALLBACK, '/auth/oauth/callback?status=NEED_EMAIL_VERIFICATION', { guard: loggedInGuard })
    await until(() => router.currentRoute.value.path === '/')
    await delay(10)
    assert.equal(router.currentRoute.value.name, undefined)
    const later = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(later.screen.step, 'profile', '표시가 남아 있었다면 email이다')
  })

  it('가입 화면에 닿았으면 그 화면이 읽는다: 지우지 않는다', async () => {
    const { router } = await mountView(CALLBACK, '/auth/oauth/callback?status=NEED_EMAIL_VERIFICATION')
    await until(() => router.currentRoute.value.name === 'social-signup')
    await delay(10)
    const signup = await mountView(SIGNUP, '/auth/oauth/signup')
    assert.equal(signup.screen.step, 'email')
  })
})

describe('2차 재검토: 결과 불명 뒤 넘어가기·발송 이메일 표시·수명 문구·받은 코드 단추 (렌더)', () => {
  const resendAfterInterval = async (view) => {
    advance(61_000)
    view.screen.clock = Date.now()
    await view.screen.onResend()
  }
  const toUnsure = async (script) => {
    backend = fakeBackend({ [A13]: [codeSent()], [A14]: [new TypeError('Failed to fetch')], ...script })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    view.screen.code = CODE
    await view.screen.onVerify()
    return view
  }

  it('A-14 결과 불명 → 같은 코드 재확인이 EMAIL_CODE_INVALID → 넘어가기 단추와 그 뜻의 문구가 보이고 → A-9 성공', async () => {
    const view = await toUnsure({ [A14]: [new TypeError('Failed to fetch'), problemResponse(400, 'EMAIL_CODE_INVALID')], [A9]: [created()] })
    await view.screen.onVerify()
    const html = await renderHtml(view)
    assert.equal(isDisabled(openTag(html, 'social-continue')), false)
    assert.match(textOf(html), /이메일 확인이 이미 끝났을 수 있습니다/)
    view.screen.onContinue()
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.router.currentRoute.value.fullPath, '/login')
    assert.equal(backend.count(A9), 1)
  })

  it('→ 재전송 A-13이 SIGNUP_TOKEN_INVALID: 끝 단계가 아니라 넘어가기가 보이고 A-9가 성공한다', async () => {
    const view = await toUnsure({ [A13]: [codeSent(), problemResponse(400, 'SIGNUP_TOKEN_INVALID')], [A9]: [created()] })
    await resendAfterInterval(view)
    assert.equal(view.screen.step, 'code')
    assert.ok(openTag(await renderHtml(view), 'social-continue'))
    view.screen.onContinue()
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.router.currentRoute.value.fullPath, '/login')
  })

  it('→ 재전송 A-13이 SIGNUP_TOKEN_INVALID → 넘어가 A-9도 SIGNUP_TOKEN_INVALID면 restart', async () => {
    const view = await toUnsure({ [A13]: [codeSent(), problemResponse(400, 'SIGNUP_TOKEN_INVALID')], [A9]: [problemResponse(400, 'SIGNUP_TOKEN_INVALID')] })
    await resendAfterInterval(view)
    view.screen.onContinue()
    await fillProfile(view.screen)
    await view.screen.onSubmit()
    assert.equal(view.screen.step, 'restart')
  })

  it('→ 이메일 다시 입력: 이메일 단계에도 넘어가기 단추가 남아 있고 누르면 닉네임·약관 단계', async () => {
    const view = await toUnsure({})
    view.screen.onChangeEmail()
    const html = await renderHtml(view)
    assert.ok(html.includes('id="social-email"'))
    assert.equal(isDisabled(openTag(html, 'social-continue')), false)
    view.screen.onContinue()
    assert.equal(view.screen.step, 'profile')
  })

  it('→ 재전송 A-13이 202면 넘어가기가 사라진다', async () => {
    const view = await toUnsure({ [A13]: [codeSent(), codeSent()] })
    assert.ok(openTag(await renderHtml(view), 'social-continue'))
    await resendAfterInterval(view)
    assert.equal(backend.count(A13), 2)
    assert.equal(openTag(await renderHtml(view), 'social-continue'), null)
  })

  it('요청 중에는 넘어가기 단추가 있으되 잠긴다', async () => {
    let release
    const view = await toUnsure({ [A13]: [codeSent(), () => new Promise((resolve) => (release = () => resolve(codeSent())))] })
    advance(61_000)
    view.screen.clock = Date.now()
    const pending = view.screen.onResend()
    await until(() => backend.count(A13) === 2)
    assert.equal(isDisabled(openTag(await renderHtml(view), 'social-continue')), true)
    release()
    await pending
  })

  it('결과 불명 이력이 없을 때의 A-13 SIGNUP_TOKEN_INVALID(재전송)는 끝 단계(restart)', async () => {
    backend = fakeBackend({ [A13]: [codeSent(), problemResponse(400, 'SIGNUP_TOKEN_INVALID')] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    await resendAfterInterval(view)
    assert.equal(view.screen.step, 'restart')
  })

  it('A 성공 뒤 B 연결 실패: 화면이 B를 "입력한 이메일"로 단정하지 않고, A로 받은 코드 입력 단추가 A를 밝힌다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(), new TypeError('Failed to fetch')], [A14]: [noContent()] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = 'a@example.com'
    await view.screen.onRequestCode()
    view.screen.onChangeEmail()
    advance(61_000)
    view.screen.email = 'b@example.com'
    await view.screen.onRequestCode()
    let html = await renderHtml(view)
    const button = html.match(/<button[^>]*data-testid="social-use-received"[^>]*>[\s\S]*?<\/button>/)?.[0]
    assert.ok(button && !isDisabled(openTag(html, 'social-use-received')))
    assert.match(textOf(button), /a@example\.com/)
    assert.doesNotMatch(textOf(button), /b@example\.com/)
    // 입력칸을 다른 이메일로 바꿔도 단추는 A의 코드 입력으로 간다
    view.screen.email = 'zzz@example.com'
    view.screen.onUseReceivedCode()
    assert.equal(view.screen.step, 'code')
    html = await renderHtml(view)
    const text = textOf(html)
    assert.doesNotMatch(text, /입력한 이메일/)
    assert.match(text, /발송이 확인된 이메일: a@example\.com/)
    assert.match(text, /보냈을 수 있는 이메일\(발송 결과를 확인하지 못함\): b@example\.com/)
    assert.doesNotMatch(text, /zzz@example\.com/)
    view.screen.code = CODE
    await view.screen.onVerify()
    assert.equal(view.screen.step, 'profile')
  })

  it('"이미 받은 코드" 단추 뒤 입력칸을 바꿔 눌러도 반응 없이 끝나지 않고 단추가 밝힌 이메일의 코드 입력으로 간다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(300)] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = 'Farmer@Example.com'
    await view.screen.onRequestCode()
    view.screen.onChangeEmail()
    view.screen.email = 'farmer@example.com'
    await view.screen.onRequestCode() // 간격 안: 요청 없이 막히고 단추가 뜬다
    assert.match(textOf(await renderHtml(view)), /Farmer@Example\.com\(으\)로 받은 코드가 있으면 입력하기/)
    view.screen.email = 'other@example.com'
    view.screen.onUseReceivedCode()
    assert.equal(view.screen.step, 'code')
    assert.match(textOf(await renderHtml(view)), /입력한 이메일: Farmer@Example\.com/)
    assert.equal(backend.count(A13), 1)
  })

  it('수명: 남은 시간을 알아도 초 단위는 aria-hidden이고, 시간 제한이 있다는 정적 문장은 aria-hidden 밖에서 읽힌다', async () => {
    backend = fakeBackend({ [A13]: [codeSent(90)] })
    const view = await mountSignup('NEED_EMAIL_VERIFICATION')
    view.screen.email = EMAIL
    await view.screen.onRequestCode()
    const p = (await renderHtml(view)).match(/<p[^>]*data-testid="social-lifetime"[\s\S]*?<\/p>/)[0]
    const hidden = p.match(/<strong[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/strong>/)?.[0]
    assert.ok(hidden && /코드 남은 시간 \d+분/.test(textOf(hidden)))
    const readable = textOf(p.replace(hidden, ''))
    assert.match(readable, /코드에는 사용 시간 제한이 있습니다/)
    assert.doesNotMatch(readable, /\d+\s*초|\d+분/, '읽히는 부분에는 초·분 단위가 없다')
  })
})
