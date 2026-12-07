import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { useCursorList } from '../src/composables/useCursorList.js'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

const LISTS = {
  notifications: { path: '/notifications', key: (n) => n.notificationId },
  followers: { path: '/members/7/followers', key: (m) => m.memberId },
}

function setup(listName, { counts, delayMs = 0, size = 10, dedupe = true } = {}) {
  const server = createMockApiServer({ counts, delayMs })
  const client = createHttpClient({ env: mockEnv(server.fetch) })
  const { path, key } = LISTS[listName]
  const scope = effectScope()
  const list = scope.run(() =>
    useCursorList(({ cursor, size: s, signal }) => client.get(path, { query: { cursor, size: s }, signal }), {
      size,
      // dedupe:false 이면 getKey 중복 제거 없이 요청 자체가 중복되지 않는지 확인한다.
      getKey: dedupe ? key : undefined,
      immediate: false,
    }),
  )
  return { server, list, scope }
}

for (const name of Object.keys(LISTS)) {
  describe(`useCursorList: ${name}`, () => {
    it('첫 요청은 cursor 생략, 다음 요청은 nextCursor를 그대로, null이면 추가 요청 없음', async () => {
      const { server, list } = setup(name, { counts: { notifications: 23, followers: 23 } })
      await list.reload()
      assert.equal(list.status.value, 'success')
      assert.equal('cursor' in server.log[0].query, false)
      assert.equal(server.log[0].query.size, '10')
      const firstCursor = list.nextCursor.value
      assert.equal(typeof firstCursor, 'string')

      await list.loadMore()
      assert.equal(server.log[1].query.cursor, firstCursor) // 해석하지 않고 그대로
      await list.loadMore()
      assert.equal(list.items.value.length, 23)
      assert.equal(list.nextCursor.value, null)
      assert.equal(list.hasMore.value, false)

      await list.loadMore() // 마지막 이후에는 요청하지 않는다
      assert.equal(server.log.length, 3)
      assert.equal(new Set(list.items.value.map(LISTS[name].key)).size, 23)
    })

    it('한 페이지로 끝나는 목록과 빈 목록', async () => {
      const one = setup(name, { counts: { notifications: 4, followers: 4 } })
      await one.list.reload()
      assert.equal(one.list.items.value.length, 4)
      assert.equal(one.list.hasMore.value, false)

      const empty = setup(name, { counts: { notifications: 0, followers: 0 } })
      await empty.list.reload()
      assert.equal(empty.list.status.value, 'empty')
      assert.deepEqual(empty.list.items.value, [])
      assert.equal(empty.list.nextCursor.value, null)
      await empty.list.loadMore()
      assert.equal(empty.server.log.length, 1)
    })

    it('실패한 다음 페이지는 항목·커서를 유지하고 같은 커서로 재시도한다 (중복 없음)', async () => {
      const { server, list } = setup(name, { counts: { notifications: 23, followers: 23 }, dedupe: false })
      const path = LISTS[name].path
      await list.reload()
      const cursor = list.nextCursor.value
      server.failNext({ path, code: 'AUTH_STATE_UNAVAILABLE' })
      await list.loadMore()
      assert.equal(list.moreStatus.value, 'error')
      assert.equal(list.error.value.status, 503)
      assert.equal(list.items.value.length, 10)
      assert.equal(list.nextCursor.value, cursor)

      await list.retry()
      assert.equal(list.moreStatus.value, 'idle')
      assert.equal(list.items.value.length, 20)
      assert.deepEqual(
        server.log.slice(1).map((e) => [e.query.cursor, e.status]),
        [
          [cursor, 503],
          [cursor, 200],
        ],
      )
      assert.equal(new Set(list.items.value.map(LISTS[name].key)).size, 20)
    })

    it('첫 페이지 실패 후 재시도는 cursor 없이 다시 요청한다', async () => {
      const { server, list } = setup(name, { counts: { notifications: 5, followers: 5 } })
      server.failNext({ path: LISTS[name].path, code: 'AUTH_FORBIDDEN' })
      await list.reload()
      assert.equal(list.status.value, 'error')
      await list.retry()
      assert.equal(list.status.value, 'success')
      assert.equal('cursor' in server.log[1].query, false)
    })

    it('빠른 중복 "더 보기"는 요청 하나만 보낸다', async () => {
      const { server, list } = setup(name, {
        counts: { notifications: 23, followers: 23 },
        delayMs: 10,
        dedupe: false,
      })
      await list.reload()
      await Promise.all([list.loadMore(), list.loadMore(), list.loadMore()])
      assert.equal(server.log.length, 2)
      assert.equal(list.items.value.length, 20)
      assert.equal(new Set(list.items.value.map(LISTS[name].key)).size, 20)
    })
  })
}

describe('useCursorList: 목록 간 격리', () => {
  it('reload 중 이전 요청 응답은 버리고 새 목록에 섞지 않는다', async () => {
    const { server, list } = setup('notifications', { counts: { notifications: 23 }, delayMs: 15 })
    await list.reload()
    const stale = list.loadMore() // 다음 페이지 요청 중
    const fresh = list.reload() // 그 사이 목록을 다시 불러옴
    await Promise.all([stale, fresh])
    assert.equal(list.items.value.length, 10)
    assert.equal(list.items.value[0].notificationId, 900)
    assert.deepEqual(
      server.log.map((e) => e.status),
      [200, 'aborted', 200],
    )
  })

  it('scope 종료(화면 전환) 시 진행 중 요청을 취소하고 상태를 바꾸지 않는다', async () => {
    const { server, list, scope } = setup('followers', { counts: { followers: 23 }, delayMs: 15 })
    const p = list.reload()
    scope.stop()
    await p
    assert.equal(list.status.value, 'idle')
    assert.deepEqual(list.items.value, [])
    assert.equal(server.log[0].status, 'aborted')
  })

  it('다른 대상의 커서는 서버에서 INVALID_CURSOR로 거부된다 (mock 계약)', async () => {
    const server = createMockApiServer()
    const client = createHttpClient({ env: mockEnv(server.fetch) })
    const first = await client.get('/notifications', { query: { size: 5 } })
    const error = await client
      .get('/members/7/followers', { query: { cursor: first.nextCursor } })
      .catch((e) => e)
    assert.equal(error.status, 400)
    assert.equal(error.code, 'INVALID_CURSOR')
  })

  it('팔로잉(M-10 가안)도 같은 공통 로직을 재사용할 수 있다', async () => {
    const server = createMockApiServer({ counts: { followings: 3 } })
    const client = createHttpClient({ env: mockEnv(server.fetch) })
    const list = effectScope().run(() =>
      useCursorList(({ cursor, size, signal }) =>
        client.get('/members/7/followings', { query: { cursor, size }, signal }),
      { size: 2, immediate: false }),
    )
    await list.reload()
    await list.loadMore()
    assert.equal(list.items.value.length, 3)
    assert.equal(list.hasMore.value, false)
  })
})

describe('useCursorList: fetchPage 동기 throw와 거부된 Promise', () => {
  /** 호출 순서대로 동작을 정하는 fetchPage 대역 */
  function scripted(steps) {
    const calls = []
    const fetchPage = (params) => {
      calls.push({ cursor: params.cursor, hasCursor: 'cursor' in params })
      return steps[calls.length - 1](params)
    }
    return { fetchPage, calls }
  }
  const page = (ids, nextCursor) => ({ content: ids.map((id) => ({ id })), nextCursor })
  const failures = [
    [
      '동기 throw',
      () => {
        throw new TypeError('sync boom')
      },
      'sync boom',
    ],
    ['거부된 Promise', () => Promise.reject(new TypeError('async boom')), 'async boom'],
  ]

  for (const [label, fail, message] of failures) {
    it(`다음 페이지 ${label} 후 재시도는 같은 cursor로 세 번째 요청을 보내 성공한다`, async () => {
      const { fetchPage, calls } = scripted([() => page([1], 'c1'), fail, () => page([2], null)])
      const list = effectScope().run(() => useCursorList(fetchPage, { immediate: false }))
      await list.reload()
      await list.loadMore()
      assert.equal(list.moreStatus.value, 'error')
      assert.equal(list.error.value.message, message)
      assert.deepEqual(list.items.value.map((x) => x.id), [1])
      assert.equal(list.nextCursor.value, 'c1')

      await list.retry()
      assert.equal(calls.length, 3)
      assert.equal(calls[1].cursor, 'c1')
      assert.equal(calls[2].cursor, 'c1')
      assert.equal(list.moreStatus.value, 'idle')
      assert.deepEqual(list.items.value.map((x) => x.id), [1, 2])
      assert.equal(list.nextCursor.value, null)
      await list.loadMore() // 마지막 이후 요청 없음
      assert.equal(calls.length, 3)
    })

    it(`첫 페이지 ${label} 후 재시도는 cursor 없이 다시 요청한다`, async () => {
      const { fetchPage, calls } = scripted([fail, () => page([1], null)])
      const list = effectScope().run(() => useCursorList(fetchPage, { immediate: false }))
      await list.reload()
      assert.equal(list.status.value, 'error')
      await list.retry()
      assert.equal(calls.length, 2)
      assert.equal(calls[1].hasCursor, false)
      assert.equal(list.status.value, 'success')
    })
  }

  it('동기 throw 이후에도 동시 호출 공유와 세대 격리가 유지된다', async () => {
    let resolveStale
    const { fetchPage, calls } = scripted([
      () => page([1], 'c1'),
      () => {
        throw new TypeError('sync boom')
      },
      () => new Promise((resolve) => (resolveStale = resolve)),
      () => page([9], null),
    ])
    const list = effectScope().run(() => useCursorList(fetchPage, { immediate: false }))
    await list.reload()
    await list.loadMore() // 동기 throw
    const a = list.loadMore()
    const b = list.loadMore()
    assert.equal(a, b) // 진행 중 요청 공유
    assert.equal(calls.length, 3)
    const fresh = list.reload() // 새 세대
    resolveStale(page([2], 'c2')) // 이전 세대 응답은 버린다
    await Promise.all([a, fresh])
    assert.deepEqual(list.items.value.map((x) => x.id), [9])
    assert.equal(list.nextCursor.value, null)
    assert.equal(calls.length, 4)
  })
})
