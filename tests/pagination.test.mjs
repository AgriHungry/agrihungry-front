import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { normalizePageResponse, pageNavigation, toPageNumber } from '../src/api/pagination.js'
import { usePageList } from '../src/composables/usePageList.js'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup({ counts, delayMs = 0, path = '/posts', size = 10 } = {}) {
  const server = createMockApiServer({ counts, delayMs })
  const client = createHttpClient({ fetch: server.fetch })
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

  it('toPageNumber와 응답 형식 검사', () => {
    assert.equal(toPageNumber('3'), 3)
    assert.equal(toPageNumber(0), null)
    assert.equal(toPageNumber('abc'), null)
    assert.throws(() => normalizePageResponse({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }))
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
