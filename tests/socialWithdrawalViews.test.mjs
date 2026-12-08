import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'
import { createMemoryStorage, delay } from './helpers/authHarness.mjs'

/**
 * SCRUM-28 소셜 탈퇴 화면의 배선. 실제 SFC의 setup을 DOM 없는 Vue 렌더러에 마운트하고(socialSignupView.test.mjs 방식),
 * 세션('@/auth/appSession')과 API 클라이언트는 대역, 요청은 테스트의 가짜 BE가 받는다. 초점·스타일·실제 BE는 확인하지 않는다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-reauth-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
import { createHttpClient } from '@/api/httpClient'
import { mockEnv } from '@/mocks/mockTransport.js'
export const state = shallowRef({ status: 'initializing', busy: null, notice: null })
const listeners = new Set()
export function setState(next) {
  state.value = { ...state.value, ...next }
  for (const fn of listeners) fn(state.value)
}
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  withdraw: async (input) => {
    globalThis.__reauth.withdrawals.push(input)
    setState({ status: 'anonymous', notice: { kind: 'withdrawn' } })
    return { ok: true, outcome: 'withdrawn' }
  },
}
export const apiClient = createHttpClient({ baseUrl: '/api/v1', env: mockEnv((...args) => globalThis.__reauth.fetch(...args)) })
`
const VIEW = '/src/views/profile/WithdrawalReauthView.vue'
const PANEL = '/src/components/profile/SocialWithdrawalPanel.vue'

let vite
let stub
before(async () => {
  Object.assign(process.env, { VITE_USE_MOCK: 'false', VITE_SOCIAL_WITHDRAWAL: 'true' })
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-reauth-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/(auth\/appSession|api\/client)(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
  stub = await vite.ssrLoadModule(STUB)
})
after(async () => {
  await vite?.close()
  delete process.env.VITE_USE_MOCK
  delete process.env.VITE_SOCIAL_WITHDRAWAL
})

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const apps = []
let requests
let responses
let moved
let storage
beforeEach(() => {
  requests = []
  responses = []
  moved = []
  storage = { session: createMemoryStorage(), local: createMemoryStorage() }
  const window = new EventTarget()
  window.sessionStorage = storage.session
  window.localStorage = storage.local
  window.location = { origin: 'http://localhost:5173', assign: (url) => moved.push(url) }
  globalThis.window = window
  globalThis.__reauth = {
    withdrawals: [],
    fetch: async (url, init = {}) => {
      requests.push({
        key: `${init.method} ${new URL(url, 'http://localhost').pathname.replace('/api/v1', '')}`,
        body: init.body ? JSON.parse(init.body) : undefined,
        credentials: init.credentials,
      })
      const next = responses.shift()
      if (!next) throw new Error(`unscripted request ${url}`)
      return next
    },
  }
  stub.setState({ status: 'initializing', busy: null, notice: null })
})
afterEach(async () => {
  for (const [app, pinia] of apps.splice(0)) {
    app.unmount()
    disposePinia(pinia)
  }
  delete globalThis.window
  delete globalThis.__reauth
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
async function mount(path, url, props) {
  const [{ createRenderer }, { createRouter, createMemoryHistory }, { default: View }] = await Promise.all([
    import('vue'),
    import('vue-router'),
    vite.ssrLoadModule(path),
  ])
  const empty = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: empty },
      { path: '/login', name: 'login', component: empty },
      { path: '/profile', name: 'profile', component: empty },
      { path: '/profile/withdrawal', name: 'profile-withdrawal', component: empty },
      { path: '/auth/oauth/reauth', name: 'withdrawal-reauth-callback', component: empty },
    ],
  })
  await router.push(url)
  const app = createRenderer(nodeOps).createApp({ ...View, ssrRender: undefined, render: () => null }, props)
  app.config.warnHandler = noop
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  const pinia = createPinia()
  app.use(pinia).use(router)
  app.provide(Symbol.for('v-scx'), {})
  const vm = app.mount({})
  apps.push([app, pinia])
  const instance = vm.$
  const render = async () => {
    const [{ createSSRApp }, { renderToString }] = await Promise.all([import('vue'), import('vue/server-renderer')])
    const ssr = createSSRApp({
      ssrRender: (_ctx, push, parent) => View.ssrRender(instance.proxy, push, parent, {}, instance.props, instance.setupState, {}, instance.type),
    })
    ssr.use(router)
    return renderToString(ssr)
  }
  return { screen: instance.setupState, router, errors, render, pinia }
}
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i += 1) await delay(5)
}
const signIn = () => stub.setState({ status: 'authenticated' })

describe('복귀 화면', () => {
  it('status를 읽은 뒤 주소의 query·hash를 지우고, 세션이 복구될 때까지 요청하지 않는다', async () => {
    const view = await mount(VIEW, '/auth/oauth/reauth?status=SUCCESS&code=secret#x')
    await until(() => view.router.currentRoute.value.fullPath === '/auth/oauth/reauth')
    await delay(20)
    assert.equal(view.router.currentRoute.value.fullPath, '/auth/oauth/reauth')
    assert.equal(requests.length, 0)
    assert.match(await view.render(), /로그인 상태를 확인하는 중입니다/)
    responses.push(json(200, { reauthToken: 'proof-secret', expiresIn: 300 }))
    signIn()
    await until(() => view.screen.step === 'confirm')
    assert.deepEqual(requests, [{ key: 'POST /members/me/withdrawal-verifications', body: {}, credentials: 'include' }])
    assert.deepEqual(globalThis.__reauth.withdrawals, [], '자동 탈퇴 없음')
    const html = await view.render()
    assert.match(html, /role="alertdialog"/)
    assert.match(html, /네, 탈퇴합니다/)
    assert.doesNotMatch(html, /proof-secret/)
    const stored = JSON.stringify([[...storage.session.data], [...storage.local.data], view.pinia.state.value, view.router.currentRoute.value])
    assert.ok(!stored.includes('proof-secret'))
    assert.deepEqual(view.errors, [])
  })
  it('마지막 확인 → M-6에 증명 전달 → 홈으로', async () => {
    signIn()
    responses.push(json(200, { reauthToken: 'proof-secret', expiresIn: 300 }))
    const view = await mount(VIEW, '/auth/oauth/reauth?status=SUCCESS')
    await until(() => view.screen.step === 'confirm')
    await view.screen.flow.confirm()
    await until(() => view.router.currentRoute.value.name === 'home')
    assert.deepEqual(globalThis.__reauth.withdrawals, [{ reauthToken: 'proof-secret' }])
    assert.equal(view.router.currentRoute.value.name, 'home')
    assert.equal(requests.length, 1)
  })
  it('코드 흐름: 입력한 코드는 판정 뒤 지우고 주소·저장소·Pinia에 남기지 않는다', async () => {
    signIn()
    const view = await mount(VIEW, '/auth/oauth/reauth?status=NEED_EMAIL_CODE')
    await until(() => view.screen.step === 'email')
    assert.equal(requests.length, 0)
    responses.push(json(202, { expiresIn: 300 }))
    await view.screen.onRequestCode()
    const html = await view.render()
    assert.match(html, /inputmode="numeric"/)
    assert.match(html, /autocomplete="one-time-code"/)
    assert.match(html, /<label for="reauth-code">인증 코드 \(숫자 6자리\)<\/label>/)
    responses.push(
      new Response(JSON.stringify({ code: 'EMAIL_CODE_INVALID', detail: 'server-detail' }), {
        status: 400,
        headers: { 'content-type': 'application/problem+json' },
      }),
    )
    view.screen.code = '987654'
    await view.screen.onSubmitCode()
    assert.equal(view.screen.code, '')
    const wrong = await view.render()
    assert.match(wrong, /aria-invalid="true"/)
    assert.match(wrong, /aria-describedby="reauth-code-hint reauth-error"/)
    assert.doesNotMatch(wrong, /server-detail|987654/)
    responses.push(json(200, { reauthToken: 'proof-secret', expiresIn: 300 }))
    view.screen.code = '987654'
    await view.screen.onSubmitCode()
    await until(() => view.screen.step === 'confirm')
    assert.equal(view.screen.code, '')
    assert.deepEqual(
      requests.map((r) => [r.key, r.body]),
      [
        ['POST /members/me/withdrawal-verifications/email-codes', {}],
        ['POST /members/me/withdrawal-verifications', { code: '987654' }],
        ['POST /members/me/withdrawal-verifications', { code: '987654' }],
      ],
    )
    const stored = JSON.stringify([[...storage.session.data], [...storage.local.data], view.pinia.state.value, view.router.currentRoute.value.fullPath])
    assert.doesNotMatch(stored, /987654|proof-secret/)
  })
  it('로그인 상태가 아니면 요청 없이 안내하고 로그인 화면으로 보내지 않는다', async () => {
    stub.setState({ status: 'anonymous' })
    const view = await mount(VIEW, '/auth/oauth/reauth?status=SUCCESS')
    await until(() => view.screen.step === 'signed-out')
    assert.equal(requests.length, 0)
    assert.equal(view.router.currentRoute.value.name, 'withdrawal-reauth-callback')
    const html = await view.render()
    assert.match(html, /다시 로그인한 뒤 회원 탈퇴를 처음부터/)
    assert.match(html, /href="\/login\?redirect=\/profile\/withdrawal"/)
  })
  it('FAILED·모르는 값: 요청 없이 안내하고 "처음부터 다시"는 탈퇴 화면으로', async () => {
    signIn()
    for (const url of ['/auth/oauth/reauth?status=FAILED', '/auth/oauth/reauth?status=OTHER', '/auth/oauth/reauth']) {
      const view = await mount(VIEW, url)
      await delay(10)
      const html = await view.render()
      assert.match(html, /탈퇴하지 않았습니다/)
      assert.match(html, /처음부터 다시/)
      view.screen.restart()
      await until(() => view.router.currentRoute.value.name === 'profile-withdrawal')
      assert.equal(view.router.currentRoute.value.name, 'profile-withdrawal')
    }
    assert.equal(requests.length, 0)
  })
})

describe('탈퇴 화면의 소셜 단계', () => {
  const providers = [
    { id: 'google', label: 'Google' },
    { id: 'naver', label: '네이버' },
  ]
  it('안내 5줄·동의·제공자 버튼, 비밀번호 칸 없음. 동의 뒤 누르면 M-15 후 최상위 이동', async () => {
    signIn()
    const view = await mount(PANEL, '/profile/withdrawal', { providers })
    const html = await view.render()
    assert.equal(html.match(/<li/g).length, 5)
    assert.match(html, /위 내용을 확인했고 탈퇴에 동의합니다/)
    assert.match(html, /Google로 본인 확인/)
    assert.match(html, /네이버로 본인 확인/)
    assert.doesNotMatch(html, /type="password"|현재 비밀번호/)
    await view.screen.onStart('naver')
    assert.equal(requests.length, 0)
    view.screen.flow.setAgreed(true)
    responses.push(json(200, { authorizationUrl: 'https://nid.naver.com/oauth2/authorize?state=s' }))
    await view.screen.onStart('naver')
    assert.deepEqual(requests, [{ key: 'POST /auth/oauth2/naver/reauth', body: undefined, credentials: 'include' }])
    assert.deepEqual(moved, ['https://nid.naver.com/oauth2/authorize?state=s'])
  })
  it('안전하지 않은 authorizationUrl이면 이동하지 않는다', async () => {
    signIn()
    const view = await mount(PANEL, '/profile/withdrawal', { providers })
    view.screen.flow.setAgreed(true)
    responses.push(json(200, { authorizationUrl: 'http://evil.example/authorize' }))
    await view.screen.onStart('google')
    assert.deepEqual(moved, [])
    assert.match(await view.render(), /role="alert"[^>]*>\s*본인 확인 화면의 주소가 안전하지 않아/)
  })
})

describe('스위치와 라우트 (배선)', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  it('VITE_SOCIAL_WITHDRAWAL은 true일 때만 켜지고 기본은 꺼짐이다', async () => {
    const load = async (value) => {
      const previous = process.env.VITE_SOCIAL_WITHDRAWAL
      if (value === undefined) delete process.env.VITE_SOCIAL_WITHDRAWAL
      else process.env.VITE_SOCIAL_WITHDRAWAL = value
      const server = await createServer({
        root,
        configFile: `${root}/vite.config.js`,
        logLevel: 'silent',
        appType: 'custom',
        envDir: false,
        server: { middlewareMode: true, hmr: false, ws: false },
      })
      try {
        return (await server.ssrLoadModule('/src/config/env.js')).env.socialWithdrawal
      } finally {
        await server.close()
        process.env.VITE_SOCIAL_WITHDRAWAL = previous
      }
    }
    assert.equal(await load(undefined), false)
    for (const value of ['', 'false', '1', 'yes']) assert.equal(await load(value), false, value)
    assert.equal(await load('true'), true)
  })
  it('복귀 라우트는 스위치가 켜졌을 때만 등록하고 requiresAuth를 두지 않는다 (라우터는 브라우저 history가 필요해 소스로 확인)', () => {
    const router = read('src/router/index.js')
    const block = router.match(/\.\.\.\(env\.socialWithdrawal\s*\?\s*\[([\s\S]*?)\]\s*:\s*\[\]\)/)[1]
    assert.match(block, /path: '\/auth\/oauth\/reauth'/)
    assert.match(block, /name: 'withdrawal-reauth-callback'/)
    assert.doesNotMatch(block, /requiresAuth|guestOnly/)
    assert.equal(router.match(/\/auth\/oauth\/reauth/g).length, 1)
  })
  it('탈퇴 화면은 스위치를 거친 제공자가 있을 때만 소셜 단계를 보이고, 없으면 기존 안내·폼이다', () => {
    const view = read('src/views/profile/WithdrawalView.vue')
    assert.match(view, /socialWithdrawalProviders\(profile\.value, env\.socialWithdrawal\)/)
    assert.match(view, /<SocialWithdrawalPanel v-else-if="socialProviders\.length"/)
    assert.ok(view.indexOf('<SocialWithdrawalPanel') < view.indexOf('data-testid="withdrawal-unsupported"'))
  })
})
