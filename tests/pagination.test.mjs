import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { MAX_PAGE_NUMBER, normalizePageResponse, pageNavigation, toPageNumber } from '../src/api/pagination.js'
import { usePageList } from '../src/composables/usePageList.js'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup({ counts, delayMs = 0, path = '/posts', size = 10 } = {}) {
  const server = createMockApiServer({ counts, delayMs })
  const client = createHttpClient({ env: mockEnv(server.fetch) })
  const scope = effectScope()
  const list = scope.run(() =>
    usePageList(({ page, size: s, signal }) => client.get(path, { query: { page, size: s }, signal }), {
      size,
      immediate: false,
    }),
  )
  return { server, list, scope }
}

describe('pageNavigation', () => {
  it('처음/이전/다음/마지막 가능 여부', () => {
    assert.deepEqual(
      (({ canFirst, canPrev, canNext, canLast }) => ({ canFirst, canPrev, canNext, canLast }))(
        pageNavigation({ page: 1, totalPages: 5 }),
      ),
      { canFirst: false, canPrev: false, canNext: true, canLast: true },
    )
    const middle = pageNavigation({ page: 3, totalPages: 5 })
    assert.equal(middle.prevPage, 2)
    assert.equal(middle.nextPage, 4)
    const last = pageNavigation({ page: 5, totalPages: 5 })
    assert.equal(last.canNext, false)
    assert.equal(last.canLast, false)
  })

  it('범위를 벗어난 페이지는 이전이 마지막 유효 페이지로 돌아간다', () => {
    const nav = pageNavigation({ page: 99, totalPages: 5 })
    assert.equal(nav.outOfRange, true)
    assert.equal(nav.prevPage, 5)
    assert.equal(nav.canNext, false)
    assert.equal(nav.canLast, true)
  })

  it('빈 목록(totalPages 0)은 1페이지에서 모든 이동이 막힌다', () => {
    const nav = pageNavigation({ page: 1, totalPages: 0 })
    assert.equal(nav.canFirst || nav.canPrev || nav.canNext || nav.canLast, false)
  })

  it('toPageNumber: 1 이상의 정수(Java Integer 범위)만 허용', () => {
    assert.equal(toPageNumber('3'), 3)
    assert.equal(toPageNumber(' 7 '), 7)
    assert.equal(toPageNumber(99), 99)
    assert.equal(toPageNumber(MAX_PAGE_NUMBER), MAX_PAGE_NUMBER)
    const bad = [
      '2abc', '2.9', '1e2', '-1', '+3', '0', '', ' ', '0x10', '9007199254740993', '2147483648',
      0, -1, 2.5, NaN, Infinity, MAX_PAGE_NUMBER + 1, null, undefined, ['2'], {},
    ]
    for (const value of bad) assert.equal(toPageNumber(value), null, `toPageNumber(${String(value)})`)
  })

  it('normalizePageResponse: page ≥ 1, size 1~100, totals ≥ 0 정수', () => {
    const ok = { content: [], page: 1, size: 20, totalElements: 0, totalPages: 0 }
    assert.deepEqual(normalizePageResponse(ok), ok)
    assert.equal(normalizePageResponse({ ...ok, page: 99, totalElements: 45, totalPages: 5 }).page, 99)
    assert.equal(normalizePageResponse({ ...ok, size: 100 }).size, 100)
    const patches = [
      { page: 0 }, { page: 1.5 }, { size: 0 }, { size: 101 }, { size: 2.5 },
      { totalElements: -1 }, { totalPages: -1 }, { totalElements: 1.5 }, { totalPages: '1' }, { content: null },
    ]
    for (const patch of patches) {
      assert.throws(() => normalizePageResponse({ ...ok, ...patch }), ApiError, JSON.stringify(patch))
    }
    assert.throws(
      () => normalizePageResponse({ content: [], page: 1, size: 0, totalElements: -1, totalPages: -1 }),
      ApiError,
    )
  })
})

describe('usePageList + mock P-1/R-1', () => {
  it('1페이지부터 page·size를 보내고 처음/이전/다음/마지막으로 이동한다', async () => {
    const { server, list } = setup({ counts: { posts: 45 } })
    await list.goTo(1)
    assert.equal(list.status.value, 'success')
    assert.deepEqual(server.log.at(-1).query, { page: '1', size: '10' })
    assert.equal(list.data.value.totalElements, 45)
    assert.equal(list.data.value.totalPages, 5)
    assert.equal(list.data.value.content[0].postId, 1000)

    await list.next()
    assert.equal(list.page.value, 2)
    assert.equal(list.data.value.content[0].postId, 990)
    await list.last()
    assert.equal(list.page.value, 5)
    assert.equal(list.data.value.content.length, 5)
    assert.equal(server.log.length, 3)
    await list.next() // 마지막에서는 요청하지 않는다
    assert.equal(server.log.length, 3)
    await list.prev()
    assert.equal(list.page.value, 4)
    await list.first()
    assert.equal(list.page.value, 1)
    await list.prev() // 처음에서는 요청하지 않는다
    assert.equal(server.log.length, 5)
  })

  it('범위를 벗어난 유효 페이지는 빈 content (empty) + 전체 개수 유지', async () => {
    const { list } = setup({ counts: { posts: 45 } })
    await list.goTo(99)
    assert.equal(list.status.value, 'empty')
    assert.deepEqual(list.data.value.content, [])
    assert.equal(list.data.value.page, 99)
    assert.equal(list.data.value.totalPages, 5)
    await list.prev()
    assert.equal(list.page.value, 5)
    assert.equal(list.status.value, 'success')
  })

  it('전체가 빈 목록', async () => {
    const { list } = setup({ counts: { posts: 0 } })
    await list.goTo(1)
    assert.equal(list.status.value, 'empty')
    assert.equal(list.data.value.totalPages, 0)
  })

  it('댓글 R-1도 같은 계약으로 동작한다', async () => {
    const { list } = setup({ counts: { comments: 7 }, path: '/posts/101/comments', size: 5 })
    await list.goTo(2)
    assert.equal(list.data.value.content.length, 2)
    assert.equal(list.data.value.content[0].commentId, 506)
  })

  it('실패한 페이지는 같은 페이지로 재시도한다', async () => {
    const { server, list } = setup({ counts: { posts: 45 } })
    server.failNext({ path: '/posts', code: 'AUTH_STATE_UNAVAILABLE' })
    await list.goTo(3)
    assert.equal(list.status.value, 'error')
    assert.equal(list.error.value.status, 503)
    await list.retry()
    assert.equal(list.status.value, 'success')
    assert.equal(list.page.value, 3)
    assert.deepEqual(server.log.map((e) => e.query.page), ['3', '3'])
  })

  it('잘못된 페이지 입력은 요청하지 않고 현재 페이지를 유지한다', async () => {
    const { server, list } = setup({ counts: { posts: 45 } })
    await list.goTo(2)
    for (const value of ['2abc', '2.9', '1e2', '0', '-1', '9007199254740993']) await list.goTo(value)
    assert.equal(server.log.length, 1)
    assert.equal(list.page.value, 2)
    assert.equal(list.status.value, 'success')
    await list.goTo('99') // 유효하지만 범위 밖 → 요청하고 빈 페이지
    assert.equal(list.status.value, 'empty')
    assert.equal(server.log.at(-1).query.page, '99')
    await list.last() // 마지막 유효 페이지로 복구
    assert.equal(list.page.value, 5)
    assert.equal(list.status.value, 'success')
  })

  it('scope 종료 후 signal을 무시한 전송의 늦은 응답은 반영하지 않는다', async () => {
    const scope = effectScope()
    let calls = 0
    const ignoresSignal = () => {
      calls += 1
      return new Promise((resolve) =>
        setTimeout(() => resolve({ content: [{ id: 1 }], page: 1, size: 20, totalElements: 1, totalPages: 1 }), 20),
      )
    }
    const list = scope.run(() => usePageList(ignoresSignal, { immediate: false }))
    const pending = list.goTo(1)
    assert.equal(list.status.value, 'loading')
    scope.stop()
    assert.equal(list.status.value, 'idle') // loading에 머물지 않는다
    await pending
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(calls, 1)
    assert.equal(list.status.value, 'idle')
    assert.equal(list.data.value, null)
  })

  it('latest-request-wins: signal을 무시한 이전 요청이 늦게 와도 최신 페이지를 유지한다', async () => {
    const delayed = ({ page }) =>
      new Promise((resolve) =>
        setTimeout(
          () => resolve({ content: [{ page }], page, size: 20, totalElements: 100, totalPages: 5 }),
          page === 2 ? 30 : 5,
        ),
      )
    const list = effectScope().run(() => usePageList(delayed, { immediate: false }))
    await Promise.all([list.goTo(2), list.goTo(3)])
    assert.equal(list.page.value, 3)
    assert.equal(list.data.value.page, 3)
  })

  it('계약과 다른 목록 응답은 ApiError(parse)로 오류 상태가 된다', async () => {
    const list = effectScope().run(() =>
      usePageList(async () => ({ content: [], page: 0 }), { immediate: false }),
    )
    await list.goTo(1)
    assert.equal(list.status.value, 'error')
    assert.ok(list.error.value instanceof ApiError)
    assert.equal(list.error.value.kind, 'parse')
  })

  it('빠른 연속 이동은 마지막 페이지만 반영하고 이전 요청은 취소한다', async () => {
    const { server, list } = setup({ counts: { posts: 45 }, delayMs: 20 })
    const a = list.goTo(2)
    const b = list.goTo(4)
    await Promise.all([a, b])
    await flush()
    assert.equal(list.page.value, 4)
    assert.equal(list.data.value.page, 4)
    assert.equal(list.status.value, 'success')
    assert.deepEqual(
      server.log.map((e) => [e.query.page, e.status]),
      [
        ['2', 'aborted'],
        ['4', 200],
      ],
    )
  })
})
