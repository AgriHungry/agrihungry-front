import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2, REFRESH_COOKIE } from '../mock-server/authMock.js'
import { REFRESH_BARRIER_KEY, LOGIN_SEQ_KEY } from '../src/auth/session.js'
import {
  OAUTH_STARTED_KEY,
  oauthStartUrl,
  parseOAuthProviders,
  parseOAuthStatus,
  runOAuthCallback,
  startAppSession,
  startSocialLogin,
  takeOAuthStarted,
} from '../src/auth/socialLogin.js'
import {
  createBrowser,
  createChannelHub,
  createLockManager,
  createMemoryStorage,
  createTab,
  delay,
  flushChannelDeliveries,
  settleAuthHarness,
  startMockServer,
} from './helpers/authHarness.mjs'

/**
 * SCRUM-28 소셜 로그인 시작·콜백. 실제 session.js를 개발용 인증 mock(HTTP)에 연결한다.
 * A-7·A-8과 제공자는 부르지 않는다. "A-8이 refresh 쿠키를 바꿨다"는 다른 브라우저에서 로그인해 얻은 쿠키를
 * 이 브라우저에 옮겨 흉내 낸다. 실제 백엔드·브라우저 검증이 아니다.
 */
let server
before(async () => {
  server = await startMockServer()
})
after(() => server.close())
beforeEach(() => server.control('reset'))
afterEach(() => settleAuthHarness())

const first = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const second = { email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }
const OLD_MARK = '{"v":1,"at":1}'

function openBrowser() {
  const browser = createBrowser(server.origin)
  const hub = createChannelHub()
  const locks = createLockManager()
  return { browser, hub, tab: (options) => createTab(browser, { hub, locks, ...options }) }
}

/** A-8 SUCCESS: 서버가 이 브라우저의 refresh 쿠키를 account의 새 세션 것으로 바꾼다 */
async function providerSetsCookie(browser, account) {
  const other = createBrowser(server.origin)
  await createTab(other).session.login(account)
  browser.cookies.set(REFRESH_COOKIE, other.cookies.get(REFRESH_COOKIE))
}

function markedStorage() {
  const storage = createMemoryStorage()
  storage.setItem(OAUTH_STARTED_KEY, String(Date.now()))
  return storage
}

const arrive = (session, { status = 'SUCCESS', storage = createMemoryStorage(), clearAddress = () => {} } = {}) =>
  runOAuthCallback({ status, storage, session, clearAddress })

const memberId = async (tab) => (await tab.api.get('/members/me')).memberId

async function settleTabs(...tabs) {
  await flushChannelDeliveries()
  for (let i = 0; i < 200 && tabs.some((t) => t.session.getState().busy !== null); i += 1) await delay(5)
}

const refreshRequests = (browser) => browser.requests.filter((r) => r.path.endsWith('/auth/refresh'))

describe('버튼 설정과 A-7 주소', () => {
  const ids = (value) => parseOAuthProviders(value).map((p) => p.id)

  it('기본(미설정·빈 값)은 아무 버튼도 없다', () => {
    for (const value of [undefined, null, '', '  ', ',']) assert.deepEqual(ids(value), [])
  })

  it('한 개·두 개. 순서는 고정이고 중복·공백·대소문자는 정리한다', () => {
    assert.deepEqual(ids('google'), ['google'])
    assert.deepEqual(ids('naver'), ['naver'])
    assert.deepEqual(ids(' Naver , GOOGLE,naver'), ['google', 'naver'])
    assert.deepEqual(parseOAuthProviders('google,naver').map((p) => p.label), ['Google로 계속하기', '네이버로 계속하기'])
  })

  it('google·naver 밖의 값은 무시한다', () => {
    assert.deepEqual(ids('kakao,true,all,google;naver'), [])
    assert.deepEqual(ids('kakao,naver'), ['naver'])
  })

  it('API 기본 경로(상대·절대·끝 슬래시) 아래의 A-7 주소를 만든다', () => {
    assert.equal(oauthStartUrl('/api/v1', 'google'), '/api/v1/auth/oauth2/google')
    assert.equal(oauthStartUrl('https://api.example.test/api/v1/', 'naver'), 'https://api.example.test/api/v1/auth/oauth2/naver')
    assert.throws(() => oauthStartUrl('/api/v1', 'kakao'))
    assert.throws(() => oauthStartUrl('/api/v1', '../logout'))
  })

  it('시작: 일회용 표시를 남긴 뒤 그 주소로 이동한다', () => {
    const storage = createMemoryStorage()
    const visited = []
    startSocialLogin('google', { apiBaseUrl: '/api/v1', storage, now: () => 1000, navigate: (url) => visited.push([url, storage.getItem(OAUTH_STARTED_KEY)]) })
    assert.deepEqual(visited, [['/api/v1/auth/oauth2/google', '1000']])
    assert.equal(takeOAuthStarted(storage, 1000), 1000)
    assert.equal(takeOAuthStarted(storage, 1000), null, '한 번만')
  })

  it('저장소를 쓸 수 없어도 이동하고, 지울 수 없는 표시는 없는 것으로 본다', () => {
    const storage = markedStorage()
    storage.failWrite = true
    const visited = []
    startSocialLogin('naver', { apiBaseUrl: '/api/v1', storage, navigate: (url) => visited.push(url) })
    startSocialLogin('naver', { apiBaseUrl: '/api/v1', storage: null, navigate: (url) => visited.push(url) })
    assert.equal(visited.length, 2)
    assert.equal(takeOAuthStarted(storage), null)
    assert.equal(takeOAuthStarted(null), null)
  })
})

describe('status 값', () => {
  it('알려진 다섯 값은 그대로, 없음·모름·중복·빈 값은 FAILED', () => {
    for (const status of ['SUCCESS', 'NEED_PROFILE', 'NEED_EMAIL_VERIFICATION', 'EMAIL_CONFLICT', 'FAILED']) {
      assert.equal(parseOAuthStatus(status), status)
    }
    for (const raw of [undefined, null, '', 'success', 'SUCCESS ', 'OK', ['SUCCESS', 'SUCCESS'], ['FAILED', 'SUCCESS'], ['SUCCESS']]) {
      assert.equal(parseOAuthStatus(raw), 'FAILED', JSON.stringify(raw))
    }
  })

  for (const status of ['NEED_PROFILE', 'NEED_EMAIL_VERIFICATION', 'EMAIL_CONFLICT', 'FAILED', 'nope', ['SUCCESS', 'SUCCESS']]) {
    it(`${JSON.stringify(status)}: 표시는 지우고 표식·순번은 건드리지 않으며 외부 로그인을 하지 않는다`, async () => {
      const { browser, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      browser.storage.setItem(REFRESH_BARRIER_KEY, OLD_MARK)
      const storage = markedStorage()
      const result = await arrive(tab().session, { status, storage })
      assert.equal(result, parseOAuthStatus(status))
      await settleTabs()
      assert.equal(storage.getItem(OAUTH_STARTED_KEY), null)
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), OLD_MARK)
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
      assert.equal(refreshRequests(browser).length, 0)
    })
  }
})

describe('SUCCESS, 이 탭이 버튼으로 시작함(표시 있음)', () => {
  for (const [name, mark] of [['표식 없음', null], ['불명확 표식 있음', OLD_MARK], ['요청 중 표식 있음', '{"v":1,"at":1,"pending":true}']]) {
    it(`${name}: A-5 한 번으로 로그인하고 표식 해제·순번 증가·session-started 알림`, async () => {
      const { browser, hub, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      if (mark) browser.storage.setItem(REFRESH_BARRIER_KEY, mark)
      const arrived = tab()
      const storage = markedStorage()
      assert.equal(await arrive(arrived.session, { storage }), 'SIGNED_IN')
      assert.equal(arrived.session.getState().status, 'authenticated')
      assert.equal(storage.getItem(OAUTH_STARTED_KEY), null)
      assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), null)
      assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), '1')
      assert.deepEqual(hub.sent, [{ type: 'session-started', seq: 1 }])
      assert.equal(refreshRequests(browser).length, 1)
      assert.equal(refreshRequests(browser)[0].credentials, 'include')
    })
  }

  it('다른 계정으로 로그인돼 있던 탭은 이전 로그인을 끝내고 새 계정 토큰을 조용히 받지 않는다', async () => {
    const { browser, tab } = openBrowser()
    const old = tab()
    await old.session.login(first)
    const oldMember = await memberId(old)
    await providerSetsCookie(browser, second)
    const arrived = tab()
    assert.equal(await arrive(arrived.session, { storage: markedStorage() }), 'SIGNED_IN')
    await settleTabs(old, arrived)
    assert.notEqual(await memberId(arrived), oldMember)
    assert.equal(old.session.getState().status, 'anonymous')
    assert.equal(old.session.getState().notice.kind, 'replaced-elsewhere')
    assert.equal(old.session.getAccessToken(), null)
  })

  it('알림을 아직 못 받은 이전 계정 탭도 순번이 달라 새 쿠키로 재발급하지 않는다', async () => {
    const { browser, tab } = openBrowser()
    const old = tab({ hub: null })
    await old.session.login(first)
    await providerSetsCookie(browser, second)
    assert.equal(await arrive(tab({ hub: null }).session, { storage: markedStorage() }), 'SIGNED_IN')
    const before = refreshRequests(browser).length
    assert.equal((await old.session.refresh()).outcome, 'superseded')
    assert.equal(refreshRequests(browser).length, before)
    assert.equal(old.session.getState().notice.kind, 'replaced-elsewhere')
  })

  it('대조: 표시가 없으면 로그인 순번이 그대로라 이전 계정 탭이 새 계정 토큰을 받는다 (알려진 한계)', async () => {
    const { browser, tab } = openBrowser()
    const old = tab({ hub: null })
    await old.session.login(first)
    const oldMember = await memberId(old)
    await providerSetsCookie(browser, second)
    assert.equal(await arrive(tab({ hub: null }).session), 'SIGNED_IN')
    assert.equal((await old.session.refresh()).ok, true)
    assert.notEqual(await memberId(old), oldMember)
  })

  describe('A-5 실패', () => {
    const cases = [
      { name: '401(쿠키 없음)', setup: () => {}, cookie: false, keepsMark: true, notice: null },
      { name: '503 AUTH_STATE_UNAVAILABLE', setup: () => server.control('refresh-503'), cookie: true, keepsMark: true, notice: 'refresh-unavailable', outcome: 'UNAVAILABLE' },
      { name: '코드 없는 503(불명확)', setup: () => server.control('refresh-503-proxy'), cookie: true, keepsMark: false, notice: 'startup-unknown' },
    ]
    for (const { name, setup, cookie, keepsMark, notice, outcome = 'FAILED' } of cases) {
      for (const mark of [null, OLD_MARK]) {
        it(`${name}, ${mark ? '표식 있음' : '표식 없음'}: 실패, 순번·알림은 로그인 실패처럼 그대로`, async () => {
          const { browser, hub, tab } = openBrowser()
          if (cookie) await providerSetsCookie(browser, first)
          if (mark) browser.storage.setItem(REFRESH_BARRIER_KEY, mark)
          setup()
          const arrived = tab()
          const storage = markedStorage()
          assert.equal(await arrive(arrived.session, { storage }), outcome)
          const state = arrived.session.getState()
          assert.equal(state.status, 'anonymous')
          assert.equal(state.busy, null)
          assert.equal(state.notice?.kind ?? null, notice)
          assert.equal(storage.getItem(OAUTH_STARTED_KEY), null, '실패해도 표시는 지운다')
          assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
          const after = browser.storage.getItem(REFRESH_BARRIER_KEY)
          if (keepsMark) {
            assert.equal(after, mark, '표식은 이전 값')
            assert.deepEqual(hub.sent, [])
          } else {
            assert.ok(after && after !== OLD_MARK && !after.includes('pending'), '불명확 표식이 남는다')
            assert.deepEqual(hub.sent, [{ type: 'refresh-uncertain' }])
          }
          assert.equal(refreshRequests(browser).length, 1, '자동 재시도 없음')
        })
      }
    }

    it('응답이 제한 시간을 넘으면 불명확 표식을 남긴다', async () => {
      const { browser, tab } = openBrowser()
      await providerSetsCookie(browser, first)
      server.control('refresh-timeout')
      const arrived = tab({ refreshTimeoutMs: 50 })
      assert.equal(await arrive(arrived.session, { storage: markedStorage() }), 'FAILED')
      assert.ok(browser.storage.getItem(REFRESH_BARRIER_KEY))
    })
  })

  it('Web Locks가 없으면 A-5를 보내지 않고 표식도 그대로다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    browser.storage.setItem(REFRESH_BARRIER_KEY, OLD_MARK)
    const arrived = tab({ locks: null })
    assert.equal(await arrive(arrived.session, { storage: markedStorage() }), 'FAILED')
    assert.equal(arrived.session.getState().status, 'anonymous')
    assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), OLD_MARK)
    assert.equal(refreshRequests(browser).length, 0)
  })

  it('표식을 쓸 수 없으면 보내지 않는다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    browser.storage.failWrite = true
    const arrived = tab()
    assert.equal(await arrive(arrived.session, { storage: markedStorage() }), 'FAILED')
    assert.equal(arrived.session.getState().status, 'anonymous')
    assert.equal(refreshRequests(browser).length, 0)
  })

  it('진행 중의 initialize()는 같은 재발급 결과를 공유한다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    const arrived = tab()
    const [external, initial] = await Promise.all([arrived.session.completeExternalLogin(), arrived.session.initialize()])
    assert.equal(external.ok, true)
    assert.equal(initial.ok, true)
    assert.equal(refreshRequests(browser).length, 1)
  })
})

describe('SUCCESS, 표시 없음(직접 접근·위조 링크): 기존 A-5만', () => {
  it('표식 없음: 첫 로딩 복원으로 로그인하고 순번은 올리지 않는다', async () => {
    const { browser, hub, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    assert.equal(await arrive(tab().session), 'SIGNED_IN')
    assert.equal(browser.storage.getItem(LOGIN_SEQ_KEY), null)
    assert.deepEqual(hub.sent, [])
  })

  it('표식 있음: 요청을 보내지 않고 표식을 그대로 둔 채 실패한다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    browser.storage.setItem(REFRESH_BARRIER_KEY, OLD_MARK)
    assert.equal(await arrive(tab().session), 'FAILED')
    assert.equal(browser.storage.getItem(REFRESH_BARRIER_KEY), OLD_MARK)
    assert.equal(refreshRequests(browser).length, 0)
  })

  it('쿠키가 없으면 실패한다', async () => {
    const { tab } = openBrowser()
    assert.equal(await arrive(tab().session), 'FAILED')
  })
})

describe('주소 정리와 요청 순서', () => {
  it('표시를 지우고 query를 지운 뒤에야 요청하며, 요청에는 status 밖의 값도 status도 없다', async () => {
    const { browser, tab } = openBrowser()
    await providerSetsCookie(browser, first)
    const storage = markedStorage()
    const seen = []
    const logged = []
    const saved = {}
    for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
      saved[method] = console[method]
      console[method] = (...args) => logged.push(args)
    }
    try {
      await arrive(tab().session, {
        storage,
        clearAddress: async () => {
          await delay(5)
          seen.push({ requests: refreshRequests(browser).length, marker: storage.getItem(OAUTH_STARTED_KEY) })
        },
      })
    } finally {
      Object.assign(console, saved)
    }
    assert.deepEqual(seen, [{ requests: 0, marker: null }])
    assert.deepEqual(logged, [])
    const [request] = refreshRequests(browser)
    assert.equal(new URL(request.url).search, '')
    assert.equal(request.body, '{}')
  })
})

describe('앱 첫 로딩', () => {
  const fakeSession = () => {
    const calls = []
    return { calls, session: { initialize: () => calls.push('initialize') } }
  }

  it('콜백 주소: 첫 로딩 재발급을 화면에 맡기고 표시를 남긴다', () => {
    const { calls, session } = fakeSession()
    const storage = markedStorage()
    const before = storage.getItem(OAUTH_STARTED_KEY)
    startAppSession('oauth-callback', { session, storage })
    assert.deepEqual(calls, [])
    assert.equal(storage.getItem(OAUTH_STARTED_KEY), before)
  })

  it('다른 주소: 콜백 없이 끝난 시도의 표시를 지우고 기존대로 복원한다', () => {
    const { calls, session } = fakeSession()
    const storage = markedStorage()
    startAppSession('login', { session, storage })
    assert.deepEqual(calls, ['initialize'])
    assert.equal(storage.getItem(OAUTH_STARTED_KEY), null)
  })
})
