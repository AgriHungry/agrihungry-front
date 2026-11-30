// SCRUM-19: 개발 mock 커서 목록이 API 명세 v2 §0 커서 계약과 맞는지 확인한다.
// 생략·빈 값·공백만 있는 값은 첫 페이지, 형식이 잘못된 비공백 커서는 400 INVALID_CURSOR.
// 커서는 불투명 값이므로 nextCursor는 받은 그대로 다시 보낸다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

const COUNTS = { notifications: 23, followers: 23, followings: 23 }
const LISTS = {
  notifications: { path: '/notifications', key: (n) => n.notificationId },
  followers: { path: '/members/7/followers', key: (m) => m.memberId },
  followings: { path: '/members/7/followings', key: (m) => m.memberId },
}

async function get(server, path, rawQuery) {
  const response = await server.fetch(`/api/v1${path}${rawQuery ? `?${rawQuery}` : ''}`)
  return { status: response.status, body: await response.json() }
}

for (const [name, { path, key }] of Object.entries(LISTS)) {
  describe(`mock 커서 계약: ${name}`, () => {
    it('생략·빈 값·공백만 있는 커서는 모두 같은 첫 페이지를 반환한다', async () => {
      const server = createMockApiServer({ counts: COUNTS })
      const omitted = await get(server, path, 'size=5')
      assert.equal(omitted.status, 200)
      assert.equal(omitted.body.content.length, 5)
      assert.equal(typeof omitted.body.nextCursor, 'string')

      // 공백·탭·줄바꿈 (URL 인코딩, + 는 form 인코딩의 공백)
      for (const cursor of ['', '%20', '+', '%20%20%20', '%09', '%0A', '%20%09%0A%20']) {
        const res = await get(server, path, `size=5&cursor=${cursor}`)
        assert.equal(res.status, 200, `cursor=${cursor}`)
        assert.deepEqual(res.body.content.map(key), omitted.body.content.map(key), `cursor=${cursor}`)
        assert.equal(res.body.nextCursor, omitted.body.nextCursor, `cursor=${cursor}`)
      }
    })

    it('형식이 잘못된 비공백 커서는 400 INVALID_CURSOR', async () => {
      const server = createMockApiServer({ counts: COUNTS })
      for (const cursor of ['abc', '%20abc%20', '!!!', 'null', '0']) {
        const res = await get(server, path, `size=5&cursor=${cursor}`)
        assert.equal(res.status, 400, `cursor=${cursor}`)
        assert.equal(res.body.code, 'INVALID_CURSOR', `cursor=${cursor}`)
      }
    })

    it('nextCursor를 그대로 보내면 다음 페이지가 이어지고 마지막은 null', async () => {
      const server = createMockApiServer({ counts: COUNTS })
      const seen = []
      let cursor = null
      let pages = 0
      do {
        const res = await get(server, path, `size=10${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`)
        assert.equal(res.status, 200)
        seen.push(...res.body.content.map(key))
        cursor = res.body.nextCursor
        pages += 1
      } while (cursor !== null)
      assert.equal(pages, 3)
      assert.equal(seen.length, 23)
      assert.equal(new Set(seen).size, 23)
    })
  })
}

describe('mock 커서 계약: 목록 간 커서 혼용', () => {
  it('다른 목록 종류의 nextCursor는 INVALID_CURSOR', async () => {
    const server = createMockApiServer({ counts: COUNTS })
    const followersCursor = (await get(server, '/members/7/followers', 'size=5')).body.nextCursor
    assert.equal(typeof followersCursor, 'string')
    for (const path of ['/notifications', '/members/7/followings']) {
      const res = await get(server, path, `size=5&cursor=${encodeURIComponent(followersCursor)}`)
      assert.equal(res.status, 400, path)
      assert.equal(res.body.code, 'INVALID_CURSOR', path)
    }
  })

  // 회원 7의 팔로워(100번대)·팔로잉(200번대)은 활성 mock 회원이고, 각자 회원 7과의 관계 1건씩을 목록으로 갖는다.
  // 같은 목록 종류라도 회원 7 목록에서 받은 nextCursor를 다른 회원 목록에 보내면 INVALID_CURSOR여야 한다.
  for (const [kind, otherMemberId] of [
    ['followers', 200],
    ['followings', 100],
  ]) {
    it(`같은 목록 종류(${kind})라도 다른 회원의 nextCursor는 INVALID_CURSOR`, async () => {
      const server = createMockApiServer({ counts: COUNTS })
      const ownCursor = (await get(server, `/members/7/${kind}`, 'size=5')).body.nextCursor
      assert.equal(typeof ownCursor, 'string')

      // 대조군: 다른 회원은 활성 회원이고 커서 없이 조회하면 해당 목록이 정상 응답한다.
      const otherPath = `/members/${otherMemberId}/${kind}`
      assert.equal((await get(server, `/members/${otherMemberId}`)).status, 200)
      const first = await get(server, otherPath, 'size=5')
      assert.equal(first.status, 200)
      assert.deepEqual(first.body.content.map((m) => m.memberId), [7])

      // 대조군: 같은 커서는 원래 회원 목록에서는 유효하다.
      const own = await get(server, `/members/7/${kind}`, `size=5&cursor=${encodeURIComponent(ownCursor)}`)
      assert.equal(own.status, 200)

      const res = await get(server, otherPath, `size=5&cursor=${encodeURIComponent(ownCursor)}`)
      assert.equal(res.status, 400)
      assert.equal(res.body.code, 'INVALID_CURSOR')
    })
  }
})
