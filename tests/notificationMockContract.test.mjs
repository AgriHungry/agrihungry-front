import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, afterEach, before, beforeEach, describe, it } from 'node:test'
import { isApiError } from '../src/api/ApiError.js'
import { createNotificationApi } from '../src/features/notifications/notificationApi.js'
import { createNotificationStore } from '../src/features/notifications/notificationStore.js'
import { createAuthMock, MOCK_ACCOUNT, MOCK_ACCOUNT_2 } from '../mock-server/authMock.js'
import { createNotificationMock } from '../mock-server/notificationMock.js'
import { createBrowser, createChannelHub, createTab, delay, flushChannelDeliveries, settleAuthHarness } from './helpers/authHarness.mjs'

/**
 * SCRUM-50: 개발 알림 mock(N-1~N-4)의 계약 형태 + 실제 session/authInterceptors/httpClient(Axios) + 알림 상태를 HTTP로 연결해 확인한다.
 * BE dev 7da2e6e의 계약을 흉내 낸 mock이며 실제 BE 검증이 아니다.
 */
let server
let auth
let notifications
let origin

before(async () => {
  auth = createAuthMock({ availabilityDelayMs: 0 })
  notifications = createNotificationMock({
    authenticate: auth.authenticate,
    memberIdOf: auth.memberIdOf,
    slowDelayMs: 150,
  })
  server = createServer((req, res) => {
    auth
      .handle(req, res, () =>
        notifications.handle(req, res, () => {
          res.statusCode = 404
          res.end()
        }),
      )
      .catch(() => res.destroy())
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
})
after(
  () =>
    new Promise((resolve) => {
      server.closeAllConnections?.()
      server.close(resolve)
    }),
)
beforeEach(() => {
  auth.reset()
  notifications.reset()
})
afterEach(() => settleAuthHarness())

async function loggedIn(account = MOCK_ACCOUNT, browser = createBrowser(origin)) {
  const tab = createTab(browser)
  await tab.session.login({ email: account.email, password: account.password })
  return { ...tab, browser, notificationApi: createNotificationApi(tab.api) }
}

const waitFor = async (check, label) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return
    await delay(5)
  }
  assert.fail(`시간 안에 조건을 만족하지 않음: ${label}`)
}

describe('mock 계약 (N-1~N-4)', () => {
  it('인증 없이 호출하면 401 AUTH_UNAUTHORIZED', async () => {
    const tab = createTab(createBrowser(origin))
    await assert.rejects(createNotificationApi(tab.api).unreadCount(), (e) => isApiError(e) && e.status === 401)
  })

  it('N-1 커서 순회: createdAt·ID 내림차순, 중복·누락 없음, 마지막 nextCursor null', async () => {
    const { notificationApi } = await loggedIn()
    const seen = []
    let cursor
    for (let i = 0; i < 10; i += 1) {
      const page = await notificationApi.list({ cursor, size: 7 })
      seen.push(...page.content)
      if (page.nextCursor === null) break
      cursor = page.nextCursor
    }
    assert.equal(seen.length, 25)
    assert.equal(new Set(seen.map((i) => i.notificationId)).size, 25)
    for (let i = 1; i < seen.length; i += 1) {
      const [a, b] = [seen[i - 1], seen[i]]
      const order = Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.notificationId - b.notificationId
      assert.ok(order > 0, `정렬 위반 ${a.notificationId} → ${b.notificationId}`)
    }
    assert.ok(seen.some((i) => i.target === null), 'D15 가안 확인용 target 없음 항목')
    assert.ok(seen.some((i) => i.actor?.withdrawn), '탈퇴 actor 항목')
  })

  it('다른 회원의 커서·위조 커서는 400 INVALID_CURSOR, 공백 커서는 첫 페이지, size 범위 밖은 400', async () => {
    const a = await loggedIn(MOCK_ACCOUNT)
    const b = await loggedIn(MOCK_ACCOUNT_2)
    const { nextCursor } = await a.notificationApi.list({ size: 5 })
    await assert.rejects(b.notificationApi.list({ cursor: nextCursor, size: 5 }), (e) => e.status === 400 && e.code === 'INVALID_CURSOR')
    await assert.rejects(a.notificationApi.list({ cursor: 'not-a-cursor', size: 5 }), (e) => e.code === 'INVALID_CURSOR')
    assert.equal((await a.notificationApi.list({ cursor: '   ', size: 5 })).content.length, 5)
    await assert.rejects(a.notificationApi.list({ size: 101 }), (e) => e.status === 400 && e.code === 'INVALID_INPUT')
  })

  it('N-3: 본인 알림 200(반복도 200), read:true가 아니면 400, 타인 알림은 404', async () => {
    const a = await loggedIn(MOCK_ACCOUNT)
    const b = await loggedIn(MOCK_ACCOUNT_2)
    const { content } = await a.notificationApi.list({ size: 20 })
    const unread = content.find((i) => !i.read)
    const before = await a.notificationApi.unreadCount()
    assert.equal((await a.notificationApi.markRead(unread.notificationId)).read, true)
    assert.equal((await a.notificationApi.markRead(unread.notificationId)).read, true)
    assert.equal(await a.notificationApi.unreadCount(), before - 1)
    await assert.rejects(a.api.patch(`/notifications/${unread.notificationId}`, { read: false }), (e) => e.status === 400)
    await assert.rejects(b.notificationApi.markRead(unread.notificationId), (e) => e.status === 404 && e.code === 'NOTIFICATION_NOT_FOUND')
  })

  it('N-4: 204 후 미읽음 0, 다른 계정에는 영향 없음', async () => {
    const a = await loggedIn(MOCK_ACCOUNT)
    notifications.control('add')
    const b = await loggedIn(MOCK_ACCOUNT_2)
    assert.ok((await a.notificationApi.unreadCount()) > 0)
    await a.notificationApi.readAll()
    assert.equal(await a.notificationApi.unreadCount(), 0)
    assert.equal(await b.notificationApi.unreadCount(), 0)
    assert.equal((await b.notificationApi.list({ size: 20 })).content.length, 0)
  })

  it('조작 add-late: 전체 읽음 뒤 커밋된 과거 시각 알림은 서버에서 미읽음으로 남는다(가장 최근 알림보다 이른 시각)', async () => {
    const a = await loggedIn(MOCK_ACCOUNT)
    await a.notificationApi.readAll()
    const before = (await a.notificationApi.list({ size: 1 })).content[0]
    assert.equal(notifications.control('add-late'), true)
    assert.equal(await a.notificationApi.unreadCount(), 1)
    const page = (await a.notificationApi.list({ size: 2 })).content
    assert.equal(page[0].notificationId, before.notificationId, '가장 최근 알림은 그대로 맨 위')
    assert.equal(page[1].read, false)
    assert.ok(Date.parse(page[1].createdAt) < Date.parse(before.createdAt))
  })

  it('조작: 503 problem의 내부 detail은 ApiError에만 있고 code로 분류된다, 연결 끊김은 network', async () => {
    const a = await loggedIn()
    notifications.control('fail-503', 'count')
    await assert.rejects(a.notificationApi.unreadCount(), (e) => e.status === 503 && e.code === 'AUTH_STATE_UNAVAILABLE')
    notifications.control('fail-network', 'list')
    await assert.rejects(a.notificationApi.list({ size: 5 }), (e) => isApiError(e) && e.kind === 'network')
  })

  it('만료된 access는 공통 재발급 후 한 번 다시 보낸다 (AUTH_TOKEN_EXPIRED)', async () => {
    const a = await loggedIn()
    auth.control('expire-access')
    assert.equal(typeof (await a.notificationApi.unreadCount()), 'number')
  })
})

describe('알림 상태 + 실제 인증 세션 (계정 전환)', () => {
  it('A 로그인 → 목록 → 로그아웃 → B 로그인: A의 늦은 응답이 B에 남지 않는다', async () => {
    const browser = createBrowser(origin)
    const tab = createTab(browser)
    const store = createNotificationStore({ api: createNotificationApi(tab.api), session: tab.session })
    try {
      store.openList()
      await tab.session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
      await waitFor(() => store.listStatus.value === 'success' && store.unread.value.count !== null, 'A 목록')
      assert.equal(store.items.value.length, 20)
      assert.ok(store.unread.value.count > 0)

      // A의 다음 페이지·미읽음 요청을 느리게 만든 뒤 바로 로그아웃하고 B로 로그인
      notifications.control('slow', 'list')
      notifications.control('slow', 'count')
      store.loadMore()
      store.refreshUnread()
      const out = await tab.session.logout()
      assert.equal(out.ok, true)
      assert.equal(store.items.value.length, 0)
      assert.equal(store.unread.value.count, null)
      await tab.session.login({ email: MOCK_ACCOUNT_2.email, password: MOCK_ACCOUNT_2.password })
      await waitFor(() => store.listStatus.value === 'empty' && store.unread.value.count === 0, 'B 빈 목록')
      await delay(250) // A의 느린 응답이 도착할 시간
      assert.equal(store.items.value.length, 0)
      assert.equal(store.unread.value.count, 0)
      assert.equal(store.listStatus.value, 'empty')
    } finally {
      store.dispose()
    }
  })

  it('전체 읽음 후 배지 0, 다시 열어도 모두 읽음', async () => {
    const tab = createTab(createBrowser(origin))
    const store = createNotificationStore({ api: createNotificationApi(tab.api), session: tab.session })
    try {
      await tab.session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
      store.openList()
      await waitFor(() => store.listStatus.value === 'success', '목록')
      assert.equal((await store.markAllRead()).ok, true)
      await waitFor(() => store.unread.value.count === 0, '미읽음 0')
      assert.ok(store.items.value.every((i) => i.read))
      store.closeList()
      store.openList()
      await waitFor(() => store.listStatus.value === 'success', '다시 열기')
      assert.ok(store.items.value.every((i) => i.read))
    } finally {
      store.dispose()
    }
  })
})

describe('미읽음 수 폴링 + 실제 인증 세션 (SSE 연동 전 대체)', () => {
  const POLL_MS = 30 // 실제 간격(60초 가안) 대신 짧게

  function pollingStore(tab) {
    const api = createNotificationApi(tab.api)
    const counter = { calls: 0 }
    const counted = {
      ...api,
      unreadCount(options) {
        counter.calls += 1
        return api.unreadCount(options)
      },
    }
    const store = createNotificationStore({ api: counted, session: tab.session, unreadPollMs: POLL_MS })
    return { store, counter }
  }

  it('탭마다 따로 폴링하고, 다른 탭에서 로그아웃하면 두 탭 모두 폴링을 멈춘다', async () => {
    const browser = createBrowser(origin)
    const hub = createChannelHub()
    const tabA = createTab(browser, { hub })
    const tabB = createTab(browser, { hub })
    await tabA.session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
    await flushChannelDeliveries()
    await tabB.session.initialize()
    const a = pollingStore(tabA)
    const b = pollingStore(tabB)
    try {
      await waitFor(() => a.counter.calls >= 3 && b.counter.calls >= 3, '두 탭 각각 주기 조회')
      assert.ok(a.store.unread.value.count > 0)
      assert.equal((await tabA.session.logout()).ok, true)
      await flushChannelDeliveries()
      await waitFor(() => tabB.session.getState().status === 'anonymous', '다른 탭 세션 종료 전달')
      const stopped = { a: a.counter.calls, b: b.counter.calls }
      await delay(POLL_MS * 5)
      assert.deepEqual({ a: a.counter.calls, b: b.counter.calls }, stopped, '로그아웃 뒤 추가 요청 없음')
      assert.equal(a.store.unread.value.count, null)
      assert.equal(b.store.unread.value.count, null)
    } finally {
      a.store.dispose()
      b.store.dispose()
    }
  })

  it('access 만료는 재발급 뒤 계속 폴링하고, 서버가 세션을 폐기하면 세션 종료와 함께 폴링이 멈춘다', async () => {
    const tab = createTab(createBrowser(origin))
    await tab.session.login({ email: MOCK_ACCOUNT.email, password: MOCK_ACCOUNT.password })
    const { store, counter } = pollingStore(tab)
    try {
      await waitFor(() => store.unread.value.status === 'ready', '첫 조회')
      auth.control('expire-access')
      const before = counter.calls
      await waitFor(() => counter.calls >= before + 2 && store.unread.value.status === 'ready', '재발급 뒤 계속 조회')
      assert.equal(tab.session.getState().status, 'authenticated')

      auth.control('revoke-all')
      await waitFor(() => tab.session.getState().status === 'anonymous', '세션 종료')
      const stopped = counter.calls
      await delay(POLL_MS * 5)
      assert.equal(counter.calls, stopped, '폐기된 세션으로 반복 요청하지 않는다')
      assert.equal(store.unread.value.count, null)
    } finally {
      store.dispose()
    }
  })
})
