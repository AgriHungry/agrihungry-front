import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { nextTick } from 'vue'
import { createServer } from 'vite'

/**
 * SCRUM-92 가입 화면: 이메일·닉네임 "중복 확인" 버튼을 뺐다.
 * - 초기 화면은 Vite SSR로 그려 버튼이 없음과 aria 연결을 확인한다.
 * - blur·제출 동작은 실제 SFC의 setup을 DOM 없는 Vue 렌더러에 마운트해 실행한다(socialLoginMount.test.mjs와 같은 방식, 템플릿은 그리지 않음).
 *   '@/auth/appSession'만 대역이다. 실제 브라우저 검증이 아니다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const STUB = '\0test-signup-check-session'
const stubSource = `
export const checkEmailAvailability = (value, signal) => globalThis.__signupStub.checkEmail(value, signal)
export const checkNicknameAvailability = (value, signal) => globalThis.__signupStub.checkNickname(value, signal)
export const signup = (payload) => globalThis.__signupStub.signup(payload)
export const setAuthFlash = () => {}
`
const SIGNUP = '/src/views/auth/SignupView.vue'

let vite
before(async () => {
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-signup-check-session',
        enforce: 'pre',
        resolveId: (source) => (/(^@|\/src)\/auth\/appSession(\.js)?$/.test(source.replaceAll('\\', '/')) ? STUB : null),
        load: (id) => (id === STUB ? stubSource : null),
      },
    ],
  })
})
after(() => vite?.close())

const AVAILABLE = { available: true, reason: null }
const DUPLICATED = { available: false, reason: 'DUPLICATED' }
let calls
let stub
beforeEach(() => {
  calls = { email: [], nickname: [], signup: [] }
  stub = {
    checkEmail: async (value) => (calls.email.push(value), AVAILABLE),
    checkNickname: async (value) => (calls.nickname.push(value), AVAILABLE),
    signup: async (payload) => (calls.signup.push(payload), {}),
  }
  globalThis.__signupStub = stub
  globalThis.window = new EventTarget()
})
afterEach(() => {
  delete globalThis.__signupStub
  delete globalThis.window
  delete globalThis.document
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

async function apiError(init) {
  const { ApiError } = await vite.ssrLoadModule('/src/api/ApiError.js')
  return new ApiError(init)
}

async function newRouter() {
  const { createRouter, createMemoryHistory } = await import('vue-router')
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:p(.*)*', component: { render: () => null } }] })
  await router.push('/signup')
  return router
}

async function mountSignup() {
  const [{ createRenderer }, { default: View }] = await Promise.all([import('vue'), vite.ssrLoadModule(SIGNUP)])
  const router = await newRouter()
  // focusFirstError가 찾는 시점의 오류 표시 항목을 기록한다 (router 생성 뒤에 둬야 vue-router가 브라우저로 착각하지 않는다)
  const focusLog = []
  let screen
  globalThis.document = {
    querySelector: () => {
      const invalid = ['email', 'nickname', 'password'].filter((name) => screen[`${name}Message`]?.tone === 'error')
      focusLog.push({ invalid, emailRequests: calls.email.length, signups: calls.signup.length })
      return null
    },
  }
  const app = createRenderer(nodeOps).createApp({ ...View, ssrRender: undefined, render: () => null })
  app.config.warnHandler = noop
  const errors = []
  app.config.errorHandler = (error) => errors.push(error)
  app.use(router)
  app.provide(Symbol.for('v-scx'), {})
  const vm = app.mount({})
  screen = vm.$.setupState
  return {
    screen,
    focusLog,
    router,
    errors,
    unmount: () => app.unmount(),
    // 가입에 필요한 나머지 입력을 채운다
    async fill(values = {}) {
      Object.assign(screen.form, {
        email: 'new@example.test',
        nickname: '새농부',
        password: 'password-1234',
        terms: true,
        privacy: true,
        ...values,
      })
      await nextTick() // 입력 변경 감시자(이전 결과 무효화)가 먼저 돈 뒤에 사용자가 다음 동작을 한다
    },
  }
}

const withScreen = (run) => async () => {
  const view = await mountSignup()
  try {
    await run(view)
    assert.deepEqual(view.errors, [])
  } finally {
    view.unmount()
  }
}

describe('가입 화면 초기 모습: 중복 확인 버튼이 없다', () => {
  async function render() {
    const [{ createSSRApp }, { renderToString }, { default: View }] = await Promise.all([
      import('vue'),
      import('vue/server-renderer'),
      vite.ssrLoadModule(SIGNUP),
    ])
    const router = await newRouter()
    const app = createSSRApp(View)
    app.use(router)
    return renderToString(app)
  }
  const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? []
  // SCRUM-101: 위 줄("← 뒤로")은 폼 밖의 공통 부품이다. 버튼 수·입력 순서는 위 줄을 뺀 본문에서 본다.
  const body = (html) => {
    const bar = html.match(/<div class="post-topbar auth-topbar">[\s\S]*?<\/div>/)?.[0]
    assert.ok(bar, '위 줄')
    assert.deepEqual(bar.match(/<button\b[^>]*>[^<]*<\/button>/g)?.map((b) => b.replace(/<[^>]*>/g, '')), ['← 뒤로'])
    return html.replace(bar, '')
  }

  it('화면 어디에도 "중복 확인" 글자와 field-row 묶음이 없다', async () => {
    const html = await render()
    assert.doesNotMatch(html, /중복 확인/)
    assert.doesNotMatch(html, /field-row/)
  })

  // SCRUM-136: 시안의 "글자 보기"를 넣어 버튼이 하나 늘었다. 제출 버튼은 그대로 하나다.
  it('버튼은 비밀번호 "글자 보기"와 가입하기(submit) 둘이다. 문서 불일치 때만 보이는 새로고침은 이 상태에 없다', async () => {
    const html = body(await render())
    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []
    assert.equal(buttons.length, 2, buttons.join('\n'))
    assert.match(buttons[0], /type="button"[^>]*aria-controls="signup-password"[^>]*aria-pressed="false"[\s\S]*글자 보기/)
    assert.match(buttons[1], /type="submit"/)
    assert.match(buttons[1], /가입하기/)
  })

  it('"글자 보기"를 누르면 글자가 보이고, 제출할 때는 다시 가린다', async () => {
    const html = await render()
    assert.match(html, /<input id="signup-password"[^>]*type="password" name="password" autocomplete="new-password"/)
    const source = readFileSync(new URL('../src/views/auth/SignupView.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    assert.match(source, /:type="showPassword \? 'text' : 'password'"/)
    assert.match(source, /@click="showPassword = !showPassword"/)
  })

  it('가입을 누르면 보이던 비밀번호를 다시 가린다', withScreen(async ({ screen, fill }) => {
    await fill({ password: 'x' })
    screen.showPassword = true
    await screen.onSubmit()
    assert.equal(screen.showPassword, false)
  }))

  it('입력칸은 비밀번호 칸과 같은 구조다: 한 field 안에 label·input·메시지 줄(aria-live)이 차례로 있다', async () => {
    const html = await render()
    for (const id of ['email', 'nickname', 'password']) {
      const field = html.match(new RegExp(`<div class="field"><label for="signup-${id}">[\\s\\S]*?</div>`))?.[0]
      assert.ok(field, id)
      const row = id === 'password' ? '<div class="input-row">' : ''
      assert.match(field, new RegExp(`<label for="signup-${id}">[^<]*</label>${row}<input id="signup-${id}"[^>]*class="input"`), id)
    }
    // 메시지 줄은 항상 남는다(레이아웃이 밀리지 않음)와 읽어 주기(aria-live)
    assert.match(html, /<p id="signup-email-msg" class="field-message field-message--slot" aria-live="polite">/)
    assert.match(html, /<p id="signup-nickname-msg" class="field-message field-message--slot" aria-live="polite">/)
  })

  it('입력칸은 입력 순서(이메일 → 닉네임 → 비밀번호) 뒤에 약관 체크박스가 오고 그 뒤에 가입하기가 온다. 양수 tabindex는 없다', async () => {
    const html = body(await render())
    const focusables = [...html.matchAll(/<(input|button|a)\b([^>]*)>/g)]
      .map(([, tag, attrs]) => ({ tag, id: /id="([^"]*)"/.exec(attrs)?.[1] ?? /type="([^"]*)"/.exec(attrs)?.[1] ?? /name="([^"]*)"/.exec(attrs)?.[1] }))
      .map((item) => item.id)
    assert.deepEqual(focusables.slice(0, 3), ['signup-email', 'signup-nickname', 'signup-password'])
    assert.ok(focusables.indexOf('submit') > focusables.indexOf('signup-password'))
    assert.ok(!tags(html, 'input').some((t) => /tabindex="[1-9]/.test(t)))
  })

  it('blur 때 확인한다: 두 입력칸이 blur로 같은 확인 함수를 부르고, 메시지는 aria-describedby로 이어진다', () => {
    const source = readFileSync(new URL('../src/views/auth/SignupView.vue', import.meta.url), 'utf8')
    assert.match(source, /id="signup-email"[\s\S]*?:aria-describedby="describedBy\('signup-email-msg', emailMessage\)"[\s\S]*?@blur="checkEmail"/)
    assert.match(source, /id="signup-nickname"[\s\S]*?signup-nickname-hint\$\{nicknameMessage \? ' signup-nickname-msg' : ''\}[\s\S]*?@blur="checkNickname"/)
    assert.doesNotMatch(source, /@click="check(Email|Nickname)"/)
  })
})

describe('가입 화면: 입력칸을 벗어나면(blur) 확인한다', () => {
  it('이메일: 사용할 수 있으면 안내하고 aria-describedby가 메시지를 가리킨다', withScreen(async ({ screen, fill }) => {
    await fill()
    assert.equal(screen.emailMessage, null)
    screen.checkEmail()
    assert.equal(screen.emailMessage.text, '확인 중…')
    await screen.emailCheck.check('new@example.test')
    assert.deepEqual(screen.emailMessage, { tone: 'ok', text: '사용할 수 있는 이메일입니다.' })
    assert.equal(screen.describedBy('signup-email-msg', screen.emailMessage), 'signup-email-msg')
    assert.deepEqual(calls.email, ['new@example.test'])
  }))

  it('이메일: 이미 사용 중이면 오류로 안내한다', withScreen(async ({ screen, fill }) => {
    stub.checkEmail = async (value) => (calls.email.push(value), DUPLICATED)
    await fill()
    screen.checkEmail()
    await screen.emailCheck.check('new@example.test')
    assert.deepEqual(screen.emailMessage, { tone: 'error', text: '이미 사용 중인 이메일입니다.' })
  }))

  it('닉네임: 사용 가능·이미 사용 중 안내', withScreen(async ({ screen, fill }) => {
    await fill()
    screen.checkNickname()
    await screen.nicknameCheck.check('새농부')
    assert.deepEqual(screen.nicknameMessage, { tone: 'ok', text: '사용할 수 있는 닉네임입니다.' })
    stub.checkNickname = async () => DUPLICATED
    await fill({ nickname: '쓰는농부' })
    screen.checkNickname()
    await screen.nicknameCheck.check('쓰는농부')
    assert.deepEqual(screen.nicknameMessage, { tone: 'error', text: '이미 사용 중인 닉네임입니다.' })
  }))

  it('형식이 틀린 값은 서버에 묻지 않고 형식 안내만 보인다', withScreen(async ({ screen, fill }) => {
    await fill({ email: 'not-an-email', nickname: '가' })
    screen.checkEmail()
    screen.checkNickname()
    assert.deepEqual([calls.email, calls.nickname], [[], []])
    assert.equal(screen.emailMessage.tone, 'error')
    assert.equal(screen.nicknameMessage.tone, 'error')
  }))

  it('입력이 바뀌면 이전 결과가 사라진다(무효화)', withScreen(async ({ screen, fill }) => {
    await fill()
    screen.checkEmail()
    await screen.emailCheck.check('new@example.test')
    assert.equal(screen.emailMessage.tone, 'ok')
    screen.form.email = 'other@example.test'
    await Promise.resolve()
    assert.equal(screen.emailMessage, null)
    assert.equal(screen.emailCheck.isAvailableFor('new@example.test'), false)
  }))

  it('확인 실패 안내는 버튼 없이 다시 확인하는 방법(가입하기)을 말하고, 429도 같다', withScreen(async ({ screen, fill }) => {
    stub.checkEmail = async () => {
      throw await apiError({ kind: 'network' })
    }
    await fill()
    screen.checkEmail()
    await screen.emailCheck.check('new@example.test').catch(() => {})
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(screen.emailMessage, { tone: 'error', text: "이메일을 확인하지 못했습니다. '가입하기'를 누르면 다시 확인합니다." })

    stub.checkNickname = async () => {
      throw await apiError({ kind: 'http', status: 429, code: 'TOO_MANY_REQUESTS' })
    }
    screen.checkNickname()
    await new Promise((r) => setTimeout(r, 0))
    assert.deepEqual(screen.nicknameMessage, { tone: 'error', text: "요청이 너무 많습니다. 잠시 뒤 '가입하기'를 누르면 다시 확인합니다." })
  }))
})

describe('가입 화면: 다른 항목에 오류가 있어도 안내가 약속한 재확인을 한다', () => {
  const failOnce = (kind = 'email') => {
    let failing = true
    const fail = (list) => async (value) => {
      list.push(value)
      if (failing) throw await apiError({ kind: 'network' })
      return AVAILABLE
    }
    stub.checkEmail = fail(calls.email)
    stub.checkNickname = fail(calls.nickname)
    return { recover: () => (failing = false) }
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it('확인 실패 상태 + 비밀번호 오류: 가입하기가 재확인을 보내고 가입은 보내지 않으며, 성공하면 포커스는 비밀번호로 간다', withScreen(async ({ screen, fill, focusLog }) => {
    const { recover } = failOnce()
    await fill({ password: 'x' })
    screen.checkEmail()
    screen.checkNickname()
    await settle()
    assert.equal(screen.emailMessage.tone, 'error')
    assert.deepEqual([calls.email.length, calls.nickname.length], [1, 1])

    recover()
    await screen.onSubmit()
    assert.deepEqual([calls.email.length, calls.nickname.length], [2, 2], '재확인 요청이 간다')
    assert.equal(calls.signup.length, 0, '가입 요청은 가지 않는다')
    assert.equal(screen.submitting, false)
    assert.equal(screen.emailMessage.tone, 'ok')
    assert.equal(screen.nicknameMessage.tone, 'ok')
    assert.equal(focusLog.length, 1)
    assert.deepEqual(focusLog[0].invalid, ['password'], '재확인 결과가 나온 뒤, 실제로 막은 항목만 오류로 남는다')
    assert.equal(focusLog[0].emailRequests, 2, '포커스는 재확인이 끝난 뒤 옮긴다')
  }))

  it('재확인이 다시 실패하면 안내가 유지되고 가입은 가지 않으며, 포커스는 첫 오류인 이메일로 간다', withScreen(async ({ screen, fill, focusLog }) => {
    failOnce()
    await fill({ password: 'x' })
    await screen.onSubmit()
    assert.equal(calls.email.length, 1)
    assert.equal(calls.signup.length, 0)
    assert.equal(screen.submitting, false)
    assert.match(screen.emailMessage.text, /'가입하기'를 누르면 다시 확인합니다\./)
    assert.deepEqual(focusLog[0].invalid, ['email', 'nickname', 'password'])
    await screen.onSubmit()
    assert.equal(calls.email.length, 2, '다시 누르면 또 확인한다')
  }))

  it('재확인을 기다리는 동안 제출은 잠기고 중복 제출은 요청을 늘리지 않는다', withScreen(async ({ screen, fill }) => {
    let release
    stub.checkEmail = (value) => (calls.email.push(value), new Promise((r) => (release = () => r(AVAILABLE))))
    await fill({ password: 'x' })
    const first = screen.onSubmit()
    assert.equal(screen.submitting, true)
    await screen.onSubmit()
    assert.deepEqual([calls.email.length, calls.nickname.length], [1, 1])
    release()
    await first
    assert.equal(screen.submitting, false)
    assert.equal(calls.signup.length, 0)
  }))

  it('형식이 틀린 이메일·닉네임은 다른 항목 오류가 있어도 확인 요청을 보내지 않고, 맞는 쪽만 확인한다', withScreen(async ({ screen, fill }) => {
    await fill({ email: 'not-an-email', nickname: '가', password: 'x' })
    await screen.onSubmit()
    assert.deepEqual([calls.email, calls.nickname, calls.signup], [[], [], []])

    await fill({ email: 'ok@example.test', nickname: '가' })
    await screen.onSubmit()
    assert.deepEqual([calls.email, calls.nickname], [['ok@example.test'], []])
  }))

  it('이미 확인된 값(사용 가능·사용 불가)은 다른 항목 오류로 제출해도 다시 묻지 않는다', withScreen(async ({ screen, fill, focusLog }) => {
    stub.checkNickname = async (value) => (calls.nickname.push(value), DUPLICATED)
    await fill({ password: 'x' })
    await screen.onSubmit()
    assert.deepEqual([calls.email.length, calls.nickname.length], [1, 1])
    await screen.onSubmit()
    assert.deepEqual([calls.email.length, calls.nickname.length], [1, 1])
    assert.equal(calls.signup.length, 0)
    assert.deepEqual(focusLog.at(-1).invalid, ['nickname', 'password'])
  }))
})

describe('가입 화면: 확인하지 않고 제출해도 빠지지 않는다', () => {
  it('확인 없이 가입하기를 누르면 두 값을 제출 전에 확인한 뒤 가입한다', withScreen(async ({ screen, fill, router }) => {
    await fill()
    await screen.onSubmit()
    assert.deepEqual(calls.email, ['new@example.test'])
    assert.deepEqual(calls.nickname, ['새농부'])
    assert.equal(calls.signup.length, 1)
    assert.equal(router.currentRoute.value.path, '/login')
  }))

  it('제출 전 확인에서 이미 사용 중이면 가입 요청을 보내지 않고 안내한다', withScreen(async ({ screen, fill }) => {
    stub.checkEmail = async (value) => (calls.email.push(value), DUPLICATED)
    await fill()
    await screen.onSubmit()
    assert.equal(calls.signup.length, 0)
    assert.equal(screen.emailMessage.text, '이미 사용 중인 이메일입니다.')
    assert.equal(screen.formError, '이메일과 닉네임 확인 결과를 확인해 주세요.')
  }))

  it('서버가 가입 때 EMAIL_DUPLICATED·NICKNAME_DUPLICATED를 돌려주면 해당 입력칸 오류로 보이고 사용 가능 표시는 남지 않는다', withScreen(async ({ screen, fill }) => {
    stub.signup = async () => {
      throw await apiError({ kind: 'http', status: 409, code: 'EMAIL_DUPLICATED' })
    }
    await fill()
    await screen.onSubmit()
    assert.deepEqual(screen.emailMessage, { tone: 'error', text: '이미 가입된 이메일입니다.' })
    assert.equal(screen.nicknameMessage.tone, 'ok')
    assert.equal(screen.emailCheck.isAvailableFor('new@example.test'), false)

    stub.signup = async () => {
      throw await apiError({ kind: 'http', status: 409, code: 'NICKNAME_DUPLICATED' })
    }
    await fill({ email: 'second@example.test' })
    await screen.onSubmit()
    assert.deepEqual(screen.nicknameMessage, { tone: 'error', text: '이미 사용 중인 닉네임입니다.' })
    assert.equal(screen.nicknameCheck.isAvailableFor('새농부'), false)
  }))

  it('확인에 실패한 상태에서 가입하기를 누르면 실제로 다시 확인하고, 성공하면 가입한다 (안내 문구가 말하는 방법)', withScreen(async ({ screen, fill, router }) => {
    let failing = true
    stub.checkEmail = async (value) => {
      calls.email.push(value)
      if (failing) throw await apiError({ kind: 'network' })
      return AVAILABLE
    }
    await fill()
    screen.checkEmail()
    await new Promise((r) => setTimeout(r, 0))
    assert.match(screen.emailMessage.text, /확인하지 못했습니다\. '가입하기'를 누르면 다시 확인합니다\./)
    assert.equal(calls.email.length, 1)

    failing = false
    await screen.onSubmit()
    assert.equal(calls.email.length, 2, '실패 상태에서도 제출은 같은 값을 다시 묻는다')
    assert.equal(calls.signup.length, 1)
    assert.equal(router.currentRoute.value.path, '/login')
  }))

  it('실패 상태에서 제출했는데 또 실패하면 가입하지 않고 안내를 유지한다(다시 누를 수 있다)', withScreen(async ({ screen, fill }) => {
    stub.checkEmail = async (value) => {
      calls.email.push(value)
      throw await apiError({ kind: 'http', status: 429, code: 'TOO_MANY_REQUESTS' })
    }
    await fill()
    await screen.onSubmit()
    assert.equal(calls.signup.length, 0)
    assert.equal(screen.submitting, false)
    assert.match(screen.emailMessage.text, /^요청이 너무 많습니다\. 잠시 뒤 '가입하기'를 누르면 다시 확인합니다\.$/)
    await screen.onSubmit()
    assert.equal(calls.email.length, 2, '두 번째 제출도 다시 확인한다')
  }))
})

describe('가입 화면: 실제로 그려진 입력칸의 blur로 확인이 시작된다', () => {
  // 템플릿을 클라이언트 렌더 함수로 컴파일해(SFC의 setup과 함께) 기록용 렌더러에 그린다. 실제 브라우저·DOM이 아니다.
  async function mountRendered() {
    const [{ createRenderer }, Vue, { compile }, { parse }, { default: View }] = await Promise.all([
      import('vue'),
      import('vue'),
      import('@vue/compiler-dom'),
      import('@vue/compiler-sfc'),
      vite.ssrLoadModule(SIGNUP),
    ])
    const source = readFileSync(new URL('../src/views/auth/SignupView.vue', import.meta.url), 'utf8')
    const { code } = compile(parse(source).descriptor.template.content, { mode: 'function', hoistStatic: false })
    const compiled = new Function('Vue', code)(Vue)
    // <script setup>의 바인딩은 인스턴스 프록시로 바로 읽히지 않으므로, with(_ctx)가 setupState를 직접 보게 한다
    const render = (ctx, cache) => {
      const state = ctx.$.setupState
      return compiled(new Proxy({}, { has: (_, key) => typeof key === 'string' && key in state, get: (_, key) => state[key] }), cache)
    }
    const router = await newRouter()
    // v-model(vModelText)이 포커스 중인 칸을 알아보려고 쓰는 전역. 이 테스트 안에서만 둔다
    globalThis.Document = class { activeElement = null }
    globalThis.ShadowRoot = class {}
    globalThis.document = { querySelector: () => null }
    const node = (tag) => ({ tag, props: {}, children: [], parent: null, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn }, removeEventListener() {}, getRootNode: () => new globalThis.Document() })
    const ops = {
      ...nodeOps,
      createElement: node,
      createText: (text) => ({ text, props: {}, children: [] }),
      insert: (child, parent) => ((child.parent = parent), parent.children.push?.(child)),
      patchProp: (el, key, _prev, next) => (el.props[key] = next),
      setElementText: (el, text) => (el.text = text),
    }
    const app = createRenderer(ops).createApp({ ...View, ssrRender: undefined, render })
    app.config.warnHandler = noop
    const errors = []
    app.config.errorHandler = (error) => errors.push(error)
    app.use(router)
    app.provide(Symbol.for('v-scx'), {})
    const rootEl = node('root')
    const vm = app.mount(rootEl)
    const all = []
    ;(function walk(n) {
      all.push(n)
      n.children?.forEach(walk)
    })(rootEl)
    return { vm, screen: vm.$.setupState, byId: (id) => all.find((n) => n.props?.id === id), errors, unmount: () => app.unmount() }
  }

  it('이메일·닉네임 입력칸의 blur가 확인 요청을 보내고, 형식이 틀리면 보내지 않는다', async () => {
    const view = await mountRendered()
    try {
      const email = view.byId('signup-email')
      const nickname = view.byId('signup-nickname')
      assert.ok(email && nickname, '입력칸이 렌더됐다')
      assert.equal(typeof email.props.onBlur, 'function')
      Object.assign(view.screen.form, { email: 'not-an-email', nickname: '가' })
      await nextTick()
      email.props.onBlur()
      nickname.props.onBlur()
      assert.deepEqual([calls.email, calls.nickname], [[], []])

      Object.assign(view.screen.form, { email: 'blur@example.test', nickname: '블러농부' })
      await nextTick()
      email.props.onBlur()
      nickname.props.onBlur()
      await new Promise((r) => setTimeout(r, 0))
      assert.deepEqual([calls.email, calls.nickname], [['blur@example.test'], ['블러농부']])
      assert.equal(view.screen.emailMessage.tone, 'ok')
      assert.deepEqual(view.errors, [])
    } finally {
      view.unmount()
      delete globalThis.Document
      delete globalThis.ShadowRoot
    }
  })
})
