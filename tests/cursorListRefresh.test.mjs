import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { useCursorList } from '../src/composables/useCursorList.js'

/**
 * useCursorList.refresh (SCRUM-50 전체 읽음 뒤 서버 기준 재조회).
 * fetchPage는 응답 시점을 테스트가 정하고, ignoreAbort이면 취소를 무시하는 서버처럼 늦게라도 응답한다.
 */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup({ ignoreAbort = false } = {}) {
  const calls = []
  const fetchPage = ({ cursor, signal }) => {
    let resolve, reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    if (!ignoreAbort) signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    calls.push({ cursor, resolve, reject })
    return promise
  }
  const scope = effectScope()
  const list = scope.run(() => useCursorList(fetchPage, { size: 2, getKey: (i) => i.id, immediate: false }))
  return { calls, list, scope }
}

const row = (id, read = false) => ({ id, read })
const ids = (list) => list.items.value.map((i) => `${i.id}${i.read ? 'r' : ''}`)

for (const ignoreAbort of [false, true]) {
  describe(`useCursorList.refresh (${ignoreAbort ? '취소를 무시하는 서버' : '취소되는 요청'})`, () => {
    async function loadedTwoPages(ctx) {
      ctx.list.reload()
      ctx.calls[0].resolve({ content: [row(1), row(2)], nextCursor: 'c1' })
      await tick()
      ctx.list.loadMore()
      ctx.calls[1].resolve({ content: [row(3), row(4)], nextCursor: 'c2' })
      await tick()
    }

    it('항목을 유지한 채 첫 페이지를 다시 받아 통째로 바꾸고, 커서·페이지 수를 첫 페이지 기준으로 되돌린다', async () => {
      const ctx = setup({ ignoreAbort })
      await loadedTwoPages(ctx)
      const p = ctx.list.refresh()
      assert.equal(ctx.calls[2].cursor, undefined, '첫 페이지는 cursor 없이')
      assert.deepEqual(ids(ctx.list), ['1', '2', '3', '4'], '응답 전에는 기존 항목 유지(로딩 깜박임 없음)')
      assert.equal(ctx.list.status.value, 'success')
      // 새로 커밋된 알림(9)과 기존 항목(1)이 같은 키로 다시 와도 첫 페이지는 기존 항목과 비교해 빼지 않는다
      ctx.calls[2].resolve({ content: [row(9), row(1, true)], nextCursor: 'n1' })
      assert.equal(await p, 'applied')
      assert.deepEqual(ids(ctx.list), ['9', '1r'])
      assert.equal(ctx.list.loadedPages.value, 1)
      assert.equal(ctx.list.nextCursor.value, 'n1')
      ctx.list.loadMore()
      assert.equal(ctx.calls[3].cursor, 'n1', '이후 페이징은 새 커서로')
      ctx.calls[3].resolve({ content: [row(1, true), row(2, true)], nextCursor: null })
      await tick()
      assert.deepEqual(ids(ctx.list), ['9', '1r', '2r'], '다음 페이지와 겹친 항목은 중복 추가하지 않는다')
      assert.equal(ctx.list.hasMore.value, false)
    })

    it('refresh 전에 보낸 다음 페이지 요청의 늦은 응답은 버리고, 진행 중 loadMore는 refresh를 공유한다', async () => {
      const ctx = setup({ ignoreAbort })
      ctx.list.reload()
      ctx.calls[0].resolve({ content: [row(1), row(2)], nextCursor: 'c1' })
      await tick()
      ctx.list.loadMore() // calls[1] 진행 중
      const p = ctx.list.refresh() // calls[2]
      assert.equal(ctx.list.moreStatus.value, 'idle')
      assert.equal(ctx.list.loadMore(), p, 'refresh 중 더 보기는 같은 요청 공유')
      assert.equal(ctx.calls.length, 3)
      ctx.calls[2].resolve({ content: [row(1, true), row(2, true)], nextCursor: 'n1' })
      await p
      ctx.calls[1].resolve({ content: [row(3), row(4)], nextCursor: null }) // 오래된 응답
      await tick()
      assert.deepEqual(ids(ctx.list), ['1r', '2r'])
      assert.equal(ctx.list.nextCursor.value, 'n1')
    })

    it('refresh 실패는 기존 항목·커서·상태를 그대로 두고 error로 끝나며, 이후 더 보기는 기존 커서로 동작한다', async () => {
      const ctx = setup({ ignoreAbort })
      await loadedTwoPages(ctx)
      const p = ctx.list.refresh()
      ctx.calls[2].reject(Object.assign(new Error('network'), { kind: 'network' }))
      assert.equal(await p, 'error')
      assert.deepEqual(ids(ctx.list), ['1', '2', '3', '4'])
      assert.equal(ctx.list.status.value, 'success')
      assert.equal(ctx.list.moreStatus.value, 'idle')
      assert.equal(ctx.list.error.value, null)
      ctx.list.loadMore()
      assert.equal(ctx.calls[3].cursor, 'c2')
    })

    it('받은 페이지가 없으면(첫 페이지 로딩·실패) reload와 같다', async () => {
      const ctx = setup({ ignoreAbort })
      ctx.list.reload()
      const p = ctx.list.refresh() // 첫 페이지 로딩 중
      ctx.calls[0].resolve({ content: [row(1)], nextCursor: null }) // 이전 첫 페이지 응답은 버림
      await tick()
      assert.equal(ctx.list.status.value, 'loading')
      ctx.calls[1].resolve({ content: [], nextCursor: null })
      await p
      assert.equal(ctx.list.status.value, 'empty')
      // 빈 목록 뒤 refresh: 새 항목이 생기면 success
      const q = ctx.list.refresh()
      ctx.calls[2].resolve({ content: [row(5)], nextCursor: null })
      await q
      assert.equal(ctx.list.status.value, 'success')
      assert.deepEqual(ids(ctx.list), ['5'])
    })

    it('scope 종료 후 refresh 응답은 반영하지 않는다', async () => {
      const ctx = setup({ ignoreAbort })
      await loadedTwoPages(ctx)
      const p = ctx.list.refresh()
      ctx.scope.stop()
      ctx.calls[2].resolve({ content: [row(9)], nextCursor: null })
      assert.equal(await p, 'stale')
      assert.deepEqual(ids(ctx.list), ['1', '2', '3', '4'])
    })
  })
}
