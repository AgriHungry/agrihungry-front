import assert from 'node:assert/strict'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'
import { MOCK_ACCOUNT, MOCK_ACCOUNT_2 } from '../mock-server/authMock.js'
import { createBrowser, createChannelHub, createLockManager, createTab, delay, flushChannelDeliveries, settleAuthHarness, startMockServer } from './helpers/authHarness.mjs'

/**
 * SCRUM-90 2/2: Pinia 저장소(auth·user·notification·priceCatalog)와 저장소 사이의 연결(connectStores).
 * 실제 Pinia 인스턴스에 실제 저장소를 올리고, 세션 자리에는 실제 session.js 탭(개발용 인증 mock HTTP, HttpOnly 쿠키)을 꽂는다(testAppSession 대역).
 * 실제 브라우저·실제 BE 검증이 아니다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const stubPath = fileURLToPath(new URL('./helpers/testAppSession.js', import.meta.url)).replaceAll('\\', '/')
const A = { email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password }
const B = { email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password }

let server
let vite
let stub
let mods
before(async () => {
  server = await startMockServer()
  vite = await createServer({
    root,
    configFile: `${root}/vite.config.js`,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    plugins: [
      {
        name: 'test-app-session',
        enforce: 'pre',
        resolveId(source, importer) {
          if (importer && importer.replaceAll('\\', '/') === stubPath) return null
          const normalized = source.replaceAll('\\', '/')
          if (normalized === '@/auth/appSession' || /\/src\/auth\/appSession(\.js)?$/.test(normalized)) return stubPath
          return null
        },
      },
    ],
  })
  // 대역을 먼저 불러온다(SCRUM-105). 이 대역을 import하는 모듈과 동시에 불러오면 대역이 두 번 평가돼, 테스트가 쥔 대역과 화면·저장소가 쓰는 대역이 달라진다.
  stub = await vite.ssrLoadModule(stubPath)
  const [auth, user, notification, catalog, connect] = await Promise.all([
    vite.ssrLoadModule('/src/stores/auth.js'),
    vite.ssrLoadModule('/src/stores/user.js'),
    vite.ssrLoadModule('/src/stores/notification.js'),
    vite.ssrLoadModule('/src/stores/priceCatalog.js'),
    vite.ssrLoadModule('/src/stores/connect.js'),
  ])
  mods = { auth, user, notification, catalog, connect }
})
after(async () => {
  await vite?.close()
  await server?.close()
})

const pinias = []
function newPinia() {
  const pinia = createPinia()
  setActivePinia(pinia)
  pinias.push(pinia)
  return pinia
}
beforeEach(() => server.control('reset'))
afterEach(async () => {
  for (const pinia of pinias.splice(0)) disposePinia(pinia)
  await settleAuthHarness()
})

function openTab({ browser = createBrowser(server.origin), hub = createChannelHub(), locks = createLockManager() } = {}) {
  const tab = createTab(browser, { hub, locks })
  return { ...tab, browser, hub, locks }
}
async function signedIn(account = A, opts) {
  const tab = openTab(opts)
  stub.useTestSession(tab.session)
  await tab.session.login(account)
  await flushChannelDeliveries()
  return tab
}
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const profileOf = (nickname, memberId = 1) => ({ memberId, nickname, bio: null, profileImageUrl: null })

describe('auth 저장소: 세션 상태를 비춘다', () => {
  it('로그인·로그아웃·재발급 상태가 저장소에 그대로 보이고, 파생 값이 맞다', async () => {
    const pinia = newPinia()
    const tab = openTab()
    stub.useTestSession(tab.session)
    const auth = mods.auth.useAuthStore(pinia)
    assert.equal(auth.status, 'initializing')
    assert.equal(auth.isInitializing, true)
    assert.equal(auth.hasAccountSession, false)

    const seen = []
    const stop = stub.authSession.subscribe(() => seen.push([auth.status, auth.busy]))
    await tab.session.login(A)
    stop()
    assert.ok(seen.some(([status, busy]) => busy === 'logging-in' && status !== 'authenticated' ? true : busy === 'logging-in'), '로그인 중 busy가 비친다')
    assert.equal(auth.status, 'authenticated')
    assert.equal(auth.busy, null)
    assert.equal(auth.isAuthenticated, true)
    assert.equal(auth.hasAccountSession, true)
    assert.deepEqual(auth.currentState().status, 'authenticated')

    await auth.logout()
    assert.equal(auth.status, 'anonymous')
    assert.equal(auth.isAnonymous, true)
    assert.equal(auth.hasAccountSession, false)
  })

  it('다른 탭의 로그아웃·세션 만료 안내(notice)도 비춘다', async () => {
    const pinia = newPinia()
    const browser = createBrowser(server.origin)
    const hub = createChannelHub()
    const locks = createLockManager()
    const a = await signedIn(A, { browser, hub, locks })
    const b = openTab({ browser, hub, locks })
    await b.session.initialize()
    const auth = mods.auth.useAuthStore(pinia)
    assert.equal(auth.status, 'authenticated')
    await b.session.logout()
    await flushChannelDeliveries()
    assert.equal(auth.status, 'anonymous')
    assert.equal(auth.notice?.kind, 'ended-elsewhere')
    assert.equal(a.session.getState().notice?.kind, 'ended-elsewhere')
    auth.dismissNotice()
    assert.equal(auth.notice, null)
  })

  it('동기 감시자는 세션이 낸 적 없는 중간 조합을 보지 않는다 (status·busy·notice를 한 번에 반영)', async () => {
    const { effectScope, watch } = await import('vue')
    // 세 값이 한꺼번에 바뀌는 세션(한 번의 알림으로 anonymous/null → authenticated/logging-in)을 흉내 낸다.
    let state = { status: 'anonymous', busy: null, notice: null, expiresAt: null }
    const listeners = new Set()
    const fake = { getState: () => state, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) }
    stub.useTestSession(fake)
    const pinia = newPinia()
    const auth = mods.auth.useAuthStore(pinia)
    const seen = []
    const scope = effectScope()
    scope.run(() => {
      watch(
        () => auth.hasAccountSession,
        (v) => seen.push(v),
        { flush: 'sync' },
      )
    })
    state = { status: 'authenticated', busy: 'logging-in', notice: null, expiresAt: null }
    for (const fn of [...listeners]) fn(state)
    assert.deepEqual(seen, [], '로그인 요청이 진행 중인 인증 상태는 계정 데이터를 보여 줄 수 없다 — 중간 조합(authenticated/busy 없음)이 새어 나오지 않는다')
    state = { status: 'authenticated', busy: null, notice: null, expiresAt: null }
    for (const fn of [...listeners]) fn(state)
    assert.deepEqual(seen, [true])
    scope.stop()
  })

  it('저장소 상태에는 status·busy·notice뿐이다 (토큰·만료 시각 없음)', async () => {
    const pinia = newPinia()
    const tab = await signedIn()
    const auth = mods.auth.useAuthStore(pinia)
    assert.deepEqual(Object.keys(pinia.state.value.auth).sort(), ['busy', 'notice', 'status'])
    assert.equal(auth.status, 'authenticated')
    const token = tab.session.getAccessToken()
    assert.ok(token && token.length > 8)
    assert.ok(!JSON.stringify(pinia.state.value).includes(token))
  })

  it('저장소를 해제하면 세션 구독도 해제된다 (만들고 지우기를 되풀이해도 쌓이지 않는다)', async () => {
    const tab = openTab()
    stub.useTestSession(tab.session)
    const base = stub.listenerCount()
    for (let i = 0; i < 5; i += 1) {
      const pinia = createPinia()
      setActivePinia(pinia)
      mods.auth.useAuthStore(pinia)
      mods.connect.connectStores(pinia)
      assert.ok(stub.listenerCount() > base)
      disposePinia(pinia)
      assert.equal(stub.listenerCount(), base, `${i + 1}번째 해제 뒤 구독 수`)
    }
  })
})

describe('user 저장소: 내 정보(M-1)', () => {
  function setup(fetchMe) {
    const pinia = newPinia()
    const useUser = mods.user.defineUserStore(`user-test-${pinias.length}`, { fetchMe })
    mods.connect.connectStores(pinia, { user: useUser(pinia) })
    return { pinia, user: useUser(pinia), auth: mods.auth.useAuthStore(pinia) }
  }

  it('필요할 때 한 번 불러오고, 동시 호출은 요청을 공유하며, 불러온 뒤에는 다시 요청하지 않는다', async () => {
    const tab = await signedIn()
    let calls = 0
    const { user } = setup(({ signal }) => {
      calls += 1
      return tab.api.get('/members/me', { signal })
    })
    assert.equal(calls, 0, '로그인만으로 M-1을 부르지 않는다')
    await Promise.all([user.ensureLoaded(), user.ensureLoaded()])
    await user.ensureLoaded()
    assert.equal(calls, 1)
    assert.equal(user.status, 'success')
    assert.equal(user.profile.nickname, MOCK_ACCOUNT.nickname)
  })

  it('불러오는 중 계정이 바뀌어 비워지면 idle로 돌아가고, 계정 데이터를 보여 줄 수 있게 되면 ensureLoaded가 새 계정의 정보를 받는다 (화면이 loading에 머물지 않게 하는 계약)', async () => {
    let state = { status: 'authenticated', busy: null, notice: null, expiresAt: null }
    const listeners = new Set()
    const emit = (next) => {
      state = next
      for (const fn of [...listeners]) fn(next)
    }
    stub.useTestSession({ getState: () => state, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) })
    const first = deferred()
    let n = 0
    const { user, auth } = setup(() => (n += 1) === 1 ? first.promise : Promise.resolve(profileOf('새계정', 2)))
    const pending = user.ensureLoaded()
    assert.equal(user.status, 'loading')
    emit({ ...state, busy: 'logging-in' }) // 다른 계정으로 로그인하는 중: 저장소가 비워진다
    assert.equal(user.status, 'idle')
    await user.ensureLoaded() // 로그인 진행 중에는 요청하지 않아 idle 그대로다
    assert.equal(user.status, 'idle')
    assert.equal(n, 1)
    first.resolve(profileOf('이전계정', 1)) // 늦게 온 이전 계정의 응답은 버린다
    await pending
    assert.equal(user.status, 'idle')
    assert.equal(user.profile, null)
    emit({ ...state, busy: null }) // 로그인이 끝남: 화면은 이 시점(hasAccountSession)에 다시 ensureLoaded를 부른다
    assert.equal(auth.hasAccountSession, true)
    await user.ensureLoaded()
    assert.equal(user.status, 'success')
    assert.equal(user.profile.nickname, '새계정')
  })

  it('비로그인 상태에서는 요청하지 않는다', async () => {
    const tab = openTab()
    stub.useTestSession(tab.session)
    await tab.session.initialize()
    let calls = 0
    const { user } = setup(async () => {
      calls += 1
      return profileOf('x')
    })
    await user.ensureLoaded()
    await user.load()
    await user.refresh()
    assert.equal(calls, 0)
    assert.equal(user.status, 'idle')
  })

  it('불러오는 중·실패 상태를 보이고, 다시 시도하면 불러온다', async () => {
    await signedIn()
    const gate = deferred()
    let mode = 'fail'
    const { user } = setup(async () => {
      if (mode === 'fail') {
        await gate.promise
        throw Object.assign(new Error('boom'), { status: 503 })
      }
      return profileOf('복구')
    })
    const pending = user.ensureLoaded()
    assert.equal(user.status, 'loading')
    gate.resolve()
    await pending
    assert.equal(user.status, 'error')
    assert.equal(user.error.status, 503)
    mode = 'ok'
    await user.ensureLoaded()
    assert.equal(user.status, 'success')
    assert.equal(user.profile.nickname, '복구')
    assert.equal(user.error, null)
  })

  it('프로필 수정(replace)·이미지 변경(patch)이 전역 값을 갱신하고, 갱신 실패는 보이는 값을 유지한다', async () => {
    await signedIn()
    let fail = false
    const { user } = setup(async () => {
      if (fail) throw Object.assign(new Error('boom'), { status: 503 })
      return profileOf('처음')
    })
    await user.ensureLoaded()
    user.replace({ ...profileOf('수정 뒤'), bio: '소개' })
    assert.equal(user.profile.nickname, '수정 뒤')
    assert.equal(user.profile.bio, '소개')
    user.patch({ profileImageUrl: '/img/new.png' })
    assert.equal(user.profile.profileImageUrl, '/img/new.png')
    assert.equal(user.profile.nickname, '수정 뒤')
    fail = true
    await user.refresh()
    assert.equal(user.status, 'success', '값을 유지한다')
    assert.equal(user.profile.nickname, '수정 뒤')
    assert.equal(user.refreshError.status, 503)
  })

  it('로그아웃하면 세션 상태가 바뀌는 그 순간(다음 갱신 전) 비워진다', async () => {
    const tab = await signedIn()
    const { user } = setup(({ signal }) => tab.api.get('/members/me', { signal }))
    await user.ensureLoaded()
    assert.equal(user.profile.nickname, MOCK_ACCOUNT.nickname)
    const atNotify = []
    const stop = stub.authSession.subscribe((state) => atNotify.push([state.status, user.profile, user.status]))
    await tab.session.logout()
    stop()
    const ended = atNotify.find(([status]) => status === 'anonymous')
    assert.ok(ended, '종료 알림이 있었다')
    assert.equal(ended[1], null, '종료를 알리는 시점에 이미 비어 있다')
    assert.equal(ended[2], 'idle')
  })

  it('세션 만료(서버가 세션을 폐기)·다른 탭의 로그아웃·탈퇴 때 비워진다', async () => {
    // 만료
    {
      const tab = await signedIn()
      const { user, pinia } = setup(({ signal }) => tab.api.get('/members/me', { signal }))
      await user.ensureLoaded()
      server.control('revoke-all')
      await tab.session.refresh()
      assert.equal(tab.session.getState().status, 'anonymous')
      assert.equal(user.profile, null)
      assert.equal(user.status, 'idle')
      disposePinia(pinia)
    }
    server.control('reset')
    // 다른 탭의 로그아웃
    {
      const browser = createBrowser(server.origin)
      const hub = createChannelHub()
      const locks = createLockManager()
      const a = await signedIn(A, { browser, hub, locks })
      const b = openTab({ browser, hub, locks })
      await b.session.initialize()
      const { user, pinia } = setup(({ signal }) => a.api.get('/members/me', { signal }))
      await user.ensureLoaded()
      assert.ok(user.profile)
      await b.session.logout()
      await flushChannelDeliveries()
      assert.equal(a.session.getState().status, 'anonymous')
      assert.equal(user.profile, null)
      disposePinia(pinia)
    }
    server.control('reset')
    // 탈퇴
    {
      const tab = await signedIn()
      const { user } = setup(({ signal }) => tab.api.get('/members/me', { signal }))
      await user.ensureLoaded()
      assert.ok(user.profile)
      assert.deepEqual(await tab.session.withdraw({ password: A.password }), { ok: true, outcome: 'withdrawn' })
      assert.equal(user.profile, null)
      assert.equal(user.status, 'idle')
    }
  })

  it('계정 전환: 이전 계정의 정보가 남지 않고, 늦게 도착한 이전 요청의 응답도 버려진다', async () => {
    const tab = await signedIn(A)
    const late = deferred()
    let call = 0
    const { user } = setup(({ signal }) => {
      call += 1
      if (call === 1) return late.promise // 계정 A의 요청: 늦게 응답한다
      return tab.api.get('/members/me', { signal })
    })
    const first = user.ensureLoaded()
    assert.equal(user.status, 'loading')
    await tab.session.logout()
    assert.equal(user.status, 'idle', '로그아웃이 진행 중 요청을 무효화한다')
    await tab.session.login(B)
    await user.ensureLoaded()
    assert.equal(user.profile.nickname, MOCK_ACCOUNT_2.nickname)
    late.resolve(profileOf(MOCK_ACCOUNT.nickname, 1)) // 늦게 도착한 계정 A의 응답
    await first
    await delay(5)
    assert.equal(user.profile.nickname, MOCK_ACCOUNT_2.nickname, '이전 계정의 응답이 덮어쓰지 않는다')
    assert.equal(user.status, 'success')
  })

  it('계정 A가 보이는 상태에서 다시 로그인하면(로그인 요청 중) 이전 정보를 즉시 비운다', async () => {
    const tab = await signedIn(A)
    const { user } = setup(({ signal }) => tab.api.get('/members/me', { signal }))
    await user.ensureLoaded()
    assert.equal(user.profile.nickname, MOCK_ACCOUNT.nickname)
    const seen = []
    const stop = stub.authSession.subscribe((state) => state.busy === 'logging-in' && seen.push(user.profile))
    await tab.session.login(B)
    stop()
    assert.deepEqual(seen.filter(Boolean), [], '로그인 요청 중에는 이전 계정의 정보가 없다')
    await user.ensureLoaded()
    assert.equal(user.profile.nickname, MOCK_ACCOUNT_2.nickname)
  })
})

describe('저장소 사이의 연결(connectStores)', () => {
  it('같은 pinia에 여러 번 불러도 연결은 하나이고, 해제하면 더 이상 비우지 않는다', async () => {
    const tab = await signedIn()
    const pinia = newPinia()
    const useUser = mods.user.defineUserStore('user-connect', { fetchMe: async () => profileOf('x') })
    const user = useUser(pinia)
    const base = stub.listenerCount()
    const first = mods.connect.connectStores(pinia, { user })
    const afterFirst = stub.listenerCount()
    const second = mods.connect.connectStores(pinia, { user })
    assert.equal(first, second)
    assert.equal(stub.listenerCount(), afterFirst, '두 번째 호출이 구독을 더하지 않는다')
    assert.ok(afterFirst >= base)
    await user.ensureLoaded()
    first()
    await tab.session.logout()
    assert.ok(user.profile, '연결을 풀면 자동으로 비우지 않는다')
    // 다시 맺을 수 있다
    mods.connect.connectStores(pinia, { user })
    await tab.session.login(B)
    assert.equal(user.profile, null)
  })

  it('앱 전체 연결(기본 저장소): 로그아웃하면 user·notification이 함께 비워진다', async () => {
    const tab = await signedIn()
    const pinia = newPinia()
    mods.connect.connectStores(pinia)
    const user = mods.user.useUserStore(pinia)
    user.replace(profileOf('기본 저장소'))
    assert.equal(user.profile.nickname, '기본 저장소')
    const notifications = mods.notification.useNotificationStore(pinia)
    assert.equal(notifications.active, true)
    await tab.session.logout()
    assert.equal(user.profile, null)
    assert.equal(notifications.active, false)
    assert.equal(notifications.unread.count, null)
  })
})

describe('notification 저장소: 한 번만 만들고 정리한다', () => {
  function fakeDeps() {
    const calls = { unread: 0, streamsCreated: 0, started: 0, stopped: 0, subscribes: 0, unsubscribes: 0, timers: new Set() }
    const session = {
      getState: () => stub.authSession.getState(),
      subscribe(fn) {
        calls.subscribes += 1
        const off = stub.authSession.subscribe(fn)
        return () => {
          calls.unsubscribes += 1
          off()
        }
      },
    }
    let nextTimer = 0
    const timers = {
      setTimeout: () => {
        nextTimer += 1
        calls.timers.add(nextTimer)
        return nextTimer
      },
      clearTimeout: (id) => calls.timers.delete(id),
    }
    const api = {
      unreadCount: async () => {
        calls.unread += 1
        return 3
      },
      list: async () => ({ content: [], nextCursor: null, hasNext: false }),
      markRead: async () => {},
      readAll: async () => {},
    }
    const createStream = () => {
      calls.streamsCreated += 1
      return { start: () => (calls.started += 1), stop: () => (calls.stopped += 1) }
    }
    return { calls, deps: () => ({ api, session, timers, createStream }) }
  }

  it('같은 pinia의 어느 곳에서 불러도 같은 저장소이며 세션 구독·스트림·폴링 타이머는 하나뿐이다', async () => {
    const tab = await signedIn()
    const { calls, deps } = fakeDeps()
    const pinia = newPinia()
    const useStore = mods.notification.defineNotificationStore('notification-test', deps)
    const a = useStore(pinia)
    const b = useStore(pinia)
    assert.equal(a, b)
    await delay(5)
    assert.equal(calls.subscribes, 1)
    assert.equal(calls.streamsCreated, 1)
    assert.equal(calls.started, 1)
    assert.equal(calls.unread, 1)
    assert.equal(calls.timers.size, 1, '폴링 타이머 하나')
    assert.equal(a.active, true)
    assert.equal(a.unread.count, 3)
    // 같은 로그인에서 토큰이 갱신돼도 스트림을 다시 만들지 않는다
    await tab.session.refresh()
    assert.equal(calls.streamsCreated, 1)
    assert.equal(calls.started, 1)
  })

  it('로그아웃하면 값·스트림·타이머를 정리하고, 해제하면 구독도 끊는다', async () => {
    const tab = await signedIn()
    const { calls, deps } = fakeDeps()
    const pinia = newPinia()
    const store = mods.notification.defineNotificationStore('notification-test2', deps)(pinia)
    await delay(5)
    assert.equal(store.unread.count, 3)
    const stoppedBefore = calls.stopped
    await tab.session.logout()
    assert.equal(store.active, false)
    assert.equal(store.unread.count, null)
    assert.equal(calls.stopped, stoppedBefore + 1, '로그아웃에서 연결을 한 번 끊는다')
    assert.equal(calls.timers.size, 0)
    disposePinia(pinia)
    assert.equal(calls.unsubscribes, calls.subscribes)
    assert.equal(calls.timers.size, 0)
  })

  it('다른 계정으로 로그인하면 이전 계정의 알림 값을 비우고 새로 시작한다 (스트림은 계정마다 하나)', async () => {
    const tab = await signedIn(A)
    const { calls, deps } = fakeDeps()
    const pinia = newPinia()
    const store = mods.notification.defineNotificationStore('notification-test3', deps)(pinia)
    await delay(5)
    assert.equal(calls.started, 1)
    const stoppedBefore = calls.stopped
    const seenDuringLogin = []
    const stop = stub.authSession.subscribe((state) => state.busy === 'logging-in' && seenDuringLogin.push(store.unread.count))
    await tab.session.login(B)
    stop()
    await delay(5)
    assert.ok(seenDuringLogin.length > 0 && seenDuringLogin.every((count) => count === null), '로그인 요청 중에는 이전 계정의 수가 없다')
    assert.equal(calls.started, 2)
    assert.ok(calls.stopped > stoppedBefore, '이전 계정의 연결을 끊었다 (끊기는 시작 전에도 불려 여러 번일 수 있으나 시작은 계정마다 한 번)')
    assert.equal(calls.timers.size, 1)
  })
})

describe('priceCatalog 저장소: 지역·품목 기준 데이터', () => {
  const REGIONS = [{ regionCode: 'SEOUL', name: '서울' }]
  const ITEMS = [{ itemId: 1, name: '사과' }]

  function setup({ regions = async () => REGIONS, items = async () => ITEMS, staleMs, clock } = {}) {
    const pinia = newPinia()
    const counts = { regions: 0, items: 0, signals: [] }
    const api = {
      getRegions: async ({ signal }) => {
        counts.regions += 1
        counts.signals.push(signal)
        return regions({ signal })
      },
      getItems: async ({ region, signal }) => {
        counts.items += 1
        counts.signals.push(signal)
        return items({ region, signal })
      },
      getLatest: async () => 'latest-passthrough',
    }
    const source = { kind: 'mock', scenario: 'normal', api }
    const catalog = mods.catalog.definePriceCatalogStore(`catalog-${pinias.length}`, { now: clock, staleMs })(pinia)
    return { catalog, counts, source, pinia }
  }

  it('같은 기준 데이터를 두 화면이 요청해도 한 번만 받는다 (순서대로·동시에)', async () => {
    const { catalog, counts, source } = setup()
    const [r1, r2] = await Promise.all([catalog.getRegions(source), catalog.getRegions(source)])
    assert.deepEqual([r1, r2], [REGIONS, REGIONS])
    assert.equal(await catalog.getRegions(source), REGIONS)
    assert.equal(counts.regions, 1)
    await catalog.getItems(source, { region: 'SEOUL' })
    await catalog.getItems(source, { region: 'SEOUL' })
    assert.equal(counts.items, 1)
    await catalog.getItems(source, { region: 'BUSAN' })
    assert.equal(counts.items, 2, '지역마다 따로')
  })

  it('소스(kind·시나리오)가 다르면 공유하지 않는다', async () => {
    const { catalog, counts, source } = setup()
    await catalog.getRegions(source)
    await catalog.getRegions({ ...source, scenario: 'error' })
    await catalog.getRegions({ ...source, kind: 'live', scenario: null })
    assert.equal(counts.regions, 3)
  })

  it('오래된 데이터(5분)는 다시 받는다', async () => {
    let time = 1_000
    const { catalog, counts, source } = setup({ clock: () => time })
    await catalog.getRegions(source)
    time += mods.catalog.CATALOG_STALE_MS - 1
    await catalog.getRegions(source)
    assert.equal(counts.regions, 1)
    time += 1
    await catalog.getRegions(source)
    assert.equal(counts.regions, 2)
  })

  it('실패는 저장하지 않아 재시도가 새로 요청한다. 빈 목록·잘못된 응답도 저장하지 않는다', async () => {
    let mode = 'fail'
    const { catalog, counts, source } = setup({
      regions: async () => {
        if (mode === 'fail') throw Object.assign(new Error('boom'), { status: 503 })
        if (mode === 'empty') return []
        if (mode === 'bad') return { not: 'array' }
        return REGIONS
      },
    })
    await assert.rejects(catalog.getRegions(source), { status: 503 })
    mode = 'empty'
    assert.deepEqual(await catalog.getRegions(source), [])
    mode = 'bad'
    assert.deepEqual(await catalog.getRegions(source), { not: 'array' })
    mode = 'ok'
    assert.deepEqual(await catalog.getRegions(source), REGIONS)
    assert.equal(counts.regions, 4)
    await catalog.getRegions(source)
    assert.equal(counts.regions, 4, '성공한 뒤에는 저장된다')
  })

  it('중단: 한 호출자가 중단해도 같은 요청을 기다리는 다른 호출자는 영향이 없다', async () => {
    const gate = deferred()
    const { catalog, counts, source } = setup({ regions: () => gate.promise })
    const first = new AbortController()
    const p1 = catalog.getRegions(source, { signal: first.signal })
    const p2 = catalog.getRegions(source)
    first.abort()
    await assert.rejects(p1, { name: 'AbortError' })
    assert.equal(counts.signals[0].aborted, false, '기다리는 호출자가 남아 있으면 요청은 계속된다')
    gate.resolve(REGIONS)
    assert.deepEqual(await p2, REGIONS)
    assert.equal(counts.regions, 1)
  })

  it('중단: 기다리는 호출자가 모두 떠나면 실제 요청도 취소하고, 저장하지 않으며, 다음 호출이 새로 요청한다', async () => {
    let hang = true
    const { catalog, counts, source } = setup({
      regions: ({ signal }) =>
        hang
          ? new Promise((resolve, reject) => {
              signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
            })
          : REGIONS,
    })
    const a = new AbortController()
    const b = new AbortController()
    const p1 = catalog.getRegions(source, { signal: a.signal })
    const p2 = catalog.getRegions(source, { signal: b.signal })
    a.abort()
    assert.equal(counts.signals[0].aborted, false)
    b.abort()
    await assert.rejects(p1, { name: 'AbortError' })
    await assert.rejects(p2, { name: 'AbortError' })
    assert.equal(counts.signals[0].aborted, true)
    const pre = new AbortController()
    pre.abort()
    await assert.rejects(catalog.getRegions(source, { signal: pre.signal }), { name: 'AbortError' })
    assert.equal(counts.regions, 1, '이미 중단된 신호로는 요청하지 않는다')
    hang = false
    assert.deepEqual(await catalog.getRegions(source), REGIONS)
    assert.equal(counts.regions, 2, '취소된 요청은 저장되지 않아 새로 요청한다')
  })

  it('중단: 마지막 대기자가 중단한 직후(거절 전파 전, 마이크로태스크 뒤)에 같은 키를 다시 요청하면 새 요청이 나가고 정상 결과를 받는다', async () => {
    const hangs = (signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    for (const ticks of [0, 1, 2]) {
      let hang = true
      const { catalog, counts, source } = setup({ regions: ({ signal }) => (hang ? hangs(signal) : REGIONS), items: ({ signal }) => (hang ? hangs(signal) : ITEMS) })
      const a = new AbortController()
      const p1 = catalog.getRegions(source, { signal: a.signal })
      const i1 = catalog.getItems(source, { region: 'SEOUL', signal: a.signal })
      p1.catch(() => {})
      i1.catch(() => {})
      a.abort()
      for (let i = 0; i < ticks; i += 1) await Promise.resolve()
      hang = false
      // 같은 틱(ticks=0) 또는 마이크로태스크 한두 번 뒤: 자기 신호는 살아 있다.
      const live = new AbortController()
      assert.deepEqual(await catalog.getRegions(source, { signal: live.signal }), REGIONS, `ticks=${ticks}`)
      assert.deepEqual(await catalog.getItems(source, { region: 'SEOUL', signal: live.signal }), ITEMS, `ticks=${ticks}`)
      assert.equal(counts.regions, 2, '취소된 요청에 합류하지 않고 새 요청을 보낸다')
      assert.equal(counts.items, 2)
      await assert.rejects(p1, { name: 'AbortError' })
      await assert.rejects(i1, { name: 'AbortError' })
      // 취소된 옛 요청의 뒤늦은 정리가 새 요청의 진행 중 항목을 지우지 않는다: 저장된 값을 쓴다.
      await catalog.getRegions(source)
      assert.equal(counts.regions, 2)
    }
  })

  it('중단: 새 요청이 진행 중일 때 옛 취소 요청의 정리가 새 요청 공유를 깨지 않는다', async () => {
    const hangs = (signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    const second = deferred()
    let n = 0
    const { catalog, counts, source } = setup({ regions: ({ signal }) => ((n += 1), n === 1 ? hangs(signal) : second.promise) })
    const a = new AbortController()
    const p1 = catalog.getRegions(source, { signal: a.signal })
    p1.catch(() => {})
    a.abort()
    const p2 = catalog.getRegions(source)
    await Promise.resolve()
    await Promise.resolve()
    const p3 = catalog.getRegions(source) // 옛 요청의 거절 정리가 끝난 뒤에도 p2의 요청을 공유한다
    second.resolve(REGIONS)
    assert.deepEqual(await p2, REGIONS)
    assert.deepEqual(await p3, REGIONS)
    assert.equal(counts.regions, 2)
  })

  it('apiFor: I-0·I-1만 저장소를 거치고 나머지는 소스 그대로다', async () => {
    const { catalog, counts, source } = setup()
    const api = catalog.apiFor(source)
    await api.getRegions({ signal: undefined })
    await api.getRegions({})
    await api.getItems({ region: 'SEOUL' })
    await api.getItems({ region: 'SEOUL' })
    assert.equal(counts.regions, 1)
    assert.equal(counts.items, 1)
    assert.equal(await api.getLatest({ region: 'SEOUL' }), 'latest-passthrough')
    catalog.invalidate()
    await api.getRegions({})
    assert.equal(counts.regions, 2)
  })
})

describe('priceCatalog + usePriceExplorer: 홈 → 가격', () => {
  it('홈과 가격 화면의 탐색기가 차례로 열려도 지역·품목 목록(I-0·I-1)은 한 번만 요청하고, 나머지 요청은 화면마다 한다', async () => {
    const { effectScope } = await import('vue')
    const { usePriceExplorer } = await vite.ssrLoadModule('/src/features/prices/usePriceExplorer.js')
    const pinia = newPinia()
    const catalog = mods.catalog.definePriceCatalogStore('catalog-explorer')(pinia)
    const counts = { regions: 0, items: 0, latest: 0, series: 0, prediction: 0, posts: 0 }
    const api = {
      getRegions: async () => ((counts.regions += 1), [{ regionCode: 'SEOUL', name: '서울' }]),
      getItems: async () => ((counts.items += 1), [{ itemId: 1, name: '사과', unit: 'kg' }]),
      getLatest: async () => ((counts.latest += 1), { items: [], currency: 'KRW' }),
      getSeries: async () => ((counts.series += 1), { prices: [{ date: '2026-12-01', value: 1 }], latest: null }),
      getPredictions: async () => ((counts.prediction += 1), { available: false, predictions: [] }),
      getPosts: async () => ((counts.posts += 1), { content: [] }),
    }
    const source = { kind: 'mock', scenario: 'normal', api }
    const open = async (postsMode) => {
      const scope = effectScope()
      const ex = scope.run(() => usePriceExplorer(catalog.apiFor(source), { postsMode, today: '2026-12-06' }))
      for (let i = 0; i < 50 && (ex.regions.status !== 'success' || ex.series.status === 'loading' || ex.series.status === 'idle'); i += 1) await delay(2)
      assert.equal(ex.regions.status, 'success')
      assert.equal(ex.catalog.value.length, 1)
      assert.equal(ex.regionCode.value, 'SEOUL')
      return scope
    }
    const home = await open('recent')
    home.stop()
    const prices = await open('item')
    prices.stop()
    assert.equal(counts.regions, 1)
    assert.equal(counts.items, 1)
    assert.equal(counts.latest, 2, '최신 개요(I-2)는 옮기지 않는다: 화면마다 요청')
    assert.equal(counts.series, 2)
  })
})

describe('priceCatalog + usePriceExplorer: 홈 → 가격을 빠르게 오간다', () => {
  it('이전 탐색기를 닫은 직후 새 탐색기가 같은 키를 요청해도 오류 없이 불러온다', async () => {
    const { effectScope } = await import('vue')
    const { usePriceExplorer } = await vite.ssrLoadModule('/src/features/prices/usePriceExplorer.js')
    const pinia = newPinia()
    const catalog = mods.catalog.definePriceCatalogStore('catalog-explorer-fast')(pinia)
    const counts = { regions: 0, items: 0 }
    const hangs = (signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    let slow = true
    const api = {
      getRegions: ({ signal }) => ((counts.regions += 1), slow ? hangs(signal) : Promise.resolve([{ regionCode: 'SEOUL', name: '서울' }])),
      getItems: ({ signal }) => ((counts.items += 1), slow ? hangs(signal) : Promise.resolve([{ itemId: 1, name: '사과', unit: 'kg' }])),
      getLatest: async () => ({ items: [], currency: 'KRW' }),
      getSeries: async () => ({ prices: [{ date: '2026-12-01', value: 1 }], latest: null }),
      getPredictions: async () => ({ available: false, predictions: [] }),
      getPosts: async () => ({ content: [] }),
    }
    const source = { kind: 'mock', scenario: 'normal', api }
    const start = (postsMode) => {
      const scope = effectScope()
      const ex = scope.run(() => usePriceExplorer(catalog.apiFor(source), { postsMode, today: '2026-12-06' }))
      return { scope, ex }
    }
    const home = start('recent') // 지역 목록 요청이 걸려 있다
    home.scope.stop() // 홈 → 가격: 이전 탐색기 dispose가 중단하고
    slow = false
    const prices = start('item') // 새 화면이 같은 키를 곧바로 다시 요청한다
    const ex = prices.ex
    for (let i = 0; i < 50 && (ex.regions.status !== 'success' || ex.series.status === 'loading' || ex.series.status === 'idle'); i += 1) await delay(2)
    assert.equal(ex.regions.status, 'success', '오류 패널이 아니라 지역 목록이 보인다')
    assert.equal(ex.regions.error ?? null, null)
    assert.equal(ex.overview.status, 'success')
    assert.equal(ex.catalog.value.length, 1)
    assert.equal(counts.regions, 2, '취소된 요청 뒤에 새 요청이 나갔다')
    prices.scope.stop()
  })
})

describe('pinia 상태로 등록되는 값', () => {
  it('알림 저장소는 getter·함수만 내보내 pinia.state에 상태가 없고, 사용자 저장소는 readonly(ref)가 상태로 등록된다', async () => {
    await signedIn()
    const pinia = newPinia()
    mods.notification.useNotificationStore(pinia)
    mods.user.useUserStore(pinia)
    assert.deepEqual(Object.keys(pinia.state.value.notification ?? {}), [])
    assert.deepEqual(Object.keys(pinia.state.value.user).sort(), ['error', 'profile', 'refreshError', 'status'])
  })
})

describe('토큰이 어떤 저장소 상태에도 없다', () => {
  it('로그인·내 정보·알림·가격 기준 데이터를 모두 채운 pinia 상태에 access token 문자열이 없다', async () => {
    const tab = await signedIn()
    const pinia = newPinia()
    mods.connect.connectStores(pinia)
    const user = mods.user.useUserStore(pinia)
    user.replace(profileOf(MOCK_ACCOUNT.nickname))
    mods.notification.useNotificationStore(pinia)
    const catalog = mods.catalog.usePriceCatalogStore(pinia)
    await catalog.getRegions({ kind: 'mock', scenario: 'normal', api: { getRegions: async () => [{ regionCode: 'SEOUL' }] } })
    const token = tab.session.getAccessToken()
    assert.ok(token && token.length > 8)
    const dumped = JSON.stringify(pinia.state.value)
    assert.ok(dumped.includes(MOCK_ACCOUNT.nickname) && dumped.includes('SEOUL'), '상태가 실제로 채워져 있다')
    assert.ok(!dumped.includes(token), 'access token 문자열이 상태에 없다')
    assert.ok(!dumped.includes(A.password), '비밀번호가 상태에 없다')
    assert.ok(!/"(accessToken|refreshToken|expiresAt|password)"/i.test(dumped), 'accessToken·refreshToken·expiresAt·password 키가 없다')
  })
})
