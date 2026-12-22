import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-101: 인증 화면(시안 v2 A1~A5)의 위 줄, "← 뒤로" 목적지, 비밀번호 글자 보기, 이탈 확인.
 * 실제 SFC를 DOM 없는 렌더러에 그린다(boardMobile.test.mjs와 같은 방식). 서버 응답은 합성이다.
 * 폭에 따른 보임·숨김은 CSS 원문으로 확인하고, 실제 위치·고정은 브라우저로 따로 확인한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const mobileRules = () => read('src/styles/base.css').match(/@media \(max-width: 767px\) \{[\s\S]*?\n\}/g).join('\n')

const STUB = '\0test-auth-screen-session'
const stubSource = `
import { createHttpClient } from '@/api/httpClient'
import { mockEnv } from '@/mocks/mockTransport.js'
export const authSession = { getState: () => ({ status: 'anonymous', busy: null, notice: null }), subscribe: () => () => {} }
export const takeAuthFlash = () => null
export const setAuthFlash = () => {}
export const authClient = createHttpClient({ baseUrl: '/api/v1', env: mockEnv((...args) => globalThis.__auth.fetch(...args)) })
export const checkEmailAvailability = async () => ({ available: true })
export const checkNicknameAvailability = async () => ({ available: true })
export const signup = async (payload) => globalThis.__auth.signups.push(payload)
`

/* ---- 기록용 DOM ---- */
const matches = (node, selector) => {
  const [, tag, name, attr, value] = selector.match(/^([a-z0-9]*)(?:\.([\w-]+))?(?:\[([\w-]+)="([^"]*)"\])?$/)
  if (tag && node.tag !== tag) return false
  if (name && !String(node.props.class ?? '').split(' ').includes(name)) return false
  return !attr || String(node.props[attr]) === value
}
const findAll = (node, check) => [...(check(node) ? [node] : []), ...node.children.flatMap((child) => findAll(child, check))]
const squash = (node) => {
  const text = (n) => (n.tag === '#comment' ? '' : n.text + n.children.map(text).join(''))
  return text(node).replace(/\s+/g, ' ').trim()
}
function element(tag) {
  const node = {
    __v_skip: true,
    tag,
    props: {},
    children: [],
    parent: null,
    text: '',
    open: false,
    value: '',
    get isConnected() {
      let at = node
      while (at.parent) at = at.parent
      return at.tag === 'root'
    },
    addEventListener() {},
    removeEventListener() {},
    focus: () => (globalThis.document.activeElement = node),
    showModal: () => (node.open = true),
    close: () => (node.open = false),
    getRootNode: () => globalThis.document,
    querySelectorAll: (selector) => node.children.flatMap((child) => findAll(child, (n) => matches(n, selector))),
    querySelector: (selector) => node.querySelectorAll(selector)[0] ?? null,
  }
  return node
}
const detach = (child) => {
  const siblings = child.parent?.children
  if (siblings) siblings.splice(siblings.indexOf(child), 1)
  child.parent = null
}
const nodeOps = {
  createElement: element,
  createText: (text) => ({ ...element('#text'), text }),
  createComment: () => element('#comment'),
  insert(child, parent, anchor = null) {
    detach(child)
    child.parent = parent
    const at = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(at === -1 ? parent.children.length : at, 0, child)
  },
  remove: detach,
  patchProp: (el, key, _prev, next) => (el.props[key] = next),
  setText: (node, text) => (node.text = text),
  setElementText(el, text) {
    el.children = []
    el.text = text
  },
  parentNode: (node) => node.parent,
  nextSibling: (node) => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
}

let vite
let Vue
let components
let cleanup = []

async function clientComponent(rel) {
  const [{ compile }, { parse }, { default: Component }] = await Promise.all([
    import('@vue/compiler-dom'),
    import('@vue/compiler-sfc'),
    vite.ssrLoadModule(`/${rel}`),
  ])
  const { code } = compile(parse(read(rel)).descriptor.template.content, { mode: 'function', hoistStatic: false })
  const compiled = new Function('Vue', code)(Vue)
  const render = (ctx, cache) => {
    const lookup = (key) =>
      key.startsWith('$') ? ctx : key in ctx.$.setupState ? ctx.$.setupState : key in ctx.$props ? ctx.$props : null
    const scope = new Proxy({}, {
      has: (_, key) => typeof key === 'string' && lookup(key) !== null,
      get: (_, key) => (typeof key === 'string' ? lookup(key)?.[key] : undefined),
      set: (_, key, value) => ((ctx.$.setupState[key] = value), true),
    })
    return compiled(scope, cache)
  }
  // 템플릿이 쓰는 컴포넌트는 setupState가 아니라 전역 등록으로 찾는다.
  return { ...Component, ssrRender: undefined, render }
}

const VIEWS = {
  login: 'src/views/auth/LoginView.vue',
  signup: 'src/views/auth/SignupView.vue',
  'password-reset': 'src/views/auth/PasswordResetView.vue',
  'social-signup': 'src/views/auth/SocialSignupView.vue',
}

before(async () => {
  Object.assign(process.env, { VITE_USE_MOCK: 'false', VITE_OAUTH_PROVIDERS: 'google,naver', VITE_PASSWORD_RESET: 'true' })
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-auth-screen-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
  Vue = await import('vue')
  const files = { ...VIEWS, 'password-change': 'src/views/profile/PasswordChangeView.vue', AuthTopBar: 'src/components/auth/AuthTopBar.vue', ConfirmDialog: 'src/components/common/ConfirmDialog.vue' }
  components = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, rel]) => [name, await clientComponent(rel)])))
})
after(async () => {
  await vite?.close()
  for (const key of ['VITE_USE_MOCK', 'VITE_OAUTH_PROVIDERS', 'VITE_PASSWORD_RESET']) delete process.env[key]
})
afterEach(() => {
  for (const done of cleanup) done()
  cleanup = []
  delete globalThis.document
  delete globalThis.window
  delete globalThis.__auth
})

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
    await Vue.nextTick()
  }
}

const blank = { render: () => null }
/** 앱의 인증·보호 라우트 모양만 같게 만든 라우터. history는 메모리다. */
async function makeRouter(component = () => blank) {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: blank },
      { path: '/prices', name: 'prices', component: blank },
      { path: '/profile', name: 'profile', component: blank, meta: { requiresAuth: true } },
      { path: '/board/new', name: 'post-new', component: blank, meta: { requiresAuth: true } },
      { path: '/login', name: 'login', component: component('login') },
      { path: '/profile/password', name: 'password-change', component: component('password-change') },
      { path: '/signup', name: 'signup', component: component('signup') },
      { path: '/password-reset', name: 'password-reset', component: component('password-reset') },
      { path: '/auth/oauth/signup', name: 'social-signup', component: component('social-signup') },
      { path: '/auth/oauth/callback', name: 'oauth-callback', component: blank },
    ],
  })
}

async function mount(url) {
  const [{ RouterView }, { AuthTopBar, ConfirmDialog }] = [await import('vue-router'), components]
  const host = element('root')
  const body = element('body')
  // 속성 선택자 하나만 쓰는 화면의 초점 이동(querySelector)을 받는다.
  globalThis.document = { activeElement: body, body, documentElement: { style: { overflow: '' } }, querySelector: () => null }
  const storage = new Map()
  const window = new EventTarget()
  window.sessionStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) }
  window.location = { origin: 'https://app.test' }
  const router = await makeRouter((name) => components[name])
  globalThis.window = window // router 생성 뒤에 둬야 vue-router가 브라우저로 착각하지 않는다
  await router.push('/')
  await router.push(url)
  const app = Vue.createRenderer(nodeOps).createApp({ render: () => Vue.h(RouterView) })
  const pinia = createPinia()
  app.use(pinia).use(router)
  app.component('AuthTopBar', AuthTopBar)
  app.component('ConfirmDialog', ConfirmDialog)
  app.provide(Symbol.for('v-scx'), {})
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.config.warnHandler = () => {}
  app.mount(host)
  cleanup.push(() => {
    app.unmount()
    disposePinia(pinia)
  })
  await settle()
  assert.deepEqual(errors, [])

  const one = (selector) => host.querySelector(selector)
  const all = (selector) => host.querySelectorAll(selector)
  const fire = async (node, handler, extra = {}) => {
    const event = { target: node, currentTarget: node, defaultPrevented: false, button: 0, preventDefault() {}, stopPropagation() {}, ...extra }
    for (const fn of [node.props[handler]].flat()) fn(event)
    await settle()
  }
  const click = async (node) => {
    node.focus()
    await fire(node, 'onClick')
  }
  const button = (label, within = host) => within.querySelectorAll('button').find((n) => squash(n) === label) ?? null
  const input = (id) => all('input').find((n) => n.props.id === id || n.props.name === id) ?? null
  const type = async (id, value) => {
    input(id).props['onUpdate:modelValue'](value)
    await settle()
  }
  const back = () => click(button('← 뒤로'))
  const path = () => router.currentRoute.value.fullPath
  const title = () => squash(one('h1'))
  return { host, errors, pinia, router, one, all, fire, click, button, input, type, back, path, title, dialog: () => one('dialog') }
}

const json = (status, body) =>
  new Response(body ? JSON.stringify(body) : null, { status, headers: body ? { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' } : {} })
/** 경로 끝 → 응답 */
function backend(routes) {
  globalThis.__auth = {
    signups: [],
    fetch: async (url) => {
      const { pathname } = new URL(url, 'http://localhost')
      const found = Object.entries(routes).find(([end]) => pathname.endsWith(end))
      if (!found) throw new Error(`unscripted request ${pathname}`)
      return found[1]()
    },
  }
}

describe('인증 화면은 767px 이하에서 헤더·하단 탭 대신 위 줄을 쓴다', () => {
  it('다섯 화면(A1~A5, 비밀번호 찾기·재설정은 한 라우트)과 가입 문서의 라우트가 meta.focused다. 콜백은 아니다', () => {
    const router = read('src/router/index.js')
    const route = (name) => router.match(new RegExp(`name: '${name}',[\\s\\S]*?meta: \\{[^}]*\\}`))[0]
    for (const name of Object.keys(VIEWS)) assert.match(route(name), /focused: true/, name)
    // SCRUM-135: 시안 legal_mobile은 위 줄(뒤로·문서 이름)을 쓴다.
    for (const document of ['terms', 'privacy']) assert.match(router, new RegExp(`document: '${document}', focused: true`), document)
    assert.doesNotMatch(route('oauth-callback'), /focused/)
    assert.match(mobileRules(), /\.app-header--focused \{\s*display: none;/)
  })

  it('네 화면 모두 위 줄에 "← 뒤로"(767px 이하 전용)와 제목이 함께 있다', async () => {
    backend({})
    for (const [url, title] of [['/login', '로그인'], ['/signup', '회원가입'], ['/password-reset', '비밀번호 찾기'], ['/auth/oauth/signup', '별명 설정']]) {
      const view = await mount(url)
      const bar = view.one('.auth-topbar')
      assert.ok(String(bar.props.class).includes('post-topbar'), url)
      assert.ok(String(bar.querySelector('p').props.class).includes('only-narrow'), url)
      assert.equal(squash(bar.querySelector('button')), '← 뒤로', url)
      assert.equal(squash(bar.querySelector('h1')), title, url)
    }
    assert.match(mobileRules(), /\.auth-screen \{\s*display: flex;/, '위 줄이 고정되려면 grid 칸 안이면 안 된다')
  })

  it('새 배치·표시 규칙은 네 인증 화면에만 걸린다 (.auth-page를 함께 쓰는 프로필 화면·콜백은 그대로)', () => {
    for (const rel of Object.values(VIEWS)) assert.match(read(rel), /class="page auth-page auth-screen"/, rel)
    for (const rel of ['src/views/auth/OAuthCallbackView.vue', 'src/views/profile/PasswordChangeView.vue', 'src/views/profile/WithdrawalView.vue']) {
      assert.doesNotMatch(read(rel), /auth-screen/, rel)
    }
    assert.doesNotMatch(mobileRules(), /\.auth-page \{\s*display: flex;|\.auth-page \.form-fields/)
  })
})

describe('"← 뒤로" 목적지 규칙 (router/authBack.js)', () => {
  async function run(name, previous, ...args) {
    const rules = await vite.ssrLoadModule('/src/router/authBack.js')
    const router = await makeRouter()
    await router.push('/login')
    router.options.history.state.back = previous
    const moves = []
    router.back = () => moves.push('back')
    router.replace = (to) => moves.push(to)
    rules[name](router, ...args)
    return moves
  }

  it('로그인: 직전이 공개 화면이면 그 화면, 직전이 없으면 홈', async () => {
    for (const previous of ['/', '/prices', '/prices?itemId=1#top']) assert.deepEqual(await run('leaveLogin', previous), ['back'], previous)
    for (const previous of [null, undefined]) assert.deepEqual(await run('leaveLogin', previous), ['/'], String(previous))
  })

  it('로그인: 로그인이 필요한 화면(가드가 다시 보냄)과 다른 인증 화면(서로 맴돎)으로는 돌아가지 않고 홈', async () => {
    for (const previous of ['/profile', '/board/new?category=PEST', '/login?redirect=%2Fprofile', '/signup', '/password-reset', '/auth/oauth/signup', '/auth/oauth/callback']) {
      assert.deepEqual(await run('leaveLogin', previous), ['/'], previous)
    }
  })

  it('로그인: redirect 대상은 목적지가 아니다 (실제 화면에서 눌러도 홈)', async () => {
    backend({})
    const view = await mount('/login?redirect=%2Fprofile')
    view.router.options.history.state.back = '/profile'
    await view.back()
    assert.equal(view.path(), '/')
  })

  it('가입 등: 직전이 로그인이면 그 항목으로, 아니면 지금 항목을 로그인(받은 위치)으로 바꾼다', async () => {
    assert.deepEqual(await run('backToLogin', '/login?redirect=%2Fprofile'), ['back'])
    for (const previous of [null, '/', '/profile', '/signup']) assert.deepEqual(await run('backToLogin', previous), ['/login'], String(previous))
    const location = { path: '/login', query: { redirect: '/profile' } }
    assert.deepEqual(await run('backToLogin', '/', location), [location])
  })

  it('가입·비밀번호 찾기의 "← 뒤로"는 로그인으로 간다 (가입은 redirect를 이어 간다)', async () => {
    backend({})
    for (const [url, expected] of [['/signup', '/login'], ['/signup?redirect=%2Fprofile', '/login?redirect=/profile'], ['/password-reset', '/login']]) {
      const view = await mount(url)
      await view.back()
      assert.equal(view.path(), expected, url)
    }
  })

  it('비밀번호 찾기: 코드 단계는 이메일 입력으로, 새 비밀번호 단계는 처음(이메일)으로 돌아가고 화면에 머문다', async () => {
    backend({
      '/password-reset/codes': () => json(202, { expiresIn: 300 }),
      '/password-reset/verifications': () => json(200, { resetToken: 'synthetic-token', expiresIn: 600 }),
    })
    const view = await mount('/password-reset')
    const submit = () => view.fire(view.one('form'), 'onSubmit')
    await view.type('reset-email', 'synthetic@example.test')
    await submit()
    assert.ok(view.input('one-time-code'))
    await view.back()
    assert.ok(view.input('reset-email'))
    assert.equal(view.path(), '/password-reset')

    await submit()
    await view.type('one-time-code', '123456')
    await submit()
    assert.equal(view.title(), '비밀번호 재설정')
    await view.back()
    assert.equal(view.title(), '비밀번호 찾기')
    assert.ok(view.input('reset-email'))
    assert.equal(view.path(), '/password-reset')
  })

  it('소셜 가입: 코드 단계는 확인 창 없이 이메일 입력으로, 이메일 단계는 (입력이 있으면 확인 뒤) 로그인으로 간다', async () => {
    backend({ '/signup-email/codes': () => json(202, { expiresIn: 300 }) })
    const { setSocialSignupEntry } = await vite.ssrLoadModule('/src/auth/socialSignup.js')
    setSocialSignupEntry('NEED_EMAIL_VERIFICATION')
    const view = await mount('/auth/oauth/signup')
    await view.type('social-email', 'synthetic@example.test')
    await view.fire(view.one('form'), 'onSubmit')
    assert.ok(view.input('one-time-code'))
    await view.back()
    assert.equal(view.dialog(), null)
    assert.ok(view.input('social-email'))
    assert.equal(view.path(), '/auth/oauth/signup')
    await view.back()
    await view.click(view.button('나가기', view.dialog()))
    assert.equal(view.path(), '/login')
  })
})

describe('로그인의 "글자 보기" (A1)', () => {
  it('눌린 상태(aria-pressed)와 이름을 갖춘 버튼이 비밀번호 칸의 type만 바꾸고, 제출하면 다시 가린다', async () => {
    backend({})
    const view = await mount('/login')
    const toggle = view.button('글자 보기')
    const password = () => view.input('login-password')
    assert.equal(toggle.props.type, 'button')
    assert.equal(toggle.props['aria-label'], '비밀번호 글자 보기')
    assert.equal(toggle.props['aria-controls'], 'login-password')
    assert.deepEqual([password().props.type, toggle.props['aria-pressed']], ['password', false])
    await view.type('login-password', 'synthetic-secret')
    await view.click(toggle)
    assert.deepEqual([password().props.type, toggle.props['aria-pressed']], ['text', true])
    assert.equal(password().props.autocomplete, 'current-password')
    // SCRUM-174: 보이는 글자만 바뀐다. 읽기 도구는 고정된 이름과 눌림 상태로 안다.
    assert.equal(squash(toggle), '글자 숨기기')
    assert.equal(toggle.props['aria-label'], '비밀번호 글자 보기')
    await view.click(toggle)
    assert.deepEqual([password().props.type, toggle.props['aria-pressed']], ['password', false])
    await view.click(toggle)
    await view.fire(view.one('form'), 'onSubmit') // 이메일이 비어 검증에서 멈춘다
    assert.equal(password().props.type, 'password')
  })

  it('간편 로그인은 지금 문구 그대로이고 앞의 G·N 표시는 없다 (SCRUM-157: 시안에 없고 제공자 로고는 보류)', async () => {
    backend({})
    const view = await mount('/login')
    for (const [provider, label] of [['google', 'Google로 계속하기'], ['naver', '네이버로 계속하기']]) {
      const social = view.one(`button[data-provider="${provider}"]`)
      assert.equal(social.querySelector('span'), null)
      assert.equal(squash(social), label)
    }
  })
})

/** 새로고침·탭 닫기를 흉내 낸다. 반환: 브라우저의 기본 나가기 확인이 뜨는지(기본 동작을 막았는지) */
function unloadAsks() {
  const event = new Event('beforeunload', { cancelable: true })
  globalThis.window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('가입 중 이탈 확인 (A2·A5)', () => {
  const social = '/auth/oauth/signup'

  it('입력이 없으면 묻지 않고, 입력이 있으면 확인 창을 띄운다. "계속 입력"은 값을 지키고 "나가기"는 로그인으로 간다', async () => {
    backend({})
    for (const [url, field] of [['/signup', 'signup-email'], [social, 'social-nickname']]) {
      const empty = await mount(url)
      await empty.back()
      assert.equal(empty.path(), '/login', url)

      const view = await mount(url)
      await view.type(field, 'synthetic')
      await view.back()
      assert.equal(squash(view.dialog().querySelector('h2')), '가입을 그만둘까요?', url)
      await view.click(view.button('계속 입력', view.dialog()))
      assert.equal(view.dialog(), null)
      assert.equal(view.path(), url)
      await view.back()
      assert.ok(view.dialog(), '입력이 남아 있어 다시 묻는다')
      await view.click(view.button('나가기', view.dialog()))
      assert.equal(view.path(), '/login', url)
    }
  })

  it('가입에 성공해 로그인으로 가는 이동은 묻지 않는다', async () => {
    backend({})
    const view = await mount('/signup')
    await view.type('signup-email', 'synthetic@example.test')
    await view.type('signup-nickname', '합성농부')
    await view.type('signup-password', 'synthetic-pass-1')
    for (const name of ['terms', 'privacy']) await view.type(name, true)
    await view.fire(view.one('form'), 'onSubmit')
    assert.equal(globalThis.__auth.signups.length, 1)
    assert.equal(view.dialog(), null)
    assert.equal(view.path(), '/login')
  })

  it('새로고침·탭 닫기(SCRUM-105): 입력이 있을 때만 막고, "나가기"로 떠난 뒤에는 막지 않는다', async () => {
    backend({})
    for (const [url, field] of [['/signup', 'signup-email'], ['/signup', 'signup-password'], [social, 'social-nickname']]) {
      const view = await mount(url)
      assert.equal(unloadAsks(), false, field)
      await view.type(field, 'synthetic')
      assert.equal(unloadAsks(), true, field)
      await view.back()
      await view.click(view.button('나가기', view.dialog()))
      assert.equal(view.path(), '/login', field)
      assert.equal(unloadAsks(), false, field)
    }
  })

  it('새로고침·탭 닫기(SCRUM-105): 가입에 성공한 뒤에는 로그인으로 옮기지 못해도 막지 않는다', async () => {
    backend({})
    const view = await mount('/signup')
    view.router.beforeEach((to) => to.name !== 'login')
    await view.type('signup-email', 'synthetic@example.test')
    await view.type('signup-nickname', '합성농부')
    await view.type('signup-password', 'synthetic-pass-1')
    for (const name of ['terms', 'privacy']) await view.type(name, true)
    assert.equal(unloadAsks(), true)
    await view.fire(view.one('form'), 'onSubmit')
    assert.equal(globalThis.__auth.signups.length, 1)
    assert.equal(view.path(), '/signup')
    assert.equal(unloadAsks(), false)
  })

  it('비밀번호를 저장소에 두지 않는다', () => {
    for (const rel of Object.values(VIEWS)) assert.doesNotMatch(read(rel), /(localStorage|sessionStorage)[.\[]/, rel)
  })
})

describe('색·터치 영역', () => {
  it('폭 전용 요소의 숨김이 다른 규칙에 지지 않는다 (비밀번호 찾기 링크는 어느 폭에서나 하나만 보인다)', () => {
    assert.match(mobileRules(), /\.auth-page \.form-footer\.only-wide \{\s*display: none;/)
    assert.doesNotMatch(read('src/styles/base.css').match(/^\.auth-aside \{[^}]*\}/m)[0], /display:/)
  })

  it('간편 로그인 버튼은 시안대로 둘 다 글자만 있는 테두리 버튼이다 (SCRUM-135: 네이버 초록 바탕을 쓰지 않는다)', () => {
    const css = read('src/styles/base.css')
    assert.doesNotMatch(css, /\[data-provider='naver'\]/)
    assert.match(css, /\.social-login \.button > span \{\s*display: none;/)
  })

  it('새 누름 링크는 52px(--touch-min) 이상이다', () => {
    assert.match(read('src/styles/base.css'), /\.auth-aside-link \{[^}]*min-height: var\(--touch-min\)/)
  })
})

// SCRUM-136: 가입·비밀번호 변경의 비밀번호 칸에도 로그인 화면과 같은 "글자 보기"를 둔다.
describe('비밀번호 "글자 보기" (SCRUM-136)', () => {
  const toggle = (view, id) => view.all('button').find((n) => n.props['aria-controls'] === id) ?? null

  it('가입: 누를 때마다 글자를 보이고 가린다. autocomplete는 그대로다', async () => {
    backend({})
    const view = await mount('/signup')
    const button = toggle(view, 'signup-password')
    assert.equal(squash(button), '글자 보기')
    assert.equal(button.props.type, 'button', '폼을 제출하지 않는다')
    assert.equal(button.props['aria-pressed'], false)
    assert.equal(view.input('signup-password').props.type, 'password')
    await view.click(button)
    assert.equal(view.input('signup-password').props.type, 'text')
    assert.equal(button.props['aria-pressed'], true)
    assert.equal(squash(button), '글자 숨기기')
    assert.equal(view.input('signup-password').props.autocomplete, 'new-password')
    await view.click(button)
    assert.equal(view.input('signup-password').props.type, 'password')
  })

  it('비밀번호 변경: 현재·새 비밀번호만 따로 켜고, 확인 칸에는 없다(시안). 제출하면 다시 가린다', async () => {
    backend({})
    const view = await mount('/profile/password')
    globalThis.document.getElementById = () => null // 검증 실패 때의 초점 이동
    const { useAuthStore } = await vite.ssrLoadModule('/src/stores/auth.js')
    useAuthStore(view.pinia).$patch({ status: 'authenticated' })
    await settle()
    assert.equal(toggle(view, 'password-confirm'), null)
    await view.click(toggle(view, 'password-new'))
    assert.equal(view.input('password-new').props.type, 'text')
    assert.equal(squash(toggle(view, 'password-new')), '글자 숨기기')
    assert.equal(squash(toggle(view, 'password-current')), '글자 보기')
    assert.equal(view.input('password-current').props.type, 'password')
    await view.click(toggle(view, 'password-current'))
    assert.equal(view.input('password-current').props.type, 'text')
    assert.equal(view.input('password-current').props.autocomplete, 'current-password')
    assert.equal(view.input('password-new').props.autocomplete, 'new-password')
    await view.fire(view.one('form'), 'onSubmit')
    assert.equal(view.input('password-current').props.type, 'password')
    assert.equal(view.input('password-new').props.type, 'password')
  })
})
