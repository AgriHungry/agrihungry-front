import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { UNREAD_POLL_INTERVAL_MS, createNotificationStore } from '../src/features/notifications/notificationStore.js'

/**
 * SCRUM-50 알림 상태: 계정 경계·늦은 응답·중복 클릭·전체 읽음 경계·오류 처리.
 * API는 응답 시점을 직접 정하는 대역을 쓴다(각 호출이 deferred를 남긴다).
 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function fakeSession(initial = { status: 'anonymous', busy: null }) {
  let state = initial
  const listeners = new Set()
  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    set(patch) {
      state = { ...state, ...patch }
      for (const fn of listeners) fn(state)
    },
  }
}

/** ignoreAbort: 취소를 무시하고 나중에라도 응답하는 서버(늦은 응답 재현). 기본은 취소 시 AbortError */
function fakeApi({ ignoreAbort = false } = {}) {
  const calls = { list: [], unreadCount: [], markRead: [], readAll: [] }
  const make = (name) => (...args) => {
    const d = deferred()
    const signal = (name === 'list' ? args[0] : name === 'markRead' ? args[1] : args[0])?.signal
    if (!ignoreAbort) signal?.addEventListener('abort', () => d.reject(new DOMException('aborted', 'AbortError')), { once: true })
    calls[name].push({ args, ...d })
    return d.promise
  }
  return {
    calls,
    list: make('list'),
    unreadCount: make('unreadCount'),
    markRead: make('markRead'),
    readAll: make('readAll'),
  }
}

const n = (id, { read = false, minutesAgo = id } = {}) => ({
  notificationId: id,
  type: 'COMMENT',
  actor: { memberId: 5, nickname: '초보농부', withdrawn: false },
  target: { type: 'POST', postId: 101, commentId: 500 + id },
  message: `알림 ${id}`,
  read,
  createdAt: new Date(Date.parse('2026-12-01T12:00:00+09:00') - minutesAgo * 60_000).toISOString(),
})

/** 직접 진행시키는 타이머(setTimeout/clearTimeout 대역). 실제 시간은 흐르지 않는다. */
function fakeTimers() {
  let now = 0
  let nextId = 0
  const tasks = new Map()
  return {
    setTimeout(fn, ms) {
      const id = ++nextId
      tasks.set(id, { fn, at: now + ms })
      return id
    },
    clearTimeout(id) {
      tasks.delete(id)
    },
    get pending() {
      return tasks.size
    },
    /** ms만큼 시간을 보내며 만기된 타이머를 시각 순서대로 실행 */
    advance(ms) {
      const until = now + ms
      for (;;) {
        const due = [...tasks].filter(([, t]) => t.at <= until).sort((x, y) => x[1].at - y[1].at)[0]
        if (!due) break
        tasks.delete(due[0])
        now = due[1].at
        due[1].fn()
      }
      now = until
    },
  }
}

const POLL = 60_000

function setup(state = { status: 'authenticated', busy: null }, apiOptions, storeOptions = {}) {
  const api = fakeApi(apiOptions)
  const session = fakeSession(state)
  const timers = fakeTimers()
  const store = createNotificationStore({ api, session, pageSize: 2, unreadPollMs: POLL, timers, ...storeOptions })
  return { api, session, store, timers }
}

describe('로그인 상태와 호출', () => {
  it('비로그인·초기화 중에는 N-1·N-2를 호출하지 않는다', async () => {
    const { api, store } = setup({ status: 'initializing', busy: null })
    store.openList()
    await store.markAllRead()
    await store.markRead(n(1))
    assert.equal(api.calls.list.length + api.calls.unreadCount.length + api.calls.readAll.length + api.calls.markRead.length, 0)
    assert.equal(store.active.value, false)
  })

  it('로그인 시 N-2를 조회하고, 알림 화면을 연 상태면 N-1 첫 페이지를 cursor 없이 요청한다', async () => {
    const { api, session, store } = setup({ status: 'anonymous', busy: null })
    store.openList()
    session.set({ status: 'authenticated' })
    assert.equal(api.calls.unreadCount.length, 1)
    assert.equal(api.calls.list.length, 1)
    assert.equal(api.calls.list[0].args[0].cursor, undefined)
    api.calls.unreadCount[0].resolve(3)
    api.calls.list[0].resolve({ content: [n(1), n(2)], nextCursor: 'c1' })
    await tick()
    assert.equal(store.unread.value.count, 3)
    assert.deepEqual(store.items.value.map((i) => i.notificationId), [1, 2])
    assert.equal(store.hasMore.value, true)
    store.loadMore()
    store.loadMore() // 중복 조작은 같은 요청 공유
    assert.equal(api.calls.list.length, 2)
    assert.equal(api.calls.list[1].args[0].cursor, 'c1', 'nextCursor를 그대로 전달')
  })
})

describe('계정 경계와 늦은 응답', () => {
  it('로그아웃하면 목록·미읽음 수를 비우고, 로그아웃 전 요청의 늦은 응답은 버린다', async () => {
    const { api, session, store } = setup()
    store.openList()
    const count = api.calls.unreadCount.at(-1)
    const page = api.calls.list.at(-1)
    session.set({ status: 'anonymous' })
    count.resolve(9)
    page.resolve({ content: [n(1)], nextCursor: null })
    await tick()
    assert.equal(store.unread.value.count, null)
    assert.equal(store.items.value.length, 0)
    assert.equal(store.listStatus.value, 'idle')
  })

  it('계정 A → B 전환: A의 늦은 응답이 B 화면에 나타나지 않는다', async () => {
    const { api, session, store } = setup()
    store.openList()
    const aCount = api.calls.unreadCount.at(-1)
    const aPage = api.calls.list.at(-1)
    session.set({ status: 'anonymous' })
    session.set({ status: 'authenticated' }) // B로 로그인
    const bCount = api.calls.unreadCount.at(-1)
    const bPage = api.calls.list.at(-1)
    assert.notEqual(bCount, aCount)
    bCount.resolve(0)
    bPage.resolve({ content: [], nextCursor: null })
    await tick()
    aCount.resolve(7)
    aPage.resolve({ content: [n(1)], nextCursor: null })
    await tick()
    assert.equal(store.unread.value.count, 0)
    assert.equal(store.items.value.length, 0)
    assert.equal(store.listStatus.value, 'empty')
  })

  it('로그인 상태에서 다시 로그인을 시작하면(busy logging-in) 이전 계정 상태를 바로 비운다', async () => {
    const { api, session, store } = setup()
    store.openList()
    api.calls.unreadCount.at(-1).resolve(4)
    api.calls.list[0].resolve({ content: [n(1)], nextCursor: null })
    await tick()
    session.set({ busy: 'logging-in' })
    assert.equal(store.items.value.length, 0)
    assert.equal(store.unread.value.count, null)
    session.set({ busy: null })
    assert.equal(api.calls.list.length, 2, '새 계정으로 다시 불러온다')
  })

  it('계정 전환 전에 보낸 읽음 요청 결과는 새 계정 상태에 반영하지 않는다', async () => {
    const { api, session, store } = setup()
    store.openList()
    api.calls.list[0].resolve({ content: [n(1)], nextCursor: null })
    await tick()
    const pending = store.markRead(store.items.value[0])
    session.set({ status: 'anonymous' })
    session.set({ status: 'authenticated' })
    api.calls.markRead[0].resolve(n(1, { read: true }))
    assert.deepEqual(await pending, { ok: false, reason: 'stale' })
    assert.equal(store.pendingIds.value.size, 0)
  })
})

describe('읽음 처리', () => {
  async function loaded(items = [n(1), n(2)], nextCursor = 'c1') {
    const ctx = setup()
    ctx.store.openList()
    ctx.api.calls.unreadCount.at(-1).resolve(items.filter((i) => !i.read).length)
    ctx.api.calls.list[0].resolve({ content: items, nextCursor })
    await tick()
    return ctx
  }

  it('같은 알림 중복 클릭은 요청 하나를 공유하고, 성공 후 읽음 표시와 N-2 재조회', async () => {
    const { api, store } = await loaded()
    const item = store.items.value[0]
    const countCalls = api.calls.unreadCount.length
    const a = store.markRead(item)
    const b = store.markRead(item)
    assert.equal(a, b)
    assert.equal(api.calls.markRead.length, 1)
    assert.equal(store.pendingIds.value.has(1), true)
    api.calls.markRead[0].resolve(n(1, { read: true }))
    assert.deepEqual(await a, { ok: true })
    assert.equal(store.items.value[0].read, true)
    assert.equal(api.calls.unreadCount.length, countCalls + 1, '읽음 뒤 N-2 재조회')
    assert.deepEqual(await store.markRead(store.items.value[0]), { ok: true, reason: 'already-read' })
    assert.equal(api.calls.markRead.length, 1)
  })

  it('404(없는·타인 알림)는 대상 없음 안내로 바꾸고 다시 요청하지 않는다', async () => {
    const { api, store } = await loaded()
    const p = store.markRead(store.items.value[0])
    api.calls.markRead[0].reject(new ApiError({ kind: 'http', status: 404, code: 'NOTIFICATION_NOT_FOUND', problem: true }))
    assert.deepEqual(await p, { ok: false, reason: 'gone' })
    assert.equal(store.itemErrors.value.get(1).kind, 'gone')
    assert.equal(store.items.value[0].read, false)
    await store.markRead(store.items.value[0])
    assert.equal(api.calls.markRead.length, 1)
  })

  for (const [label, error, kind] of [
    ['503', new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE', problem: true, detail: 'mock-internal: x' }), 'unavailable'],
    ['403', new ApiError({ kind: 'http', status: 403, code: 'AUTH_FORBIDDEN', problem: true }), 'forbidden'],
    ['네트워크', new ApiError({ kind: 'network' }), 'network'],
  ]) {
    it(`${label} 실패는 읽지 않음 상태를 유지하고 다시 시도할 수 있다 (서버 원문 미노출)`, async () => {
      const { api, store } = await loaded()
      const p = store.markRead(store.items.value[0])
      api.calls.markRead[0].reject(error)
      assert.deepEqual(await p, { ok: false, reason: kind })
      assert.equal(store.items.value[0].read, false)
      assert.equal(store.itemErrors.value.get(1).kind, 'error')
      assert.ok(!store.feedback.value.includes('mock-internal'))
      store.markRead(store.items.value[0])
      assert.equal(api.calls.markRead.length, 2)
    })
  }

  it('전체 읽음: 중복 클릭은 요청 하나를 공유하고, 성공하면 요청 전에 받은 항목을 읽음으로 확정한 뒤 서버에서 목록·N-2를 다시 받는다', async () => {
    const { api, store } = await loaded([n(1), n(2)], 'c1')
    const a = store.markAllRead()
    const b = store.markAllRead()
    assert.equal(a, b)
    assert.equal(api.calls.readAll.length, 1)
    const listCalls = api.calls.list.length
    const countCalls = api.calls.unreadCount.length
    api.calls.readAll[0].resolve(null)
    assert.deepEqual(await a, { ok: true })
    assert.ok(store.items.value.every((i) => i.read), '응답 직후 화면에 있던 항목은 바로 읽음')
    assert.equal(api.calls.list.length, listCalls + 1, '첫 페이지 재조회')
    assert.equal(api.calls.list.at(-1).args[0].cursor, undefined)
    assert.equal(api.calls.unreadCount.length, countCalls + 1, 'N-2 재조회')
    assert.equal(store.listStatus.value, 'success', '재조회 중에도 목록을 비우지 않는다')
    assert.equal(store.feedback.value, '모든 알림을 읽음으로 표시했습니다.')
  })

  it('단건 읽음 실패 안내는 전체 읽음 성공 후 지우고, 없는 알림(404) 안내는 유지한다', async () => {
    const { api, store } = await loaded()
    const p1 = store.markRead(store.items.value[0])
    api.calls.markRead[0].reject(new ApiError({ kind: 'network' }))
    await p1
    const p2 = store.markRead(store.items.value[1])
    api.calls.markRead[1].reject(new ApiError({ kind: 'http', status: 404, code: 'NOTIFICATION_NOT_FOUND', problem: true }))
    await p2
    assert.match(store.itemErrors.value.get(1).message, /^읽음 처리에 실패했습니다/)
    const all = store.markAllRead()
    api.calls.readAll[0].resolve(null)
    await all
    assert.equal(store.itemErrors.value.has(1), false)
    assert.equal(store.itemErrors.value.get(2).kind, 'gone')
  })

  it('전체 읽음 실패는 오류 상태로 남고 항목은 읽지 않음 유지', async () => {
    const { api, store } = await loaded()
    const p = store.markAllRead()
    api.calls.readAll[0].reject(new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE', problem: true }))
    assert.equal((await p).ok, false)
    assert.equal(store.readAllState.value.status, 'error')
    assert.ok(store.items.value.every((i) => !i.read))
  })
})

describe('전체 읽음과 서버 처리 범위 (N-4 경합)', () => {
  // BE: 알림은 원천 쓰기 트랜잭션 안에서 저장(createdAt은 커밋 전 시각), 전체 읽음은 created_at <= 처리 시각,
  // createdAt은 마이크로초까지 직렬화(ISO_OFFSET_DATE_TIME). 204에는 처리 범위 정보가 없다.
  const at = (createdAt, id, read = false) => ({ ...n(id, { read }), createdAt })
  const state = (store) => store.items.value.map((i) => `${i.notificationId}:${i.read ? 'R' : 'U'}`)

  for (const ignoreAbort of [false, true]) {
    const label = ignoreAbort ? ' (취소를 무시하는 서버)' : ''
    async function loaded(items, nextCursor = null) {
      const ctx = setup(undefined, { ignoreAbort })
      ctx.store.openList()
      ctx.api.calls.unreadCount.at(-1).resolve(items.filter((i) => !i.read).length)
      ctx.api.calls.list[0].resolve({ content: items, nextCursor })
      await tick()
      return ctx
    }

    it(`늦게 커밋된 과거 시각 알림: 서버가 미읽음으로 돌려주면 미읽음으로 남는다${label}`, async () => {
      // 화면: 12:00(1), 11:50(2). 11:55 알림(7)은 원천 트랜잭션이 전체 읽음 처리 뒤에 커밋됐다.
      const { api, store } = await loaded([at('2026-12-01T12:00:00.000000+09:00', 1), at('2026-12-01T11:50:00.000000+09:00', 2)])
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      api.calls.unreadCount.at(-1).resolve(1)
      api.calls.list.at(-1).resolve({
        content: [
          at('2026-12-01T12:00:00.000000+09:00', 1, true),
          at('2026-12-01T11:55:00.000000+09:00', 7, false),
          at('2026-12-01T11:50:00.000000+09:00', 2, true),
        ],
        nextCursor: null,
      })
      await tick()
      assert.deepEqual(state(store), ['1:R', '7:U', '2:R'])
      assert.equal(store.unread.value.count, 1)
      assert.equal(store.hasUnreadLoaded.value, true)
      // 화면을 나갔다 다시 들어와도(목록 재생성) 서버 값 그대로
      store.closeList()
      store.openList()
      api.calls.list.at(-1).resolve({ content: [at('2026-12-01T11:55:00.000000+09:00', 7, false)], nextCursor: null })
      await tick()
      assert.deepEqual(state(store), ['7:U'])
    })

    it(`전체 읽음 뒤 화면 재진입: 서버가 미읽음으로 준 과거 시각·같은 밀리초 알림을 시각으로 추정해 읽음 처리하지 않는다${label}`, async () => {
      const { api, store } = await loaded([at('2026-12-01T12:00:00.123100+09:00', 1), at('2026-12-01T11:50:00.000000+09:00', 2)])
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      store.closeList()
      store.openList()
      api.calls.list.at(-1).resolve({
        content: [
          at('2026-12-01T12:00:00.123900+09:00', 8, false), // 같은 ms, 더 늦은 µs: 처리 뒤 생성
          at('2026-12-01T12:00:00.123100+09:00', 1, true),
          at('2026-12-01T11:55:00.000000+09:00', 7, false), // 과거 시각, 처리 뒤 커밋
          at('2026-12-01T11:50:00.000000+09:00', 2, true),
        ],
        nextCursor: null,
      })
      await tick()
      assert.deepEqual(state(store), ['8:U', '1:R', '7:U', '2:R'])
      assert.equal(store.hasUnreadLoaded.value, true)
      // 서버가 미읽음으로 준 항목은 단건 읽음 요청도 그대로 보낸다(이미 읽음으로 건너뛰지 않음)
      store.markRead(store.items.value[2])
      assert.equal(api.calls.markRead.length, 1)
    })

    it(`같은 밀리초·다른 마이크로초의 새 알림은 미읽음으로 남는다${label}`, async () => {
      const { api, store } = await loaded([at('2026-12-01T12:00:00.123100+09:00', 1)])
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      api.calls.list.at(-1).resolve({
        content: [at('2026-12-01T12:00:00.123900+09:00', 8, false), at('2026-12-01T12:00:00.123100+09:00', 1, true)],
        nextCursor: null,
      })
      await tick()
      assert.deepEqual(state(store), ['8:U', '1:R'])
    })

    it(`전체 읽음 뒤 다음 페이지의 미읽음 항목(처리 뒤 커밋된 과거 시각)도 서버 값 그대로${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], 'c1')
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      api.calls.list.at(-1).resolve({ content: [n(1, { read: true }), n(2, { read: true })], nextCursor: 'c2' })
      await tick()
      store.loadMore()
      assert.equal(api.calls.list.at(-1).args[0].cursor, 'c2', '재조회한 첫 페이지의 커서로 이어서')
      api.calls.list.at(-1).resolve({ content: [n(3, { read: false }), n(4, { read: true })], nextCursor: null })
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R', '3:U', '4:R'])
      assert.equal(store.hasMore.value, false)
    })

    it(`"더 보기"로 펼친 목록은 전체 읽음 뒤에도 첫 페이지로 줄지 않고 모두 읽음이 된다 (SCRUM-134)${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], 'c1')
      store.loadMore()
      api.calls.list.at(-1).resolve({ content: [n(3), n(4)], nextCursor: null })
      await tick()
      const listCalls = api.calls.list.length
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      await tick()
      assert.equal(api.calls.list.length, listCalls, '목록을 다시 받지 않는다')
      assert.deepEqual(state(store), ['1:R', '2:R', '3:R', '4:R'])
    })

    it(`전체 읽음 전에 보낸 목록 요청의 오래된 응답은 버리고, 확정한 읽음은 되돌리지 않는다${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], 'c1')
      store.loadMore() // 처리 전 상태의 다음 페이지 요청
      const stalePage = api.calls.list.at(-1)
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      const fresh = api.calls.list.at(-1)
      assert.notEqual(fresh, stalePage)
      stalePage.resolve({ content: [n(3), n(4)], nextCursor: null }) // 늦게 도착한 처리 전 응답
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R'], '오래된 응답은 섞이지 않는다')
      // 재조회 응답이 (복제 지연 등으로) 확정한 항목을 read:false로 보내도 읽음 유지
      fresh.resolve({ content: [n(1), n(2, { read: true })], nextCursor: 'c1' })
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R'])
      assert.equal(store.hasMore.value, true)
    })

    it(`전체 읽음 대기 중에 도착한 목록 응답의 항목은 추정으로 읽음 처리하지 않는다${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], 'c1')
      const p = store.markAllRead()
      store.loadMore() // 요청을 보낸 뒤 시작한 다음 페이지
      api.calls.list.at(-1).resolve({ content: [n(3), n(4)], nextCursor: null })
      await tick()
      api.calls.readAll[0].resolve(null)
      await p
      assert.deepEqual(state(store), ['1:R', '2:R', '3:U', '4:U'], '처리 범위를 알 수 없는 항목은 재조회 결과를 기다린다')
      api.calls.list.at(-1).resolve({ content: [n(1, { read: true }), n(2, { read: true })], nextCursor: 'c1' })
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R'])
    })

    it(`첫 페이지 로딩 중 전체 읽음: 처리 전 응답은 버리고 다시 받는다${label}`, async () => {
      const { api, store } = setup(undefined, { ignoreAbort })
      store.openList()
      const firstPage = api.calls.list.at(-1)
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      firstPage.resolve({ content: [n(1), n(2)], nextCursor: null })
      await tick()
      assert.equal(store.listStatus.value, 'loading')
      api.calls.list.at(-1).resolve({ content: [n(1, { read: true }), n(2, { read: true })], nextCursor: null })
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R'])
    })

    it(`빈 목록에서 전체 읽음 뒤 새 미읽음 알림이 오면 그대로 보인다${label}`, async () => {
      const { api, store } = await loaded([])
      assert.equal(store.listStatus.value, 'empty')
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await p
      api.calls.list.at(-1).resolve({ content: [n(9)], nextCursor: null })
      await tick()
      assert.equal(store.listStatus.value, 'success')
      assert.deepEqual(state(store), ['9:U'])
    })

    it(`목록 재조회 실패는 기존 목록·확정 읽음을 유지하고 안내만 한다${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], 'c1')
      const p = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      assert.deepEqual(await p, { ok: true })
      api.calls.list.at(-1).reject(new ApiError({ kind: 'network' }))
      await tick()
      assert.deepEqual(state(store), ['1:R', '2:R'])
      assert.equal(store.listStatus.value, 'success')
      assert.match(store.feedback.value, /목록을 새로 고치지 못했어요/)
      store.loadMore()
      assert.equal(api.calls.list.at(-1).args[0].cursor, 'c1')
    })

    it(`단건 읽음으로 확정한 항목은 이후 목록 응답의 read:false에도 읽음 유지, 새 항목은 미읽음${label}`, async () => {
      const { api, store } = await loaded([n(1), n(2)], null)
      const r = store.markRead(store.items.value[0])
      api.calls.markRead[0].resolve(n(1, { read: true }))
      await r
      store.closeList()
      store.openList()
      api.calls.list.at(-1).resolve({ content: [n(3), n(1), n(2)], nextCursor: null })
      await tick()
      assert.deepEqual(state(store), ['3:U', '1:R', '2:U'])
    })

    it(`전체 읽음 중 계정 전환: 이전 계정의 204는 새 계정 목록·읽음 상태를 바꾸지 않는다${label}`, async () => {
      const { api, session, store } = await loaded([n(1)], null)
      const p = store.markAllRead()
      session.set({ status: 'anonymous' })
      session.set({ status: 'authenticated' }) // B
      api.calls.list.at(-1).resolve({ content: [n(1), n(2)], nextCursor: null })
      await tick()
      const listCalls = api.calls.list.length
      api.calls.readAll[0].resolve(null)
      assert.deepEqual(await p, { ok: false, reason: 'stale' })
      assert.equal(api.calls.list.length, listCalls, '새 계정 목록을 재조회하지 않는다')
      assert.deepEqual(state(store), ['1:U', '2:U'])
      assert.equal(store.readAllState.value.status, 'idle')
    })

    it(`전체 읽음 실패 후 다시 시도: 두 번째 성공에서만 확정·재조회${label}`, async () => {
      const { api, store } = await loaded([n(1)], null)
      const first = store.markAllRead()
      const listCalls = api.calls.list.length
      api.calls.readAll[0].reject(new ApiError({ kind: 'network' }))
      assert.equal((await first).ok, false)
      assert.equal(api.calls.list.length, listCalls)
      assert.deepEqual(state(store), ['1:U'])
      const second = store.markAllRead()
      assert.notEqual(second, first)
      api.calls.readAll[1].resolve(null)
      assert.deepEqual(await second, { ok: true })
      assert.equal(api.calls.list.length, listCalls + 1)
      assert.deepEqual(state(store), ['1:R'])
    })

    it(`재조회 중 다시 전체 읽음: 이전 재조회 응답은 버리고 마지막 재조회만 반영${label}`, async () => {
      const { api, store } = await loaded([n(1)], null)
      const a = store.markAllRead()
      api.calls.readAll[0].resolve(null)
      await a
      const firstRefresh = api.calls.list.at(-1)
      const b = store.markAllRead()
      api.calls.readAll[1].resolve(null)
      await b
      const secondRefresh = api.calls.list.at(-1)
      assert.notEqual(firstRefresh, secondRefresh)
      secondRefresh.resolve({ content: [n(5), n(1, { read: true })], nextCursor: null })
      await tick()
      firstRefresh.resolve({ content: [n(1, { read: true })], nextCursor: null })
      await tick()
      assert.deepEqual(state(store), ['5:U', '1:R'])
    })
  }
})

describe('미읽음 수', () => {
  it('마지막으로 시작한 N-2 응답만 반영한다', async () => {
    const { api, store } = setup()
    store.refreshUnread()
    const [first, second] = api.calls.unreadCount
    second.resolve(2)
    await tick()
    first.resolve(10) // 이미 취소된 이전 요청 (늦은 응답)
    await tick()
    assert.equal(store.unread.value.count, 2)
  })

  it('일시 오류에서는 마지막 수를 유지하고 오류만 기록', async () => {
    const { api, store } = setup()
    api.calls.unreadCount[0].resolve(5)
    await tick()
    store.refreshUnread()
    api.calls.unreadCount[1].reject(new ApiError({ kind: 'network' }))
    await tick()
    assert.equal(store.unread.value.count, 5)
    assert.equal(store.unread.value.status, 'error')
  })
})

describe('목록 오류', () => {
  it('첫 페이지 실패 → error, 다시 시도는 cursor 없이; 다음 페이지 실패는 기존 항목 유지', async () => {
    const { api, store } = setup()
    store.openList()
    api.calls.list[0].reject(new ApiError({ kind: 'http', status: 401, code: 'AUTH_UNAUTHORIZED', problem: true }))
    await tick()
    assert.equal(store.listStatus.value, 'error')
    store.retryList()
    assert.equal(api.calls.list[1].args[0].cursor, undefined)
    api.calls.list[1].resolve({ content: [n(1), n(2)], nextCursor: 'c1' })
    await tick()
    store.loadMore()
    api.calls.list[2].reject(new ApiError({ kind: 'network' }))
    await tick()
    assert.equal(store.moreStatus.value, 'error')
    assert.equal(store.items.value.length, 2)
    store.loadMore()
    assert.equal(api.calls.list[3].args[0].cursor, 'c1', '같은 커서로 다시 시도')
  })

  it('알림 화면을 떠나면 목록 요청을 취소하고 응답을 버린다', async () => {
    const { api, store } = setup()
    store.openList()
    store.closeList()
    api.calls.list[0].resolve({ content: [n(1)], nextCursor: null })
    await tick()
    assert.equal(store.items.value.length, 0)
  })
})

describe('미읽음 수 폴링 (SSE 연동 전 대체)', () => {
  it('기본 간격은 60초(W37 검증용 가안)', () => {
    assert.equal(UNREAD_POLL_INTERVAL_MS, 60_000)
  })

  it('비로그인·초기화 중·로그인 시작 중에는 타이머를 걸지 않고 N-2도 부르지 않는다', () => {
    for (const state of [
      { status: 'anonymous', busy: null },
      { status: 'initializing', busy: null },
      { status: 'authenticated', busy: 'logging-in' },
    ]) {
      const { api, store, timers } = setup(state)
      store.setUnreadPolling(true)
      timers.advance(POLL * 3)
      assert.equal(api.calls.unreadCount.length, 0, state.status)
      assert.equal(timers.pending, 0, state.status)
    }
  })

  it('로그인 즉시 한 번, 응답 뒤 한 주기마다 다시 조회한다', async () => {
    const { api, store, timers } = setup()
    assert.equal(api.calls.unreadCount.length, 1)
    api.calls.unreadCount[0].resolve(1)
    await tick()
    timers.advance(POLL - 1)
    assert.equal(api.calls.unreadCount.length, 1, '주기 전에는 부르지 않는다')
    timers.advance(1)
    assert.equal(api.calls.unreadCount.length, 2)
    api.calls.unreadCount[1].resolve(4)
    await tick()
    assert.deepEqual(store.unread.value, { status: 'ready', count: 4, error: null })
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 3)
    assert.equal(timers.pending, 1, '타이머는 항상 하나')
  })

  it('이전 N-2가 응답하지 않았으면 겹쳐 보내거나 취소하지 않고 다음 주기로 넘긴다', async () => {
    const { api, store, timers } = setup()
    const first = api.calls.unreadCount[0]
    timers.advance(POLL * 5)
    assert.equal(api.calls.unreadCount.length, 1, '무한 중첩 없음')
    assert.equal(timers.pending, 1)
    first.resolve(2)
    await tick()
    assert.equal(store.unread.value.count, 2, '느린 응답도 취소되지 않고 반영')
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 2)
  })

  it('다른 경로의 N-2(읽음 직후 등)가 다음 폴링을 한 주기 뒤로 민다', async () => {
    const { api, store, timers } = setup()
    api.calls.unreadCount[0].resolve(3)
    await tick()
    timers.advance(POLL - 10)
    store.refreshUnread()
    api.calls.unreadCount[1].resolve(3)
    await tick()
    timers.advance(10)
    assert.equal(api.calls.unreadCount.length, 2, '방금 조회했으므로 바로 다시 부르지 않는다')
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 3)
  })

  it('일시 장애: 마지막 수를 유지하고 같은 간격으로 다시 시도해 회복한다', async () => {
    const { api, store, timers } = setup()
    api.calls.unreadCount[0].resolve(5)
    await tick()
    timers.advance(POLL)
    api.calls.unreadCount[1].reject(new ApiError({ kind: 'http', status: 503, code: 'AUTH_STATE_UNAVAILABLE', problem: true }))
    await tick()
    assert.equal(store.unread.value.status, 'error')
    assert.equal(store.unread.value.count, 5)
    timers.advance(POLL)
    api.calls.unreadCount[2].reject(new ApiError({ kind: 'network' }))
    await tick()
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 4)
    api.calls.unreadCount[3].resolve(6)
    await tick()
    assert.deepEqual(store.unread.value, { status: 'ready', count: 6, error: null })
  })

  it('로그아웃(인증 만료로 세션 종료 포함)하면 타이머를 지우고 늦은 응답을 버린다', async () => {
    const { api, session, store, timers } = setup({ status: 'authenticated', busy: null }, { ignoreAbort: true })
    api.calls.unreadCount[0].resolve(1)
    await tick()
    timers.advance(POLL)
    const inflight = api.calls.unreadCount[1]
    session.set({ status: 'anonymous' })
    assert.equal(timers.pending, 0)
    inflight.resolve(9)
    await tick()
    timers.advance(POLL * 3)
    assert.equal(api.calls.unreadCount.length, 2)
    assert.equal(store.unread.value.count, null)
  })

  it('계정 A → B 교체: A의 폴링 응답이 B에 반영되지 않고 B 기준으로 다시 주기를 시작한다', async () => {
    const { api, session, store, timers } = setup({ status: 'authenticated', busy: null }, { ignoreAbort: true })
    api.calls.unreadCount[0].resolve(1)
    await tick()
    timers.advance(POLL)
    const aPoll = api.calls.unreadCount[1]
    session.set({ busy: 'logging-in' })
    assert.equal(timers.pending, 0, '로그인 시작 순간 A의 폴링 정리')
    session.set({ busy: null })
    const bFirst = api.calls.unreadCount[2]
    assert.equal(timers.pending, 1)
    bFirst.resolve(0)
    await tick()
    aPoll.resolve(7)
    await tick()
    assert.equal(store.unread.value.count, 0)
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 4)
  })

  it('dispose 뒤에는 타이머·요청이 남지 않고 다시 켤 수도 없다', async () => {
    const { api, session, store, timers } = setup()
    store.dispose()
    assert.equal(timers.pending, 0)
    store.setUnreadPolling(true)
    session.set({ status: 'anonymous' })
    session.set({ status: 'authenticated' })
    timers.advance(POLL * 3)
    assert.equal(api.calls.unreadCount.length, 1)
    assert.equal(timers.pending, 0)
  })

  it('읽음 경합: 폴링 중 단건 읽음이 성공하면 폴링 응답(읽기 전 값)은 버리고 읽음 뒤 조회만 반영한다', async () => {
    const { api, store, timers } = setup({ status: 'authenticated', busy: null }, { ignoreAbort: true })
    store.openList()
    api.calls.unreadCount.at(-1).resolve(2)
    api.calls.list[0].resolve({ content: [n(1), n(2)], nextCursor: null })
    await tick()
    timers.advance(POLL)
    const poll = api.calls.unreadCount.at(-1)
    const read = store.markRead(store.items.value[0])
    api.calls.markRead[0].resolve(n(1, { read: true }))
    assert.deepEqual(await read, { ok: true })
    const afterRead = api.calls.unreadCount.at(-1)
    assert.notEqual(afterRead, poll)
    afterRead.resolve(1)
    await tick()
    poll.resolve(2) // 읽기 전 상태의 늦은 폴링 응답
    await tick()
    assert.equal(store.unread.value.count, 1)
    assert.equal(timers.pending, 1)
  })

  it('읽음 경합: 전체 읽음 직후 N-2 재조회가 폴링 응답보다 우선한다', async () => {
    const { api, store, timers } = setup({ status: 'authenticated', busy: null }, { ignoreAbort: true })
    store.openList()
    api.calls.unreadCount.at(-1).resolve(2)
    api.calls.list[0].resolve({ content: [n(1), n(2)], nextCursor: null })
    await tick()
    timers.advance(POLL)
    const poll = api.calls.unreadCount.at(-1)
    const all = store.markAllRead()
    api.calls.readAll[0].resolve()
    assert.deepEqual(await all, { ok: true })
    api.calls.unreadCount.at(-1).resolve(0)
    await tick()
    poll.resolve(2)
    await tick()
    assert.equal(store.unread.value.count, 0)
  })

  it('폴링은 목록·읽음 표시·안내 문구를 바꾸지 않는다(N-2만 호출)', async () => {
    const { api, store, timers } = setup()
    store.openList()
    api.calls.unreadCount.at(-1).resolve(2)
    api.calls.list[0].resolve({ content: [n(1), n(2)], nextCursor: null })
    await tick()
    const read = store.markRead(store.items.value[0])
    api.calls.markRead[0].reject(new ApiError({ kind: 'network' }))
    await read
    const feedback = store.feedback.value
    const items = store.items.value
    const errors = store.itemErrors.value
    assert.ok(feedback)
    const listCalls = api.calls.list.length
    for (let i = 0; i < 3; i += 1) {
      timers.advance(POLL)
      api.calls.unreadCount.at(-1).resolve(2)
      await tick()
    }
    assert.equal(api.calls.list.length, listCalls)
    assert.equal(api.calls.markRead.length + api.calls.readAll.length, 1)
    assert.equal(store.feedback.value, feedback)
    assert.equal(store.items.value, items)
    assert.equal(store.itemErrors.value, errors)
  })

  it('setUnreadPolling(false)로 멈추고 true로 다시 켜면 한 주기 뒤부터 조회한다 (SSE 연결 경계)', async () => {
    const { api, store, timers } = setup()
    api.calls.unreadCount[0].resolve(1)
    await tick()
    store.setUnreadPolling(false)
    assert.equal(timers.pending, 0)
    timers.advance(POLL * 3)
    assert.equal(api.calls.unreadCount.length, 1)
    store.refreshUnread() // 끈 상태에서도 직접 조회(읽음 뒤 등)는 그대로
    api.calls.unreadCount[1].resolve(1)
    await tick()
    assert.equal(timers.pending, 0, '꺼진 동안은 조회 뒤에도 타이머를 걸지 않는다')
    store.setUnreadPolling(true)
    assert.equal(api.calls.unreadCount.length, 2, '켤 때 즉시 요청하지 않는다')
    timers.advance(POLL)
    assert.equal(api.calls.unreadCount.length, 3)
  })

  it('unreadPollMs가 0·null이면 폴링하지 않는다(로그인·읽음 뒤 조회는 유지)', async () => {
    for (const unreadPollMs of [0, null]) {
      const { api, timers } = setup(undefined, undefined, { unreadPollMs })
      api.calls.unreadCount[0].resolve(1)
      await tick()
      timers.advance(POLL * 3)
      assert.equal(api.calls.unreadCount.length, 1)
      assert.equal(timers.pending, 0)
    }
  })
})
