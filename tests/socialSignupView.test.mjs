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
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
  initialize: async () => {},
  skipInitialRestore: () => {},
}
export const takeAuthFlash = () => null
// 화면이 쓰는 모듈 그래프 안에서 만들어야 ApiError 클래스가 같다
export const authClient = createHttpClient({ baseUrl: '/api/v1', fetch: (...args) => globalThis.__social.fetch(...args) })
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
})
afterEach(async () => {
  for (const app of apps.splice(0)) {
    app.unmount()
    disposePinia(pinias.get(app))
  }
  delete globalThis.window
  delete globalThis.__social
  await delay(0)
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

async function mountView(path, url, { failReplace = false } = {}) {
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
  return { screen: vm.$.setupState, router, errors }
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
    assert.equal(screen.state.canEnterReceivedCode, true)
    await screen.onRequestCode()
    assert.equal(backend.count(A13), 1, '잠긴 동안 다시 요청하지 않는다')
    screen.onUseReceivedCode()
    assert.equal(screen.step, 'code')
    assert.equal(screen.codeKnown, false, '남은 시간을 지어내지 않는다')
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

  it('A-13 INVALID_INPUT은 이메일 칸 오류, SIGNUP_TOKEN_INVALID는 재시작, 503은 "지금은 이메일 확인을 할 수 없습니다"', async () => {
    backend = fakeBackend({
      [A13]: [problemResponse(400, 'INVALID_INPUT'), problemResponse(503, 'SIGNUP_EMAIL_UNAVAILABLE'), problemResponse(400, 'SIGNUP_TOKEN_INVALID')],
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
