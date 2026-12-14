import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { createMemoryHistory, createRouter, START_LOCATION } from 'vue-router'
import { MOCK_ACCOUNT } from '../mock-server/authMock.js'
import { goAfterEmailLogin } from '../src/auth/loginFlow.js'
import { installAuthGuard } from '../src/auth/routeGuard.js'
import { isLoginUnconfirmed } from '../src/auth/session.js'
import { describeSessionNotice } from '../src/auth/sessionNoticeView.js'
import { createWithdrawalCompletion } from '../src/features/profile/withdrawal.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-90 라우터 인증 가드: 실제 vue-router(memory history) + 실제 session.js(개발용 인증 mock HTTP)로 흐름을 돌린다.
 * 화면 컴포넌트는 그리지 않는다(빈 컴포넌트). 로그인 화면의 '복귀'는 LoginView가 쓰는 규칙(redirectFromQuery → replace)을 그대로 적용한다.
 * 실제 브라우저 검증이 아니다(그건 격리 브라우저 확인).
 */
const credentials = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const blank = { render: () => null }
const routeTable = [
  { path: '/', name: 'home', component: blank, meta: { title: '홈' } },
  { path: '/login', name: 'login', component: blank, meta: { title: '로그인', guestOnly: true } },
  { path: '/signup', name: 'signup', component: blank, meta: { title: '회원가입', guestOnly: true } },
  { path: '/password-reset', name: 'password-reset', component: blank, meta: { title: '비밀번호 찾기', guestOnly: true } },
  { path: '/auth/oauth/signup', name: 'social-signup', component: blank, meta: { title: '소셜 계정으로 가입', guestOnly: true } },
  { path: '/auth/oauth/callback', name: 'oauth-callback', component: blank, meta: { title: '소셜 로그인' } },
  { path: '/board', name: 'board', component: blank, meta: { title: '게시판' } },
  { path: '/board/posts/:postId', name: 'post-detail', component: blank, meta: { title: '게시글' } },
  { path: '/board/new', name: 'post-new', component: blank, meta: { title: '글쓰기', requiresAuth: true } },
  { path: '/profile', name: 'profile', component: blank, meta: { title: '프로필', requiresAuth: true } },
  { path: '/profile/password', name: 'profile-password', component: blank, meta: { title: '비밀번호 변경', requiresAuth: true } },
  { path: '/profile/withdrawal', name: 'profile-withdrawal', component: blank, meta: { title: '회원 탈퇴', requiresAuth: true } },
  { path: '/notifications', name: 'notifications', component: blank, meta: { title: '알림', requiresAuth: true } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: blank, meta: { title: '없음' } },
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

/** 탭 하나 + 그 탭의 라우터. visits는 화면이 실제로 바뀐 주소(afterEach 성공)의 기록이다. */
function mountTab(tab, { unsaved = () => false, pending = () => false, settleTimeoutMs } = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: routeTable })
  const visits = []
  const afterEachCalls = []
  router.afterEach((to, from, failure) => {
    afterEachCalls.push({ to: to.fullPath, failure: Boolean(failure) })
    if (!failure) visits.push(to.fullPath)
  })
  const stop = installAuthGuard(router, { session: tab.session, hasUnsavedInput: unsaved, hasPendingResult: pending, settleTimeoutMs })
  return { router, visits, afterEachCalls, stop, tab }
}

/** LoginView의 성공 뒤 이동: 화면이 부르는 goAfterEmailLogin을 그대로 실행한다 */
async function loginLikeView(app, session) {
  await session.login(credentials)
  await goAfterEmailLogin(app.router, app.router.currentRoute.value.query, null)
}

const path = (app) => app.router.currentRoute.value.fullPath
async function settle(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
  await delay(20)
}

describe('라우트 목록 배선 (소스 확인: 라우터는 브라우저 history가 필요해 index.js를 직접 불러오지 않는다)', () => {
  const source = readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8')
  const names = (flag) =>
    [...source.matchAll(/name: '([^']+)',[^}]*?meta: \{[^}]*\b(?:requiresAuth|guestOnly): true[^}]*\}/g)]
      .filter((m) => m[0].includes(flag))
      .map((m) => m[1])
  it('보호한 라우트는 정확히 챌린지 등록(SCRUM-114)·글쓰기·글 수정·프로필·비밀번호 변경·탈퇴·알림·출하 지켜보기(SCRUM-119, 스위치를 켠 때만 등록)다', () => {
    assert.deepEqual(names('requiresAuth').sort(), ['challenge-new', 'notifications', 'post-edit', 'post-new', 'profile', 'profile-password', 'profile-withdrawal', 'watch-group', 'watch-groups'])
  })
  it('로그인한 사용자를 돌려보내는 라우트는 로그인·가입·소셜 가입(SCRUM-28)·비밀번호 찾기(설정을 켠 때만 등록)뿐이다 (소셜 콜백·가입 문서·공개 화면은 해당 없음)', () => {
    assert.deepEqual(names('guestOnly').sort(), ['login', 'password-reset', 'signup', 'social-signup'])
  })
  it('가드는 라우터에 설치돼 있고 개발 전용 라우트(/dev/*)에는 로그인 조건이 없다', () => {
    assert.match(source, /installAuthGuard\(router, \{ session: authSession, hasUnsavedInput, hasPendingResult, onWaitChange: setGuardWaiting \}\)/)
    for (const block of source.split("name: 'dev-").slice(1)) assert.doesNotMatch(block.slice(0, 200), /requiresAuth|guestOnly/)
  })
})

describe('비로그인으로 보호된 주소: 로그인 화면 → 로그인 → 원래 주소', () => {
  it('쿼리와 해시까지 원래 주소로 돌아온다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    await app.router.push('/profile?tab=posts&page=2#top')
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/profile?tab=posts&page=2#top')
    assert.ok(!app.visits.some((v) => v.startsWith('/profile')), '보호된 화면은 한 번도 열리지 않았다')
    await loginLikeView(app, app.tab.session)
    assert.equal(path(app), '/profile?tab=posts&page=2#top')
    assert.equal(app.tab.session.getState().status, 'authenticated')
  })

  it('보호된 모든 라우트가 같은 방식이다 (글쓰기·프로필 하위·알림)', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    for (const target of ['/board/new', '/profile/password', '/profile/withdrawal', '/notifications', '/profile']) {
      await app.router.push(target)
      assert.equal(app.router.currentRoute.value.path, '/login', target)
      assert.equal(app.router.currentRoute.value.query.redirect, target)
    }
  })

  it('비로그인도 볼 수 있는 화면(게시판·글 상세·홈)은 그대로 열린다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    for (const target of ['/', '/board', '/board/posts/3', '/login', '/signup', '/auth/oauth/callback?status=FAILED']) {
      await app.router.push(target)
      assert.equal(path(app), target)
    }
  })

  it('redirect 없이 연 로그인 화면은 기본 목적지(홈)로 간다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    await app.router.push('/login')
    await loginLikeView(app, app.tab.session)
    assert.equal(path(app), '/')
  })

  it('악성 redirect 값은 무시하고 기본 목적지로 간다', async () => {
    for (const evil of ['//evil.example/x', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/login', '/signup', '/auth/oauth/callback?status=SUCCESS', '/%2e%2e/login']) {
      const { tab } = openBrowser()
      const app = mountTab(tab())
      await app.tab.session.initialize()
      await app.router.push({ path: '/login', query: { redirect: evil } })
      await loginLikeView(app, app.tab.session)
      assert.equal(path(app), '/', evil)
      await settleAuthHarness()
    }
  })

  it('뒤로 가기(앱 안 링크로 간 경우): 직전 화면의 이력 항목이 로그인으로 바뀌지 않는다. 보호된 주소와 로그인 사이를 맴돌지 않는다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    await app.router.push('/')
    await app.router.push('/board')
    await app.router.push('/profile') // 링크 클릭: → /login?redirect=/profile (push: /board 항목은 그대로 남는다)
    assert.equal(app.router.currentRoute.value.path, '/login')
    app.router.back()
    await delay(20)
    // /board 항목이 그대로라 뒤로 가기는 직전 화면(/board)으로 간다. 로그인으로도 보호된 주소로도 돌아오지 않는다.
    assert.equal(path(app), '/board')
    assert.ok(!app.visits.includes('/profile'), '보호된 화면은 한 번도 열리지 않았다')
    // 앞으로 가기는 로그인 항목으로, 보호된 화면은 열리지 않는다
    app.router.forward()
    await delay(20)
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.ok(!app.visits.includes('/profile'))
    // 로그인하면 로그인 항목 자리가 원래 주소로 바뀐다(뒤로 가기가 로그인 폼으로 돌아오지 않음)
    await loginLikeView(app, app.tab.session)
    assert.equal(path(app), '/profile')
    app.router.back()
    await delay(20)
    assert.equal(path(app), '/board')
  })

  it('이동 한 번에 afterEach(제목·초점·안내)는 최종 화면에서 한 번만 불린다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.initialize()
    await app.router.push('/board')
    app.afterEachCalls.length = 0
    await app.router.push('/notifications')
    assert.equal(app.afterEachCalls.length, 1)
    assert.match(app.afterEachCalls[0].to, /^\/login\?redirect=/)
    assert.equal(app.afterEachCalls[0].failure, false)
  })

  it('로그인 상태의 가드 통과: 로그인 직후 보호된 주소는 그대로 열린다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.login(credentials)
    await app.router.push('/profile?tab=likes')
    assert.equal(path(app), '/profile?tab=likes')
  })
})

describe('첫 진입이 보호된 주소: 복원 결과가 정해질 때까지 기다린다 (로그인 화면이 깜빡이지 않음)', () => {
  async function otherTabCookie(browserTab) {
    const other = openBrowser()
    await other.tab().session.login(credentials)
    for (const [name, value] of other.browser.cookies) browserTab.browser.cookies.set(name, value)
  }

  it('복원 성공: 로그인 화면을 거치지 않고 보호된 주소가 열린다', async () => {
    const b = openBrowser()
    await otherTabCookie(b)
    const app = mountTab(b.tab())
    const navigation = app.router.push('/profile?tab=posts#top')
    await delay(30)
    assert.equal(app.router.currentRoute.value, START_LOCATION, '복원이 끝나기 전에는 어디로도 이동하지 않았다')
    app.tab.session.initialize() // main.js의 startAppSession 자리: 가드가 기다려도 복원은 따로 시작된다
    await navigation
    assert.equal(path(app), '/profile?tab=posts#top')
    assert.deepEqual(app.visits, ['/profile?tab=posts#top'])
    assert.equal(app.tab.session.getState().status, 'authenticated')
  })

  it('복원 실패(쿠키 없음): 곧바로 로그인 화면(원래 주소 포함)으로, 보호된 화면은 열리지 않는다', async () => {
    const app = mountTab(openBrowser().tab())
    const navigation = app.router.push('/profile?tab=posts#top')
    app.tab.session.initialize()
    await navigation
    assert.deepEqual(app.visits, ['/login?redirect=/profile?tab=posts%23top'])
    assert.equal(app.router.currentRoute.value.query.redirect, '/profile?tab=posts#top')
    assert.equal(app.afterEachCalls.length, 1)
  })

  it('복원을 확정하지 못함(503): 로그인으로 단정하지 않고 그 주소에 머문다 (화면의 LoginUnconfirmedState 안내)', async () => {
    const b = openBrowser()
    await otherTabCookie(b)
    server.control('refresh-503')
    const app = mountTab(b.tab())
    const navigation = app.router.push('/profile')
    app.tab.session.initialize()
    await navigation
    assert.equal(path(app), '/profile')
    assert.equal(isLoginUnconfirmed(app.tab.session.getState()), true)
    assert.deepEqual(app.visits, ['/profile'])
    // 다시 시도가 성공하면 같은 화면이 인증된 상태로 이어진다
    await app.tab.session.refresh()
    assert.equal(app.tab.session.getState().status, 'authenticated')
    assert.equal(path(app), '/profile')
  })

  it('무한 대기 없음: 복원이 시작되지 않아도 시간 제한 뒤에는 막지 않고 통과시킨다 (화면의 확인 중 표시에 맡김)', async () => {
    const app = mountTab(openBrowser().tab(), { settleTimeoutMs: 40 })
    await app.router.push('/profile')
    assert.equal(path(app), '/profile')
    assert.equal(app.tab.session.getState().status, 'initializing')
  })

  it('보호되지 않은 첫 진입(공개 화면)은 기다리지 않는다', async () => {
    for (const target of ['/', '/board', '/board/posts/3']) {
      const app = mountTab(openBrowser().tab())
      await app.router.push(target)
      assert.equal(path(app), target)
      assert.equal(app.tab.session.getState().status, 'initializing')
    }
  })
})

describe('로그인한 사용자가 /login·/signup에 오면', () => {
  it('redirect(유효할 때) 또는 홈으로 보낸다. 악성 값은 무시한다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.login(credentials)
    await app.router.push('/login')
    assert.equal(path(app), '/')
    await app.router.push('/signup?redirect=/notifications')
    assert.equal(path(app), '/notifications')
    await app.router.push('/login?redirect=//evil.example')
    assert.equal(path(app), '/')
    await app.router.push('/login?redirect=/login')
    assert.equal(path(app), '/')
  })

  it('SCRUM-28 /password-reset: 로그인한 사용자는 홈으로 간다(유효한 redirect가 있으면 그곳, 악성·자기 자신은 무시)', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.tab.session.login(credentials)
    await app.router.push('/password-reset')
    assert.equal(path(app), '/')
    await app.router.push('/password-reset?redirect=/notifications')
    assert.equal(path(app), '/notifications')
    await app.router.push('/password-reset?redirect=//evil.example')
    assert.equal(path(app), '/')
    await app.router.push('/password-reset?redirect=/password-reset')
    assert.equal(path(app), '/')
  })

  it('SCRUM-28 /auth/oauth/signup: 로그인한 탭에서는 가입 화면이 열리지 않고 홈(유효한 redirect가 있으면 그곳)으로 간다. 비로그인 탭에서는 열린다', async () => {
    const { tab } = openBrowser()
    const guest = mountTab(tab())
    await guest.tab.session.initialize()
    await guest.router.push('/auth/oauth/signup')
    assert.equal(path(guest), '/auth/oauth/signup')

    const app = mountTab(tab())
    await app.tab.session.login(credentials)
    await app.router.replace('/auth/oauth/signup') // 콜백 화면이 쓰는 이동(replace)
    assert.equal(path(app), '/')
    assert.ok(!app.visits.includes('/auth/oauth/signup'), '가입 화면은 한 번도 열리지 않았다')
    await app.router.push('/auth/oauth/signup?redirect=/notifications')
    assert.equal(path(app), '/notifications')
    await app.router.push('/auth/oauth/signup?redirect=//evil.example')
    assert.equal(path(app), '/')
  })

  it('SCRUM-28 로그인 화면의 ?redirect=/password-reset은 무시하고, 로그인한 뒤에도 그곳으로 보내지 않는다', async () => {
    const { tab } = openBrowser()
    const app = mountTab(tab())
    await app.router.push('/login?redirect=/password-reset')
    await loginLikeView(app, app.tab.session)
    assert.equal(path(app), '/', '로그인 뒤 홈으로(비밀번호 찾기 화면으로 보내지 않는다)')
    // 이미 로그인한 상태로 연 로그인 화면도 같다
    await app.router.push('/login?redirect=/password-reset')
    assert.equal(path(app), '/')
    await app.router.push('/signup?redirect=/password-reset')
    assert.equal(path(app), '/')
  })

  it('SCRUM-28 보호 화면에서 로그인으로 보낼 때 /password-reset은 돌아갈 곳이 되지 않는다', async () => {
    const { redirectFromQuery } = await import('../src/auth/routeGuard.js')
    for (const raw of ['/password-reset', '/password-reset/', '/Password-Reset', '/password-reset?x=1']) {
      assert.equal(redirectFromQuery({ redirect: raw }), null, raw)
    }
    assert.equal(redirectFromQuery({ redirect: '/notifications' }), '/notifications')
  })

  it('세션 안내가 남아 있는 로그인 상태에서는 로그인 화면이 그대로 열린다', async () => {
    const { tab } = openBrowser()
    const t = tab()
    await t.session.login(credentials)
    server.control('refresh-503')
    server.control('expire-access')
    await t.session.refresh().catch(() => {}) // 토큰을 가진 탭의 일시 장애: authenticated + refresh-unavailable(held)
    assert.equal(t.session.getState().status, 'authenticated')
    assert.ok(t.session.getState().notice, '세션 안내가 있다')
    const app = mountTab(t)
    await app.router.push('/login')
    assert.equal(path(app), '/login')
  })
})

describe('보호된 화면에 있던 중 세션이 끝나는 경우의 이동', () => {
  async function onProtected(target = '/profile?tab=posts', options) {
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

  it('SCRUM-91 사용자가 직접 로그아웃: 로그인 화면으로 가고 원래 주소를 redirect로 넘기며 "로그아웃했습니다" 안내가 남는다', async () => {
    const { a, app } = await onProtected('/profile?tab=posts#top')
    const result = await a.session.logout()
    await settle(a)
    assert.equal(result.ok, true)
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/profile?tab=posts#top')
    assert.deepEqual(a.session.getState().notice, { kind: 'logged-out' })
    assert.equal(describeSessionNotice(a.session.getState().notice).text, '로그아웃했습니다.')
    // 이력 항목을 바꿔 보호된 화면으로 뒤로 가기가 돌아오지 않고, 이동은 한 번뿐이다
    assert.equal(app.visits.filter((v) => v.startsWith('/login')).length, 1)
    // 다시 로그인하면 보던 주소로
    await loginLikeView(app, a.session)
    assert.equal(path(app), '/profile?tab=posts#top')
  })

  it('SCRUM-91 로그인이 필요 없는 화면에서 로그아웃하면 그 화면에 머문다', async () => {
    const { a, app } = await onProtected('/board')
    const result = await a.session.logout()
    await settle(a)
    assert.equal(result.ok, true)
    assert.equal(path(app), '/board')
    assert.ok(!app.visits.some((v) => v.startsWith('/login')))
    assert.equal(a.session.getState().notice.kind, 'logged-out')
    // 이 상태에서 새로 보호된 주소로 가면 가드가 로그인으로 보낸다
    await app.router.push('/notifications')
    assert.equal(app.router.currentRoute.value.path, '/login')
  })

  it('SCRUM-91 로그아웃 실패(세션이 남음): 이동하지 않고 실패 안내와 다시 시도가 남는다', async () => {
    const { a, app } = await onProtected()
    server.control('logout-503')
    const result = await a.session.logout()
    await settle(a)
    assert.equal(result.ok, false)
    assert.equal(a.session.getState().status, 'authenticated')
    assert.equal(a.session.getState().notice.kind, 'logout-failed')
    assert.equal(path(app), '/profile?tab=posts')
    assert.ok(!app.visits.some((v) => v.startsWith('/login')))
  })

  it('SCRUM-91 작성 중인 입력이 있으면 로그아웃해도 이동하지 않는다(다른 탭 종료와 같은 규칙)', async () => {
    const { a, app } = await onProtected('/board/new', { unsaved: () => true })
    await a.session.logout()
    await settle(a)
    assert.equal(path(app), '/board/new')
    assert.equal(a.session.getState().notice.kind, 'logged-out')
  })

  it('SCRUM-91 이 탭 로그인 정보만 지우기(local-cleared)는 그대로 머문다', async () => {
    const { a, app } = await onProtected()
    a.session.clearLocalSession()
    await settle(a)
    assert.equal(path(app), '/profile?tab=posts')
    assert.equal(a.session.getState().notice.kind, 'local-cleared')
  })

  it('탈퇴 완료: 홈으로 한 번만 이동하고 로그인 화면을 거치지 않는다 (createWithdrawalCompletion 그대로)', async () => {
    const { a, app } = await onProtected('/profile/withdrawal')
    let finished = 0
    const completion = createWithdrawalCompletion({
      session: a.session,
      onFinished() {
        finished += 1
        app.router.replace({ name: 'home' })
      },
    })
    const result = await completion.withdraw({ password: credentials.password })
    await settle(a)
    completion.dispose()
    assert.equal(result.outcome, 'withdrawn')
    assert.equal(finished, 1)
    assert.equal(path(app), '/')
    assert.ok(!app.visits.some((v) => v.startsWith('/login')))
    assert.equal(a.session.getState().notice.kind, 'withdrawn')
  })

  it('다른 탭의 로그아웃: 로그인 화면으로 가고 원래 주소를 redirect로 넘기며 세션 안내가 남는다', async () => {
    const { a, b, app } = await onProtected('/profile?tab=posts#top')
    await b.session.logout()
    await settle(a, b)
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/profile?tab=posts#top')
    assert.equal(a.session.getState().notice.kind, 'ended-elsewhere')
    // 다시 로그인하면 원래 주소로
    await loginLikeView(app, a.session)
    assert.equal(path(app), '/profile?tab=posts#top')
  })

  it('세션 만료·재발급 실패(서버가 세션을 끊음): 로그인 화면으로 (원래 주소 포함)', async () => {
    const { a, app } = await onProtected('/notifications')
    server.control('revoke-all')
    server.control('expire-access')
    await a.session.refresh().catch(() => {})
    await settle(a)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(a.session.getState().notice.kind, 'reauth-required')
    assert.equal(app.router.currentRoute.value.path, '/login')
    assert.equal(app.router.currentRoute.value.query.redirect, '/notifications')
  })

  it('다른 탭의 새 로그인으로 이 탭의 이전 로그인이 교체된 경우도 로그인 화면으로', async () => {
    const { a, b, app } = await onProtected('/notifications')
    await b.session.login(credentials)
    await settle(a, b)
    // 같은 계정의 새 로그인은 쿠키 세션을 이어받아 이 탭도 로그인 상태를 유지할 수 있다. 어느 쪽이든 보호된 화면이 비로그인으로 남지 않는다.
    const state = a.session.getState()
    if (state.status === 'anonymous') assert.equal(app.router.currentRoute.value.path, '/login')
    else assert.equal(path(app), '/notifications')
  })

  it('이 탭의 비밀번호 변경 뒤 재로그인: 가드는 옮기지 않는다 (비밀번호 화면이 로그인으로 보낸다)', async () => {
    const { a, app } = await onProtected('/profile/password')
    server.control('password-reauth')
    await a.session.changePassword({ currentPassword: credentials.password, newPassword: 'mock-pass-9999' }).catch(() => {})
    await settle(a)
    if (a.session.getState().status === 'anonymous') assert.equal(path(app), '/profile/password')
  })

  it('작성 중인 입력이 있으면(글쓰기·글 수정) 이동하지 않고 화면 안 안내를 유지한다. 입력이 없으면 이동한다', async () => {
    let dirty = true
    const { a, b, app } = await onProtected('/board/new', { unsaved: () => dirty })
    await b.session.logout()
    await settle(a, b)
    assert.equal(a.session.getState().status, 'anonymous')
    assert.equal(path(app), '/board/new', '입력을 말없이 버리지 않는다')
    assert.equal(a.session.getState().notice.kind, 'ended-elsewhere') // 세션 안내(로그인 링크 포함)가 화면 위에 보인다

    // 입력이 없는 같은 화면은 이동한다
    const second = await onProtected('/board/new', { unsaved: () => false })
    dirty = false
    await second.b.session.logout()
    await settle(second.a, second.b)
    assert.equal(second.app.router.currentRoute.value.path, '/login')
    assert.equal(second.app.router.currentRoute.value.query.redirect, '/board/new')
  })

  it('보호되지 않은 화면에 있던 중 세션이 끝나도 이동하지 않는다', async () => {
    const { a, b, app } = await onProtected('/board')
    await b.session.logout()
    await settle(a, b)
    assert.equal(path(app), '/board')
  })

  it('가드 해제 뒤에는 세션 변화에 반응하지 않는다', async () => {
    const { a, b, app } = await onProtected('/profile')
    app.stop()
    await b.session.logout()
    await settle(a, b)
    assert.equal(path(app), '/profile')
  })
})
