import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-90 로그인·가입 화면의 redirect 처리: Vite SSR 첫 렌더링(실제 SFC, '@/auth/appSession'만 대역)과 배선 확인.
 * 로그인 성공 뒤 실제 이동은 routeGuardRouter.test.mjs가 같은 규칙(redirectFromQuery → replace)으로 실행한다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-redirect-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
// SCRUM-90: 화면은 Pinia 인증 저장소(src/stores/auth.js)를 거쳐 이 세션을 본다. 저장소가 쓰는 getState·subscribe만 대역으로 둔다.
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
}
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
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/password-reset', name: 'password-reset', component: { render: () => null } }, { path: '/:p(.*)*', component: { render: () => null } }] })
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

describe('SSR: 글쓰기 화면 세션 종료 안내·보호 주소 확인 중 표시는 소스로 확인한다', () => {
  const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  it('글쓰기·수정 화면은 입력이 남은 채 세션이 끝나면 폼을 유지하고 안내를 보인다(오류 화면으로 바꾸지 않음)', () => {
    const source = read('views/board/PostFormView.vue')
    assert.match(source, /data-testid="post-session-lost"/)
    assert.match(source, /:disabled="submitting \|\| sessionLost/)
    assert.match(source, /target="_blank" rel="noopener">새 창에서 로그인/)
  })
  it('App.vue는 가드가 복원을 기다리는 동안 기존 LoadingState(role=status)를 보인다', () => {
    assert.match(read('App.vue'), /<LoadingState v-if="guardWaiting" message="로그인 상태를 확인하는 중입니다…" \/>/)
    assert.match(read('router/index.js'), /onWaitChange: setGuardWaiting/)
  })
})

describe('배선 (소스 확인: 실제 동작은 routeGuardReview.test.mjs가 실행한다)', () => {
  const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  it('이메일 로그인 성공 뒤: goAfterEmailLogin(redirect가 있으면 replace, 없으면 push("/"), 저장된 소셜 복귀 주소 삭제)을 부른다', () => {
    assert.match(read('views/auth/LoginView.vue'), /await goAfterEmailLogin\(router, route\.query, browserSessionStorage\(\)\)/)
    assert.match(read('auth/loginFlow.js'), /return target \? router\.replace\(target\) : router\.push\('\/'\)/)
  })
  it('소셜 로그인: 시작 전에 저장하고, 콜백 성공 이동에서 한 번 꺼내 쓴다 (없으면 홈)', () => {
    assert.match(read('views/auth/LoginView.vue'), /saveLoginRedirect\(browserSessionStorage\(\), redirectTarget\.value\)\s*\n\s*startSocialLogin\(/)
    assert.match(read('views/auth/OAuthCallbackView.vue'), /await goAfterSocialLogin\(router, browserSessionStorage\(\)\)/)
    assert.match(read('auth/loginFlow.js'), /router\.replace\(takeLoginRedirect\(storage\) \?\? '\/'\)/)
  })
  it('글쓰기·글 수정 화면이 작성 중 입력을 등록하고 떠날 때 해제한다', () => {
    const source = read('views/board/PostFormView.vue')
    assert.match(source, /registerUnsavedInput\(hasUnsavedInput\)/)
    assert.match(source, /onBeforeUnmount\(\(\) => \{\s*\n\s*unmounted = true\s*\n\s*unregisterUnsavedInput\(\)/)
    assert.match(source, /hasUnsavedPostInput\(\{ saved,/)
    assert.match(source, /presetItemId \}\)/)
    assert.match(source, /parseListQuery\(route\.query\)\.itemId/)
  })
  it('가입·비밀번호 변경·탈퇴 화면이 입력·결과 처리 중임을 등록하고 떠날 때 해제한다', () => {
    assert.match(read('views/auth/SignupView.vue'), /registerUnsavedInput\(/)
    assert.match(read('views/profile/PasswordChangeView.vue'), /registerPendingResult\(\(\) => submitting\.value\)/)
    assert.match(read('views/profile/WithdrawalView.vue'), /registerPendingResult\(tracker\.isPending\)/)
    assert.match(read('views/profile/WithdrawalView.vue'), /createGuardedWithdraw\(\{ completion, router,/)
    assert.match(read('views/profile/PasswordChangeView.vue'), /navigateAfterPasswordResult\(router, result, view,/)
  })
  it('화면 안의 "로그인이 필요합니다" 안전망은 그대로 남아 있다', () => {
    for (const file of ['views/profile/ProfileView.vue', 'views/profile/PasswordChangeView.vue', 'views/profile/WithdrawalView.vue', 'views/notifications/NotificationsView.vue']) {
      assert.match(read(file), /로그인이 필요합니다/, file)
      assert.match(read(file), /isLoginUnconfirmed/, file)
    }
    assert.match(read('views/board/PostFormView.vue'), /<ApiErrorState v-else-if="anonymous && !keepForm"/)
  })
})
