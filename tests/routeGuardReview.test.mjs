import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { goAfterEmailLogin, goAfterSocialLogin } from '../src/auth/loginFlow.js'
import { LOGIN_REDIRECT_KEY, clearLoginRedirect, clearLoginRedirectWhenSessionEnds, saveLoginRedirect, takeLoginRedirect } from '../src/auth/loginRedirect.js'
import { describePasswordResult } from '../src/auth/passwordChange.js'
import { createGuardedWithdraw, createPendingTracker, navigateAfterPasswordResult } from '../src/auth/resultFlow.js'
import { installAuthGuard, safeRedirectTarget } from '../src/auth/routeGuard.js'
import { createWithdrawalCompletion } from '../src/features/profile/withdrawal.js'
import { hasUnsavedPostInput } from '../src/features/posts/draftInput.js'
import { createBrowser, createChannelHub, createLockManager, createMemoryStorage, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-90 PR 검토 지적 1~7: 실제 vue-router(memory history) + 실제 session.js(개발용 인증 mock HTTP)로 실행한다.
 * 화면(SFC)은 그리지 않는다. 화면이 부르는 함수(loginFlow·resultFlow·draftInput)를 그대로 실행하고, SFC 배선은 loginRedirectView.test.mjs가 소스로 확인한다.
 */
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const blank = { render: () => null }
const routeTable = (overrides = {}) => [
  { path: '/', name: 'home', component: blank, meta: { title: '홈' } },
  { path: '/login', name: 'login', component: overrides.login ?? blank, meta: { title: '로그인', guestOnly: true } },
  { path: '/signup', name: 'signup', component: blank, meta: { title: '회원가입', guestOnly: true } },
  { path: '/auth/oauth/callback', name: 'oauth-callback', component: blank },
  { path: '/board', name: 'board', component: blank },
  { path: '/board/posts/:postId', name: 'post-detail', component: blank },
  { path: '/board/new', name: 'post-new', component: blank, meta: { requiresAuth: true } },
  { path: '/profile', name: 'profile', component: blank, meta: { requiresAuth: true } },
  { path: '/profile/password', name: 'profile-password', component: blank, meta: { requiresAuth: true } },
  { path: '/profile/withdrawal', name: 'profile-withdrawal', component: blank, meta: { requiresAuth: true } },
  { path: '/notifications', name: 'notifications', component: blank, meta: { requiresAuth: true } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: blank },
]

let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

function openBrowser() {
  const browser = createBrowser(server.origin)
  const hub = createChannelHub()
  const locks = createLockManager()
  return { browser, tab: (options) => createTab(browser, { hub, locks, ...options }) }
}

function mountTab(tab, { unsaved = () => false, pending = () => false, routes = routeTable(), waits } = {}) {
  const memory = createMemoryHistory()
  const ops = [] // 이력에 실제로 일어난 일: push(새 항목)·replace(현재 항목 바꿈)
  for (const op of ['push', 'replace']) {
    const original = memory[op].bind(memory)
    memory[op] = (to, ...rest) => (ops.push(`${op} ${to}`), original(to, ...rest))
  }
  const router = createRouter({ history: memory, routes })
  const visits = []
  router.afterEach((to, from, failure) => {
    if (!failure) visits.push(to.fullPath)
  })
  const stop = installAuthGuard(router, { session: tab.session, hasUnsavedInput: unsaved, hasPendingResult: pending, onWaitChange: waits })
  return { router, visits, ops, stop, tab }
}

const path = (app) => app.router.currentRoute.value.fullPath
async function settle(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
  await delay(20)
}
/** 로그인한 탭 a(+같은 브라우저의 다른 탭 b)에서 보호된 주소를 연 상태 */
async function onProtected(target, options) {
  const browser = openBrowser()
  const a = browser.tab()
  const b = browser.tab()
  await a.session.login(credentials)
  await settle(a, b)
  await b.session.initialize()
  const app = mountTab(a, options)
  await app.router.push(target)
  assert.equal(path(app), target)
  return { ...browser, a, b, app }
}
const postForm = (extra = {}) => ({ saved: false, isEdit: false, original: null, form: { title: '쓰던 글', content: '', category: '', itemId: null }, attachments: null, ...extra })

describe('SCRUM-166: 주소로 미리 고른 품목', () => {
  const empty = { title: '', content: '', category: '' }
  it('미리 고른 품목 그대로면 입력이 아니고, 다른 품목을 고르거나 다른 입력이 있으면 입력이다', () => {
    assert.equal(hasUnsavedPostInput(postForm({ form: { ...empty, itemId: 3 }, presetItemId: 3 })), false)
    assert.equal(hasUnsavedPostInput(postForm({ form: { ...empty, itemId: 4 }, presetItemId: 3 })), true)
    assert.equal(hasUnsavedPostInput(postForm({ form: { ...empty, itemId: 3, title: 'a' }, presetItemId: 3 })), true)
    assert.equal(hasUnsavedPostInput(postForm({ form: { ...empty, itemId: 3 } })), true, '미리 고른 값이 없으면 기존 규칙')
  })
})

describe('지적 1: 글 등록(제출) 중 세션이 끝나도 쓴 글을 지킨다', () => {
  it('제출 중 입력은 "입력 있음"이다. 저장이 끝난 뒤(saved)만 "입력 없음"', () => {
    assert.equal(hasUnsavedPostInput(postForm()), true)
    assert.equal(hasUnsavedPostInput(postForm({ saved: true })), false)
    assert.equal(hasUnsavedPostInput(postForm({ form: { title: '', content: '', category: '', itemId: null } })), false)
    // 수정: 원문과 다를 때만
    const original = { category: 'QUESTION', item: null, title: 'a', content: 'b', images: [] }
    const same = { category: 'QUESTION', itemId: null, title: 'a', content: 'b' }
    assert.equal(hasUnsavedPostInput(postForm({ isEdit: true, original, form: same, attachments: { imageIds: () => [] } })), false)
    assert.equal(hasUnsavedPostInput(postForm({ isEdit: true, original, form: { ...same, title: 'a2' }, attachments: { imageIds: () => [] } })), true)
  })

  it('등록 요청이 거절되기 전에 세션 종료가 먼저 알려져도 /board/new에 남고, 요청은 401로 끝난다', async () => {
    const state = postForm()
    const { a, app } = await onProtected('/board/new', { unsaved: () => hasUnsavedPostInput(state) })
    server.control('revoke-all') // 만료 → 이 탭의 등록 요청이 401
    let sessionEndedBeforeRejection = false
    const submit = a.api.get('/members/me').catch((error) => {
      sessionEndedBeforeRejection = a.session.getState().status === 'anonymous'
      return error
    })
    const error = await submit
    await settle(a)
    assert.equal(error.status, 401)
    assert.equal(sessionEndedBeforeRejection, true, '세션 종료가 요청 거절보다 먼저 알려졌다')
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(path(app), '/board/new', '폼과 입력이 있는 화면에서 로그인으로 옮기지 않았다')
    assert.ok(!app.visits.some((v) => v.startsWith('/login')))
  })

  it('저장이 끝난 뒤(saved) 세션이 끝나면 입력이 없으므로 로그인으로 옮긴다', async () => {
    const state = postForm({ saved: true })
    const { b, app } = await onProtected('/board/new', { unsaved: () => hasUnsavedPostInput(state) })
    await b.session.logout()
    await settle(app.tab, b)
    assert.equal(app.router.currentRoute.value.path, '/login')
  })

  it('다른 탭(같은 브라우저)에서 다시 로그인하면 이 탭이 로그인 상태가 되어 같은 화면에서 다시 등록할 수 있다', async () => {
    const state = postForm()
    const { a, b, app } = await onProtected('/board/new', { unsaved: () => hasUnsavedPostInput(state) })
    server.control('revoke-all')
    await a.api.get('/members/me').catch(() => {})
    await settle(a)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(path(app), '/board/new')
    await b.session.login(credentials) // 안내의 "새 창에서 로그인"
    await settle(a, b)
    assert.equal(a.session.getState().status, 'authenticated', '비로그인 탭이 다른 탭의 새 로그인을 이어받는다')
    assert.equal(path(app), '/board/new')
    const retried = await a.api.get('/members/me') // 같은 화면에서 다시 등록(여기서는 보호 요청)
    assert.ok(retried)
  })
})

describe('지적 2: 첫 로딩으로 /login·/signup에 들어온 경우', () => {
  async function otherTabCookie(browserTab) {
    const other = openBrowser()
    await other.tab().session.login(credentials)
    for (const [name, value] of other.browser.cookies) browserTab.browser.cookies.set(name, value)
  }

  it('로그인 화면은 복원을 기다리지 않고 먼저 그려지고, 복원이 로그인으로 끝나면 redirect(없으면 홈)로 옮긴다', async () => {
    for (const [entry, expected] of [
      ['/login', '/'],
      ['/signup', '/'],
      ['/login?redirect=%2Fnotifications', '/notifications'],
      ['/signup?redirect=%2Fprofile%3Ftab%3Dposts%23top', '/profile?tab=posts#top'],
      ['/login?redirect=//evil.example', '/'],
    ]) {
      const b = openBrowser()
      await otherTabCookie(b)
      const app = mountTab(b.tab())
      await app.router.push(entry)
      assert.equal(app.router.currentRoute.value.path, entry.split('?')[0], `${entry}: 기다리지 않고 먼저 그려졌다`)
      assert.equal(app.tab.session.getState().status, 'initializing')
      await app.tab.session.initialize()
      await delay(20)
      assert.equal(app.tab.session.getState().status, 'authenticated')
      assert.equal(path(app), expected, entry)
      assert.ok(app.ops.every((op) => op.startsWith('replace ')), `첫 진입이라 이력 항목을 새로 쌓지 않는다: ${app.ops.join(' | ')}`)
      await settleAuthHarness()
    }
  })

  it('복원이 비로그인으로 끝나면 로그인 화면이 그대로다', async () => {
    const app = mountTab(openBrowser().tab())
    await app.router.push('/login?redirect=%2Fnotifications')
    await app.tab.session.initialize()
    await delay(20)
    assert.equal(path(app), '/login?redirect=%2Fnotifications')
  })

  it('가입 폼에 입력 중이던 내용이 있으면 옮기지 않는다', async () => {
    const b = openBrowser()
    await otherTabCookie(b)
    let typed = false
    const app = mountTab(b.tab(), { unsaved: () => typed })
    await app.router.push('/signup')
    typed = true
    await app.tab.session.initialize()
    await delay(20)
    assert.equal(app.tab.session.getState().status, 'authenticated')
    assert.equal(path(app), '/signup')
  })

  it('화면(지연 로딩)이 열리는 동안 복원이 끝나도 도착한 뒤 옮긴다', async () => {
    const b = openBrowser()
    await otherTabCookie(b)
    const lazyLogin = () => new Promise((resolve) => setTimeout(() => resolve(blank), 60))
    const app = mountTab(b.tab(), { routes: routeTable({ login: lazyLogin }) })
    const navigation = app.router.push('/login')
    await app.tab.session.initialize() // 화면 로딩 중에 복원이 끝난다
    await navigation
    await delay(20)
    assert.equal(path(app), '/')
  })

  it('세션 안내가 있으면(비밀번호 변경 뒤 재로그인 등) 로그인 화면에 머문다', async () => {
    const { a, app } = await onProtected('/profile/password', { pending: () => true })
    server.control('password-reauth')
    await a.session.changePassword({ currentPassword: credentials.password, newPassword: 'mock-pass-9999' })
    await settle(a)
    assert.equal(a.session.getState().notice.cause, 'password-changed')
    await app.router.replace({ name: 'login' })
    assert.equal(path(app), '/login')
  })
})

/** 화면(PasswordChangeView.onSubmit)과 같은 순서: 요청 중 표시 → 결과 → 결과 뒤 이동 → 표시 해제 */
async function runPasswordScreen(controls, { password = credentials.password } = {}) {
  const tracker = createPendingTracker()
  const { a, b, app } = await onProtected('/profile/password', { pending: tracker.isPending })
  for (const control of controls) server.control(control)
  app.ops.length = 0
  let result
  let view
  let moved
  const duringRequest = []
  const stop = a.session.subscribe(() => duringRequest.push(path(app))) // 세션이 바뀌는 순간마다 화면이 어디에 있었는지
  await tracker.track(async () => {
    result = await a.session.changePassword({ currentPassword: password, newPassword: 'mock-pass-9999' })
    view = describePasswordResult(result)
    moved = await navigateAfterPasswordResult(app.router, result, view, a.session.getState())
  })
  stop()
  await settle(a, b)
  return { a, app, result, view, moved, duringRequest, state: a.session.getState() }
}
const loginPushes = (app) => app.ops.filter((op) => op.startsWith('push '))

describe('지적 3: 비밀번호 변경 — 결과 처리 중에는 가드가 끼어들지 않고, 결과별로 한 번만 옮긴다', () => {
  const table = [
    // [이름, 서버 제어, 결과, 이동, 마지막 주소, 세션]
    ['변경됨', [], 'changed', 'stay', '/profile/password', 'authenticated'],
    ['변경 확정 + 재로그인 필요(이 탭)', ['password-reauth'], 'reauth-required', 'login', '/login', 'anonymous'],
    ['응답 유실(결과 불명)', ['password-lost'], 'uncertain', 'login', '/login?redirect=/profile/password', 'anonymous'],
    ['결과 불명 503(변경 안 됨)', ['password-unknown'], 'outcome-unknown', 'stay', '/profile/password', 'authenticated'],
    ['일시 장애 503', ['password-503'], 'unavailable', 'stay', '/profile/password', 'authenticated'],
    ['세션이 이미 거절됨(401)', ['revoke-all'], 'unauthorized', 'left', '/login?redirect=/profile/password', 'anonymous'],
    ['만료 + 재발급 거절', ['revoke-all', 'expire-access'], 'unauthorized', 'left', '/login?redirect=/profile/password', 'anonymous'],
  ]
  for (const [name, controls, outcome, moved, finalPath, status] of table) {
    it(`${name}: 결과 ${outcome} → ${finalPath}`, async () => {
      const run = await runPasswordScreen(controls)
      assert.equal(run.result.outcome, outcome)
      assert.equal(run.moved, moved)
      assert.equal(path(run.app), finalPath)
      assert.equal(run.state.status, status)
      // 세션이 끝나는 순간(구독 알림)에는 화면이 아직 이 화면이었다: 가드가 먼저 옮기지 않았다
      assert.ok(run.duringRequest.every((p) => p === '/profile/password'), `세션 변화 시점의 위치: ${run.duringRequest.join(' | ')}`)
      // 이력: 로그인으로 가는 이동은 이력 항목 하나를 바꿀 뿐 새로 쌓지 않는다. 한 번만 이동한다.
      assert.equal(loginPushes(run.app).length, 0)
      assert.equal(run.app.ops.length, moved === 'stay' ? 0 : 1, run.app.ops.join(' | '))
    })
  }

  it('대조군: 요청 중 표시가 없으면 가드가 결과 처리보다 먼저 옮긴다(표시가 있을 때만 끼어들지 않는다)', async () => {
    const { a, app } = await onProtected('/profile/password', { pending: () => false })
    server.control('revoke-all')
    await a.session.changePassword({ currentPassword: credentials.password, newPassword: 'mock-pass-9999' })
    await settle(a)
    assert.equal(path(app), '/login?redirect=/profile/password')
  })

  it('결과 처리 뒤 로그인으로 간 경우 뒤로 가기는 비밀번호 화면으로도 로그인으로도 맴돌지 않는다', async () => {
    const run = await runPasswordScreen(['password-lost'])
    const before = path(run.app)
    run.app.router.back()
    await delay(20)
    assert.equal(path(run.app), before, '첫 진입 이력이 로그인 하나뿐이다')
  })
})

describe('지적 3: 회원 탈퇴 — 요청 중 세션이 끝나도 가드가 끼어들지 않고, 결과별로 한 번만 옮긴다', () => {
  async function runWithdrawalScreen(controls, { password = credentials.password } = {}) {
    const tracker = createPendingTracker()
    const { a, b, app } = await onProtected('/profile/withdrawal', { pending: tracker.isPending })
    for (const control of controls) server.control(control)
    app.ops.length = 0
    let finished = 0
    const completion = createWithdrawalCompletion({
      session: a.session,
      onFinished() {
        finished += 1
        app.router.replace({ name: 'home' })
      },
    })
    const withdraw = createGuardedWithdraw({ completion, router: app.router, getState: () => a.session.getState(), tracker })
    const duringRequest = []
    const stop = a.session.subscribe(() => duringRequest.push(path(app)))
    const result = await withdraw({ password })
    await settle(a, b)
    stop()
    completion.dispose()
    return { a, app, result, finished, duringRequest, state: a.session.getState() }
  }
  const table = [
    ['탈퇴 완료(204)', [], null, 'withdrawn', '/', 'anonymous', 1],
    ['요청 대기 중 세션 거절(401)', ['revoke-all'], null, 'unauthorized', '/login?redirect=/profile/withdrawal', 'anonymous', 0],
    ['응답 유실(결과 불명)', ['withdrawal-lost'], null, 'uncertain', '/profile/withdrawal', 'authenticated', 0],
    ['일시 장애 503', ['withdrawal-503'], null, 'unavailable', '/profile/withdrawal', 'authenticated', 0],
    ['요청이 너무 많음(429)', ['withdrawal-429'], null, 'rejected', '/profile/withdrawal', 'authenticated', 0],
    ['소셜 전용 계정(재인증 필요)', ['withdrawal-reauth'], null, 'rejected', '/profile/withdrawal', 'authenticated', 0],
    ['현재 비밀번호가 틀림', [], 'wrong-password-1', 'rejected', '/profile/withdrawal', 'authenticated', 0],
  ]
  for (const [name, controls, password, outcome, finalPath, status, finished] of table) {
    it(`${name}: 결과 ${outcome} → ${finalPath}`, async () => {
      const run = await runWithdrawalScreen(controls, password ? { password } : {})
      assert.equal(run.result.outcome, outcome)
      assert.equal(path(run.app), finalPath)
      assert.equal(run.state.status, status)
      assert.equal(run.finished, finished)
      assert.ok(run.duringRequest.every((p) => p === '/profile/withdrawal'), `세션 변화 시점의 위치: ${run.duringRequest.join(' | ')}`)
      assert.equal(loginPushes(run.app).length, 0)
      assert.ok(run.app.ops.length <= 1, run.app.ops.join(' | '))
    })
  }
})

describe('지적 4: 소셜 로그인용으로 저장한 복귀 주소가 묵어서 쓰이지 않는다', () => {
  const STORED = '/profile?tab=posts'
  const storedIn = (storage) => storage.getItem(LOGIN_REDIRECT_KEY)

  it('이메일로 로그인하면 지운다: 이어서 소셜 콜백 주소가 열려도 묵은 주소로 가지 않고 홈이다', async () => {
    const storage = createMemoryStorage()
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    await app.router.push('/login')
    saveLoginRedirect(storage, STORED) // 소셜 로그인을 시작했다가 돌아옴
    assert.ok(storedIn(storage))
    await app.tab.session.login(credentials)
    await goAfterEmailLogin(app.router, app.router.currentRoute.value.query, storage)
    assert.equal(storedIn(storage), null)
    await app.router.push('/auth/oauth/callback')
    await goAfterSocialLogin(app.router, storage)
    assert.equal(path(app), '/', '묵은 주소가 쓰이지 않았다')
  })

  it('로그아웃(또는 세션 종료)하면 지운다', async () => {
    const storage = createMemoryStorage()
    const { a } = await onProtected('/profile')
    const stop = clearLoginRedirectWhenSessionEnds(a.session, storage)
    saveLoginRedirect(storage, STORED)
    await a.session.logout()
    await settle(a)
    stop()
    assert.equal(storedIn(storage), null)
  })

  it('로그인 상태가 아닌 채의 저장은 세션 변화 없이 그대로 남는다(소셜 로그인 시작 전후)', async () => {
    const storage = createMemoryStorage()
    const { tab } = openBrowser()
    const t = tab()
    await t.session.initialize()
    const stop = clearLoginRedirectWhenSessionEnds(t.session, storage)
    saveLoginRedirect(storage, STORED)
    await delay(20)
    stop()
    assert.ok(storedIn(storage))
  })

  it('새 소셜 로그인을 시작할 때 이전 값을 지운다(원래 주소가 없거나 안전하지 않으면 새로 저장하지 않는다)', () => {
    const storage = createMemoryStorage()
    saveLoginRedirect(storage, STORED)
    saveLoginRedirect(storage, null) // redirect 없는 로그인 화면에서 시작
    assert.equal(storedIn(storage), null)
    saveLoginRedirect(storage, STORED)
    saveLoginRedirect(storage, '//evil.example')
    assert.equal(storedIn(storage), null)
    saveLoginRedirect(storage, STORED)
    saveLoginRedirect(storage, '/notifications') // 다른 주소로 새로 시작
    assert.equal(takeLoginRedirect(storage), '/notifications')
  })

  it('저장된 주소는 소비하는 순간 지워진다(두 번째 콜백은 홈)', async () => {
    const storage = createMemoryStorage()
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.login(credentials)
    saveLoginRedirect(storage, STORED)
    await goAfterSocialLogin(app.router, storage)
    assert.equal(path(app), STORED)
    assert.equal(storedIn(storage), null)
    await goAfterSocialLogin(app.router, storage)
    assert.equal(path(app), '/')
  })

  it('clearLoginRedirect는 저장소가 없거나 던져도 안전하다', () => {
    clearLoginRedirect(null)
    clearLoginRedirect({ removeItem() { throw new Error('denied') } })
  })
})

describe('지적 5: 이동 중 세션이 끝나면 목적지 기준으로 판단한다', () => {
  async function leaving(from, to, { slow = true } = {}) {
    const browser = openBrowser()
    const a = browser.tab()
    const b = browser.tab()
    await a.session.login(credentials)
    await settle(a, b)
    await b.session.initialize()
    const lazy = () => new Promise((resolve) => setTimeout(() => resolve(blank), slow ? 80 : 0))
    const routes = routeTable().map((route) => (route.path === to.split('?')[0] ? { ...route, component: lazy } : route))
    const app = mountTab(a, { routes })
    await app.router.push(from)
    return { ...browser, a, b, app }
  }

  it('보호된 A에서 공개 B로 가는 중 세션이 끝나도 B로의 이동이 취소되지 않는다', async () => {
    const { a, b, app } = await leaving('/profile', '/board')
    const navigation = app.router.push('/board')
    await delay(10) // 이동 진행 중(화면 로딩 중): currentRoute는 아직 /profile
    assert.equal(path(app), '/profile')
    await b.session.logout() // 다른 탭의 로그아웃 → 이 탭의 세션 종료
    await navigation
    await settle(a, b)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(path(app), '/board')
    assert.ok(!app.visits.some((v) => v.startsWith('/login')))
  })

  it('보호된 A에서 보호된 B로 가는 중 세션이 끝나면 B에 도착한 뒤 로그인으로 보낸다(B가 redirect)', async () => {
    const { a, b, app } = await leaving('/profile', '/notifications')
    const navigation = app.router.push('/notifications')
    await delay(10)
    await b.session.logout()
    await navigation
    await settle(a, b)
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/notifications')
  })

  it('이동 중이 아니면(대조군) 보호된 화면의 세션 종료는 그대로 로그인으로 보낸다', async () => {
    const { a, b, app } = await leaving('/profile', '/board')
    await b.session.logout()
    await settle(a, b)
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/profile')
  })

  it('이동이 끝난 뒤(공개 화면)에는 pending이 남지 않아 다음 보호 화면의 세션 종료는 다시 감시된다', async () => {
    const { a, b, app } = await leaving('/board', '/profile', { slow: false })
    await app.router.push('/profile')
    await b.session.logout()
    await settle(a, b)
    assert.equal(app.router.currentRoute.value.path, '/login')
  })
})

describe('지적 6(a): safeRedirectTarget — 점 구간과 보이지 않는 문자', () => {
  it('점 구간(인코딩·여러 겹 인코딩 포함)은 거부한다', () => {
    for (const value of ['/login/../x', '/login/..', '/a/./b', '/a/..', '/..', '/.', '/a/%2e%2e/b', '/a/%2E/b', '/a/%252e%252e/b', '/a/.%2e/b', '/a/%2e./b', '/a/..%2f..', '/x/../login']) {
      assert.equal(safeRedirectTarget(value), null, value)
    }
  })
  it('점이 들어 있어도 구간이 `.`·`..`이 아니면 허용한다(쿼리·해시 안의 점 포함)', () => {
    for (const value of ['/a..b', '/a.b/c', '/board/posts/3?next=../x', '/board#..', '/profile?tab=posts', '/...', '/a/.hidden', '/a/b.']) {
      assert.equal(safeRedirectTarget(value), value, value)
    }
  })
  it('폭 없는 문자·NBSP·그 밖의 공백류·방향 표시·한글 채움 문자가 든 값은 거부한다', () => {
    const invisible = ['\u200b', '\u200c', '\u200d', '\u2060', '\ufeff', '\u00a0', '\u2002', '\u2003', '\u3000', '\u202e', '\u200e', '\u00ad', '\u180e', '\u3164', '\u115f', '\u2800', '\ue000']
    for (const ch of invisible) {
      for (const value of [`/a${ch}b`, `/profile?x=1${ch}`, `/${ch}`, `/a#h${ch}`]) assert.equal(safeRedirectTarget(value), null, JSON.stringify(value))
    }
  })
  it('평범한 한글·이모지 경로는 그대로 허용한다', () => {
    for (const value of ['/board?q=%EB%B0%B0%ED%8F%AC', '/board?q=배추', '/board?q=🙂']) assert.equal(safeRedirectTarget(value), value, value)
  })
})

describe('지적 6(b): 보호 주소 첫 진입에서 복원을 기다리는 동안 "확인 중" 표시를 켠다', () => {
  it('기다리는 동안 true, 복원이 끝나면(성공·실패 모두) false, 기다리지 않는 이동은 켜지 않는다', async () => {
    const events = []
    const b = openBrowser()
    const app = mountTab(b.tab(), { waits: (waiting) => events.push(waiting) })
    const navigation = app.router.push('/profile')
    await delay(20)
    assert.deepEqual(events, [true], '복원을 기다리는 동안 표시')
    await app.tab.session.initialize() // 쿠키 없음 → 비로그인으로 끝남
    await navigation
    assert.deepEqual(events, [true, false])
    await app.router.push('/board')
    assert.deepEqual(events, [true, false], '공개 화면 이동은 표시를 켜지 않는다')
  })

  it('시간 제한으로 끝나도 표시는 꺼진다', async () => {
    const events = []
    const app = mountTab(openBrowser().tab(), { waits: (waiting) => events.push(waiting) })
    const router = createRouter({ history: createMemoryHistory(), routes: routeTable() })
    installAuthGuard(router, { session: app.tab.session, settleTimeoutMs: 30, onWaitChange: (waiting) => events.push(waiting) })
    await router.push('/profile')
    assert.deepEqual(events, [true, false])
  })
})

describe('이력: 앱 안 링크로 막힌 경우는 직전 이력을 덮어쓰지 않고, 첫 진입·세션 종료는 덮어쓴다', () => {
  it('① 앱 안 링크: 이력에 로그인이 새로 쌓이고(push) 뒤로 가기는 직전 화면으로 간다', async () => {
    const app = mountTab(openBrowser().tab())
    await app.tab.session.initialize()
    await app.router.push('/')
    await app.router.push('/board')
    app.ops.length = 0
    await app.router.push('/profile?tab=posts')
    assert.deepEqual(app.ops, ['push /login?redirect=/profile?tab=posts'])
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/board')
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/')
  })

  it('① 앱 안 링크로 갔다가 로그인하면 로그인 항목 자리가 원래 주소로 바뀌어 뒤로 가기가 로그인 화면으로 돌아오지 않는다', async () => {
    const app = mountTab(openBrowser().tab())
    await app.tab.session.initialize()
    await app.router.push('/board')
    await app.router.push('/profile')
    await app.tab.session.login(credentials)
    app.ops.length = 0
    await goAfterEmailLogin(app.router, app.router.currentRoute.value.query, null)
    assert.deepEqual(app.ops, ['replace /profile'])
    assert.equal(path(app), '/profile')
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/board')
  })

  it('① replace로 막힌 앱 안 이동은 replace를 이어 간다', async () => {
    const app = mountTab(openBrowser().tab())
    await app.tab.session.initialize()
    await app.router.push('/board')
    app.ops.length = 0
    await app.router.replace('/profile')
    assert.deepEqual(app.ops, ['replace /login?redirect=/profile'])
  })

  it('② 첫 진입(주소 직접 입력·새로고침): 이력 항목을 바꾸고 뒤로 가기가 갈 곳이 없다', async () => {
    const app = mountTab(openBrowser().tab())
    const navigation = app.router.push('/profile?tab=posts')
    app.tab.session.initialize()
    await navigation
    assert.deepEqual(app.ops, ['replace /login?redirect=/profile?tab=posts'])
    app.router.back()
    await delay(20)
    assert.equal(app.router.currentRoute.value.path, '/login', '더 갈 곳이 없다')
    await app.tab.session.login(credentials)
    await goAfterEmailLogin(app.router, app.router.currentRoute.value.query, null)
    assert.equal(path(app), '/profile?tab=posts')
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/profile?tab=posts', '로그인 화면이 이력에 남지 않았다')
  })

  it('③ 세션 종료: 현재 이력 항목을 로그인으로 바꾸고(replace) 뒤로 가기는 직전 화면으로 간다', async () => {
    const { a, b, app } = await onProtected('/board')
    await app.router.push('/notifications')
    app.ops.length = 0
    await b.session.logout()
    await settle(a, b)
    assert.deepEqual(app.ops, ['replace /login?redirect=/notifications'])
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/board')
  })

  it('로그인한 사용자가 앱 안 링크로 /login에 오면 직전 이력을 덮어쓰지 않고 홈으로 보낸다(push)', async () => {
    const app = mountTab(openBrowser().tab())
    await app.tab.session.login(credentials)
    await app.router.push('/board')
    app.ops.length = 0
    await app.router.push('/login')
    assert.deepEqual(app.ops, ['push /'])
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/board')
  })
})
