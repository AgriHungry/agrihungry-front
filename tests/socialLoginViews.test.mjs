import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia } from 'pinia'
import { createServer } from 'vite'

/**
 * SCRUM-28 로그인 화면의 소셜 버튼과 콜백 화면의 Vite SSR 초기 렌더링, 실제 라우터 등록. 실제 env.js를 읽고
 * '@/auth/appSession'만 대역으로 바꾼다. SSR은 onMounted를 실행하지 않는다 (진입 뒤 처리는 socialLogin.test.mjs).
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-social-session'
const stubSource = `
import { shallowRef, watch } from 'vue'
export const state = shallowRef({ status: 'anonymous', busy: null, notice: null })
// SCRUM-90: 화면은 Pinia 인증 저장소(src/stores/auth.js)를 거쳐 이 세션을 본다. 저장소가 쓰는 getState·subscribe만 대역으로 둔다.
export const authSession = {
  getState: () => state.value,
  subscribe: (fn) => watch(state, fn, { flush: 'sync' }),
}
export const takeAuthFlash = () => null
`

async function withVite(vars, run) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  Object.assign(process.env, vars)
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
          name: 'test-social-session',
          enforce: 'pre',
          resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
          load: (id) => (id === STUB ? stubSource : null),
        },
      ],
    })
    const [{ createSSRApp }, { renderToString }, { createRouter, createMemoryHistory }] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      import('vue-router'),
    ])
    const render = async (viewPath, url) => {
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
    return await run({ render, vite })
  } finally {
    await vite?.close()
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

const LOGIN = '/src/views/auth/LoginView.vue'
const CALLBACK = '/src/views/auth/OAuthCallbackView.vue'
const buttons = (html) => ['Google로 계속하기', '네이버로 계속하기'].filter((label) => html.includes(label))

describe('로그인 화면의 소셜 버튼 (VITE_OAUTH_PROVIDERS)', () => {
  for (const [value, expected] of [
    ['', []],
    ['kakao,yes', []],
    ['google', ['Google로 계속하기']],
    ['naver', ['네이버로 계속하기']],
    ['google,naver', ['Google로 계속하기', '네이버로 계속하기']],
  ]) {
    it(`"${value}" → ${expected.length}개`, async () => {
      const html = await withVite({ VITE_OAUTH_PROVIDERS: value }, ({ render }) => render(LOGIN, '/login'))
      assert.deepEqual(buttons(html), expected)
      assert.equal(html.includes('class="social-login"'), expected.length > 0)
      assert.ok(html.includes('id="login-email"'), '이메일 로그인 폼은 그대로')
    })
  }

  for (const [name, state, disabled] of [
    ['첫 로딩(initializing)', { status: 'initializing', busy: null, notice: null }, true],
    ['재발급 중', { status: 'anonymous', busy: 'refreshing', notice: null }, true],
    ['로그인 중', { status: 'anonymous', busy: 'logging-in', notice: null }, true],
    ['비로그인 대기', { status: 'anonymous', busy: null, notice: null }, false],
  ]) {
    it(`${name}: 소셜 버튼은 ${disabled ? '누를 수 없다' : '누를 수 있다'}`, async () => {
      const html = await withVite({ VITE_OAUTH_PROVIDERS: 'google,naver' }, async ({ render, vite }) => {
        const stub = await vite.ssrLoadModule('@/auth/appSession')
        stub.state.value = state
        return render(LOGIN, '/login')
      })
      const social = [...html.matchAll(/<button type="button" class="button button--secondary button--block"([^>]*)>/g)]
      assert.equal(social.length, 2)
      assert.deepEqual(social.map((m) => /\bdisabled\b/.test(m[1])), [disabled, disabled])
    })
  }

  it('로그인 상태에서는 보이지 않는다', async () => {
    const html = await withVite({ VITE_OAUTH_PROVIDERS: 'google,naver' }, async ({ render, vite }) => {
      const stub = await vite.ssrLoadModule('@/auth/appSession')
      stub.state.value = { status: 'authenticated', busy: null, notice: null }
      return render(LOGIN, '/login')
    })
    assert.deepEqual(buttons(html), [])
    assert.ok(html.includes('이미 로그인되어 있습니다.'))
  })
})

describe('콜백 화면 초기 렌더링', () => {
  const links = (html) => [...html.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1])

  it('status별 안내와 링크. 가입 입력 폼은 없고 status 밖의 query는 화면에 나오지 않는다', async () => {
    await withVite({ VITE_OAUTH_PROVIDERS: 'google,naver' }, async ({ render }) => {
      const extra = '&code=secret-code-value&state=secret-state-value&provider=google'
      const cases = [
        ['?status=SUCCESS', '로그인을 확인하는 중', []],
        ['?status=NEED_PROFILE', '추가 정보 입력 가입은 아직 준비 중입니다.', ['/login', '/signup']],
        ['?status=NEED_EMAIL_VERIFICATION', '이메일 확인은 아직 준비 중입니다.', ['/login']],
        ['?status=EMAIL_CONFLICT', '같은 이메일로 가입한 계정이 있어', ['/login']],
        ['?status=FAILED', '소셜 로그인을 완료하지 못했습니다.', ['/login']],
        // status가 없거나 모르는 값은 로그인 상태를 확인한 뒤에 안내한다
        ['', '로그인을 확인하는 중', []],
        ['?status=UNKNOWN', '로그인을 확인하는 중', []],
        ['?status=SUCCESS&status=SUCCESS', '로그인을 확인하는 중', []],
      ]
      for (const [query, text, expected] of cases) {
        const html = await render(CALLBACK, `/auth/oauth/callback${query}${query ? extra : ''}`)
        assert.ok(html.includes(text), `${query}: ${html}`)
        assert.deepEqual(links(html), expected, query)
        assert.doesNotMatch(html, /<input|<form|secret-|Google|google|네이버/, query)
      }
    })
  })

  it('라우터에 /auth/oauth/callback이 로그인 조건 없이 등록돼 있다', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(new URL('../src/router/index.js', import.meta.url), 'utf8')
    assert.match(source, /path: '\/auth\/oauth\/callback',\s*name: 'oauth-callback',/)
    // SCRUM-90: 라우터 전체에는 requiresAuth가 생겼으므로, 콜백 라우트 자신의 정의에 로그인 조건이 없음을 확인한다(가드는 routeGuard.js).
    const start = source.indexOf("path: '/auth/oauth/callback'")
    const callbackBlock = source.slice(start, source.indexOf('},', source.indexOf('meta:', start)) + 1)
    assert.match(callbackBlock, /meta: \{ title: '소셜 로그인', group: 'A' \}/)
    assert.doesNotMatch(callbackBlock, /requiresAuth|guestOnly/)
  })
})
