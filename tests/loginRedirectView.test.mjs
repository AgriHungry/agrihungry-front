import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

/**
 * SCRUM-90 로그인·가입 화면의 redirect 처리: Vite SSR 첫 렌더링(실제 SFC, '@/auth/appSession'만 대역)과 배선 확인.
 * 로그인 성공 뒤 실제 이동은 routeGuardRouter.test.mjs가 같은 규칙(redirectFromQuery → replace)으로 실행한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-redirect-session'
const stubSource = `
import { readonly, shallowRef } from 'vue'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
export const authSession = {}
export const useAuthState = () => readonly(state)
export const takeAuthFlash = () => null
export const setAuthFlash = () => {}
export const checkEmailAvailability = async () => ({})
export const checkNicknameAvailability = async () => ({})
export const signup = async () => ({})
`
const NOTICE = '로그인 후 이용할 수 있습니다'

let vite
let render
let stub
before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-redirect-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
  const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([import('vue'), import('vue/server-renderer'), import('vue-router')])
  stub = await vite.ssrLoadModule(STUB)
  render = async (viewPath, url) => {
    const { default: View } = await vite.ssrLoadModule(viewPath)
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
    const app = createSSRApp(View)
    app.use(router)
    await router.push(url)
    return renderToString(app)
  }
})
after(() => vite.close())

const LOGIN = '/src/views/auth/LoginView.vue'
const SIGNUP = '/src/views/auth/SignupView.vue'
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'))

describe('로그인 화면: 왜 로그인 화면이 떴는지 안내', () => {
  it('가드가 보낸 경우(유효한 redirect) 안내 한 줄이 보이고, 회원가입 링크가 redirect를 이어 간다', async () => {
    stub.state.value = { status: 'anonymous', busy: null, notice: null }
    const html = await render(LOGIN, '/login?redirect=%2Fprofile%3Ftab%3Dposts%23top')
    assert.equal(html.split(NOTICE).length - 1, 1)
    assert.ok(html.includes('data-testid="login-required-notice"'))
    assert.ok(hrefs(html).includes('/signup?redirect=%2Fprofile%3Ftab%3Dposts%23top') || hrefs(html).some((h) => h.startsWith('/signup?redirect=')), hrefs(html).join(' '))
  })

  it('redirect가 없거나 안전하지 않으면 안내도 이어 가기도 없다', async () => {
    stub.state.value = { status: 'anonymous', busy: null, notice: null }
    for (const url of ['/login', '/login?redirect=//evil.example', '/login?redirect=/login', '/login?redirect=https://evil.example', '/login?redirect=%2Fa&redirect=%2Fb']) {
      const html = await render(LOGIN, url)
      assert.ok(!html.includes(NOTICE), url)
      assert.ok(hrefs(html).includes('/signup'), url)
    }
  })

  it('이미 로그인된 탭이 redirect가 있는 로그인 화면을 열면 안내 대신 원래 화면으로 가는 링크를 보인다', async () => {
    stub.state.value = { status: 'authenticated', busy: null, notice: null }
    const html = await render(LOGIN, '/login?redirect=%2Fnotifications')
    assert.ok(!html.includes(NOTICE))
    assert.ok(html.includes('이미 로그인되어 있습니다'))
    assert.ok(hrefs(html).includes('/notifications'))
    const plain = await render(LOGIN, '/login')
    assert.ok(hrefs(plain).includes('/') && plain.includes('홈으로 이동'))
  })
})

describe('가입 화면: 로그인으로 돌아가는 링크가 redirect를 이어 간다', () => {
  it('유효한 redirect는 이어 가고, 없거나 위험하면 /login 그대로', async () => {
    stub.state.value = { status: 'anonymous', busy: null, notice: null }
    const withTarget = await render(SIGNUP, '/signup?redirect=%2Fprofile')
    assert.ok(hrefs(withTarget).some((h) => h.startsWith('/login?redirect=')), hrefs(withTarget).join(' '))
    for (const url of ['/signup', '/signup?redirect=//evil.example']) {
      const html = await render(SIGNUP, url)
      assert.ok(hrefs(html).includes('/login'), url)
      assert.ok(!hrefs(html).some((h) => h.startsWith('/login?')), url)
    }
  })
})

describe('배선 (소스 확인)', () => {
  const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  it('이메일 로그인 성공 뒤: redirect가 있으면 replace, 없으면 기존대로 push("/")', () => {
    const source = read('views/auth/LoginView.vue')
    assert.match(source, /redirectTarget\.value \? router\.replace\(redirectTarget\.value\) : router\.push\('\/'\)/)
  })
  it('소셜 로그인: 시작 전에 저장하고, 콜백 성공 이동에서 한 번 꺼내 쓴다 (없으면 홈)', () => {
    assert.match(read('views/auth/LoginView.vue'), /saveLoginRedirect\(browserSessionStorage\(\), redirectTarget\.value\)\s*\n\s*startSocialLogin\(/)
    assert.match(read('views/auth/OAuthCallbackView.vue'), /router\.replace\(takeLoginRedirect\(browserSessionStorage\(\)\) \?\? '\/'\)/)
  })
  it('글쓰기·글 수정 화면이 작성 중 입력을 등록하고 떠날 때 해제한다', () => {
    const source = read('views/board/PostFormView.vue')
    assert.match(source, /registerUnsavedInput\(hasUnsavedInput\)/)
    assert.match(source, /onBeforeUnmount\(\(\) => \{\s*\n\s*unmounted = true\s*\n\s*unregisterUnsavedInput\(\)/)
  })
  it('화면 안의 "로그인이 필요합니다" 안전망은 그대로 남아 있다', () => {
    for (const file of ['views/profile/ProfileView.vue', 'views/profile/PasswordChangeView.vue', 'views/profile/WithdrawalView.vue', 'views/notifications/NotificationsView.vue']) {
      assert.match(read(file), /로그인이 필요합니다/, file)
      assert.match(read(file), /isLoginUnconfirmed/, file)
    }
    assert.match(read('views/board/PostFormView.vue'), /<ApiErrorState v-else-if="anonymous"/)
  })
})
