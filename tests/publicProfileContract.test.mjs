// SCRUM-58: 개발 mock의 M-7 공개 프로필·M-8 공개 회원 게시글 목록이 API 명세 v2·15 D32 계약과 맞는지 확인한다.
// viewer는 mock 옵션/setViewer로만 바꾼다. 실제 인증·권한 검증이 아니다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

const PUBLIC_PROFILE_KEYS = [
  'memberId',
  'nickname',
  'bio',
  'profileImageUrl',
  'postCount',
  'receivedLikeCount',
  'followingCount',
  'followerCount',
  'joinedAt',
  'isMe',
  'isFollowing',
].sort()

async function getJson(server, path) {
  const response = await server.fetch(`/api/v1${path}`)
  return { status: response.status, body: await response.json() }
}

async function allCursor(server, path) {
  const items = []
  let cursor = null
  do {
    const { status, body } = await getJson(server, `${path}?size=100${cursor ? `&cursor=${cursor}` : ''}`)
    assert.equal(status, 200)
    items.push(...body.content)
    cursor = body.nextCursor
  } while (cursor)
  return items
}

describe('M-7 공개 프로필', () => {
  it('게스트: 명세 필드만 반환하고 이메일·소셜·role이 없으며 isMe·isFollowing은 false', async () => {
    const server = createMockApiServer({ counts: { posts: 3, followers: 2, followings: 1 } })
    const { status, body } = await getJson(server, '/members/7')
    assert.equal(status, 200)
    assert.deepEqual(Object.keys(body).sort(), PUBLIC_PROFILE_KEYS)
    assert.deepEqual(body, {
      memberId: 7,
      nickname: '농부김씨',
      bio: null,
      profileImageUrl: null,
      postCount: 3,
      receivedLikeCount: 3,
      followingCount: 1,
      followerCount: 2,
      joinedAt: '2026-11-20',
      isMe: false,
      isFollowing: false,
    })
    assert.match(body.joinedAt, /^\d{4}-\d{2}-\d{2}$/)
  })

  it('D32: M-1과 M-7의 네 통계가 같고, M-8·M-10·M-11 목록과 일치한다', async () => {
    const server = createMockApiServer() // 기본 데이터 (여러 페이지)
    const me = (await getJson(server, '/members/me')).body
    const profile = (await getJson(server, '/members/7')).body
    for (const key of ['postCount', 'receivedLikeCount', 'followingCount', 'followerCount']) {
      assert.equal(profile[key], me[key], key)
    }
    assert.equal(profile.joinedAt, me.createdAt.slice(0, 10), 'joinedAt은 M-1 createdAt의 날짜')

    const firstPage = (await getJson(server, '/members/7/posts?size=100')).body
    assert.equal(firstPage.totalElements, profile.postCount)
    assert.equal(
      firstPage.content.reduce((t, p) => t + p.likeCount, 0),
      profile.receivedLikeCount,
    )
    assert.equal((await allCursor(server, '/members/7/followers')).length, profile.followerCount)
    assert.equal((await allCursor(server, '/members/7/followings')).length, profile.followingCount)
  })

  it('다른 회원의 통계도 M-8·M-10·M-11과 일치한다 (팔로워 회원·글 없는 회원)', async () => {
    const server = createMockApiServer({ counts: { followers: 3, followings: 2 } })
    for (const id of [5, 100, 200]) {
      const profile = (await getJson(server, `/members/${id}`)).body
      const posts = (await getJson(server, `/members/${id}/posts`)).body
      assert.equal(posts.totalElements, profile.postCount, `${id} postCount`)
      assert.equal(profile.receivedLikeCount, 0)
      assert.equal((await allCursor(server, `/members/${id}/followers`)).length, profile.followerCount)
      assert.equal((await allCursor(server, `/members/${id}/followings`)).length, profile.followingCount)
    }
    // 100은 7을 팔로우, 200은 7에게 팔로우됨
    assert.equal((await getJson(server, '/members/100')).body.followingCount, 1)
    assert.equal((await getJson(server, '/members/200')).body.followerCount, 1)
  })

  it('mock viewer: 본인은 isMe=true·isFollowing=false, 팔로워는 isFollowing=true, 비팔로워는 둘 다 false', async () => {
    const server = createMockApiServer({ viewerMemberId: 7 })
    let body = (await getJson(server, '/members/7')).body
    assert.equal(body.isMe, true)
    assert.equal(body.isFollowing, false)

    server.setViewer(100) // 회원 7의 팔로워 목록에 있는 회원
    assert.ok((await allCursor(server, '/members/7/followers')).some((m) => m.memberId === 100))
    body = (await getJson(server, '/members/7')).body
    assert.deepEqual([body.isMe, body.isFollowing], [false, true])

    server.setViewer(5) // 관계 없는 회원
    body = (await getJson(server, '/members/7')).body
    assert.deepEqual([body.isMe, body.isFollowing], [false, false])

    server.setViewer(null) // 게스트로 복귀
    body = (await getJson(server, '/members/7')).body
    assert.deepEqual([body.isMe, body.isFollowing], [false, false])
  })

  it('viewer는 통계를 바꾸지 않고, Authorization 헤더로는 바뀌지 않는다', async () => {
    const guest = createMockApiServer()
    const viewer = createMockApiServer({ viewerMemberId: 100 })
    const a = (await getJson(guest, '/members/7')).body
    const b = (await getJson(viewer, '/members/7')).body
    assert.deepEqual({ ...a, isFollowing: null }, { ...b, isFollowing: null })

    const response = await guest.fetch('/api/v1/members/7', { headers: { Authorization: 'Bearer anything' } })
    const body = await response.json()
    assert.deepEqual([body.isMe, body.isFollowing], [false, false], '토큰을 신원으로 해석하지 않는다')
  })

  it('미존재·탈퇴·활성 아닌 viewer는 거부한다', async () => {
    assert.throws(() => createMockApiServer({ viewerMemberId: 424242 }), /활성 mock 회원/)
    const server = createMockApiServer()
    assert.throws(() => server.setViewer(9), /활성 mock 회원/)
    assert.equal(server.viewerMemberId, null, '실패한 설정은 기존 viewer를 바꾸지 않는다')
  })

  it('미존재·탈퇴 회원은 404 MEMBER_NOT_FOUND (ProblemDetail)', async () => {
    const server = createMockApiServer()
    for (const id of [424242, 9]) {
      const response = await server.fetch(`/api/v1/members/${id}`)
      assert.equal(response.status, 404)
      assert.equal(response.headers.get('Content-Type'), 'application/problem+json')
      const body = await response.json()
      assert.equal(body.code, 'MEMBER_NOT_FOUND')
      assert.equal(body.instance, `/api/v1/members/${id}`)
      assert.equal('email' in body, false)
    }
  })
})

describe('M-8 공개 회원 게시글 목록', () => {
  it('page는 1부터, 기본 size 20, 작성일·ID 내림차순, 작성자는 해당 회원', async () => {
    const server = createMockApiServer({ counts: { posts: 45 } })
    const first = (await getJson(server, '/members/7/posts')).body
    assert.deepEqual(
      { page: first.page, size: first.size, totalElements: first.totalElements, totalPages: first.totalPages },
      { page: 1, size: 20, totalElements: 45, totalPages: 3 },
    )
    const last = (await getJson(server, '/members/7/posts?page=3&size=20')).body
    assert.equal(last.content.length, 5)
    const all = [...first.content, ...(await getJson(server, '/members/7/posts?page=2')).body.content, ...last.content]
    assert.equal(new Set(all.map((p) => p.postId)).size, 45)
    for (let i = 1; i < all.length; i += 1) {
      const prev = Date.parse(all[i - 1].createdAt)
      const cur = Date.parse(all[i].createdAt)
      assert.ok(prev > cur || (prev === cur && all[i - 1].postId > all[i].postId), `정렬 ${i}`)
    }
    assert.ok(all.every((p) => p.author.memberId === 7 && p.author.withdrawn === false))
  })

  it('범위를 벗어난 유효 페이지는 200과 빈 content', async () => {
    const server = createMockApiServer({ counts: { posts: 3 } })
    const { status, body } = await getJson(server, '/members/7/posts?page=5&size=20')
    assert.equal(status, 200)
    assert.deepEqual(body, { content: [], page: 5, size: 20, totalElements: 3, totalPages: 1 })
  })

  it('글이 없는 회원과 글이 0개인 데이터는 빈 Page', async () => {
    const server = createMockApiServer()
    assert.deepEqual((await getJson(server, '/members/5/posts')).body, {
      content: [],
      page: 1,
      size: 20,
      totalElements: 0,
      totalPages: 0,
    })
    const empty = createMockApiServer({ counts: { posts: 0 } })
    assert.deepEqual((await getJson(empty, '/members/7/posts')).body.totalPages, 0)
    assert.equal((await getJson(empty, '/members/7')).body.postCount, 0)
  })

  it('page=0·음수·size 범위 밖은 400 INVALID_INPUT', async () => {
    const server = createMockApiServer()
    for (const [qs, field] of [
      ['page=0', 'page'],
      ['page=-1', 'page'],
      ['size=0', 'size'],
      ['size=101', 'size'],
    ]) {
      const { status, body } = await getJson(server, `/members/7/posts?${qs}`)
      assert.equal(status, 400, qs)
      assert.equal(body.code, 'INVALID_INPUT')
      assert.equal(body.errors[0].field, field)
    }
  })

  it('미존재·탈퇴 회원은 404 MEMBER_NOT_FOUND', async () => {
    const server = createMockApiServer()
    for (const id of [424242, 9]) {
      const { status, body } = await getJson(server, `/members/${id}/posts`)
      assert.equal(status, 404)
      assert.equal(body.code, 'MEMBER_NOT_FOUND')
    }
  })

  it('공통 HTTP 클라이언트로 1부터 시작하는 페이지를 그대로 전달한다', async () => {
    const server = createMockApiServer({ counts: { posts: 12 } })
    const client = createHttpClient({ env: mockEnv(server.fetch) })
    const page = await client.get('/members/7/posts', { query: { page: 2, size: 5 } })
    assert.equal(page.page, 2)
    assert.equal(page.content.length, 5)
    assert.deepEqual(server.log.at(-1).query, { page: '2', size: '5' })
  })
})

describe('범위 밖 경로', () => {
  it('타인(또는 임의 회원)의 좋아요 목록 경로는 없다 (404 RESOURCE_NOT_FOUND)', async () => {
    const server = createMockApiServer({ viewerMemberId: 7 })
    for (const path of ['/members/7/liked-posts', '/members/100/liked-posts', '/members/7/likes']) {
      const { status, body } = await getJson(server, path)
      assert.equal(status, 404, path)
      assert.equal(body.code, 'RESOURCE_NOT_FOUND')
    }
  })

  it('탈퇴 회원의 팔로워·팔로잉 목록도 404', async () => {
    const server = createMockApiServer()
    for (const kind of ['followers', 'followings']) {
      const { status, body } = await getJson(server, `/members/9/${kind}`)
      assert.equal(status, 404)
      assert.equal(body.code, 'MEMBER_NOT_FOUND')
    }
  })
})

// 독립 검토 지적: 회원 7의 M-10/M-11 항목이 viewer와 무관한 고정 isFollowing을 반환하던 문제의 회귀 테스트.
// API v2 §0: 게스트의 isFollowing·isMe는 false. 로그인 viewer는 관계 그래프 기준으로 계산한다.
describe('M-10·M-11 목록 항목의 isFollowing·isMe (mock viewer 기준)', () => {
  const flagsOf = (items) => Object.fromEntries(items.map((m) => [m.memberId, [m.isMe, m.isFollowing]]))

  it('게스트: 회원 7의 첫 페이지(size=3)에서 모든 항목이 false', async () => {
    const server = createMockApiServer()
    for (const kind of ['followers', 'followings']) {
      const { status, body } = await getJson(server, `/members/7/${kind}?size=3`)
      assert.equal(status, 200)
      assert.equal(body.content.length, 3)
      for (const m of body.content) assert.deepEqual([m.isMe, m.isFollowing], [false, false], `${kind} ${m.memberId}`)
    }
  })

  it('게스트: 모든 대상 회원·여러 페이지에서 모든 항목이 false', async () => {
    const server = createMockApiServer()
    for (const id of [7, 5, 100, 111, 200, 202]) {
      for (const kind of ['followers', 'followings']) {
        let cursor = null
        let pages = 0
        do {
          const { status, body } = await getJson(server, `/members/${id}/${kind}?size=2${cursor ? `&cursor=${cursor}` : ''}`)
          assert.equal(status, 200)
          for (const m of body.content) assert.deepEqual([m.isMe, m.isFollowing], [false, false], `${id} ${kind}`)
          cursor = body.nextCursor
          pages += 1
        } while (cursor)
        if (id === 7) assert.ok(pages > 1, '회원 7은 여러 페이지를 거친다')
      }
    }
  })

  it('회원 7 목록의 순서·건수는 기존과 같다 (작성일 내림차순)', async () => {
    const server = createMockApiServer()
    const followers = await allCursor(server, '/members/7/followers')
    const followings = await allCursor(server, '/members/7/followings')
    assert.deepEqual(followers.map((m) => m.memberId), Array.from({ length: 12 }, (_, i) => 100 + i))
    assert.deepEqual(followings.map((m) => m.memberId), [200, 201, 202])
    for (const list of [followers, followings]) {
      for (let i = 1; i < list.length; i++) assert.ok(Date.parse(list[i - 1].createdAt) >= Date.parse(list[i].createdAt))
    }
    const profile = (await getJson(server, '/members/7')).body
    assert.equal(followers.length, profile.followerCount)
    assert.equal(followings.length, profile.followingCount)
  })

  it('viewer 7(목록 주인): 팔로잉 항목은 isFollowing=true, 맞팔이 아닌 팔로워는 false', async () => {
    const server = createMockApiServer({ viewerMemberId: 7 })
    for (const m of await allCursor(server, '/members/7/followings')) assert.deepEqual([m.isMe, m.isFollowing], [false, true])
    for (const m of await allCursor(server, '/members/7/followers')) assert.deepEqual([m.isMe, m.isFollowing], [false, false])
    // 회원 7 외 회원의 목록에 viewer 자신이 나오면 isMe=true·isFollowing=false
    assert.deepEqual(flagsOf(await allCursor(server, '/members/100/followings')), { 7: [true, false] })
    assert.deepEqual(flagsOf(await allCursor(server, '/members/200/followers')), { 7: [true, false] })
  })

  it('viewer 100: 자기 항목은 isMe=true, 나머지 팔로워는 false, 회원 7은 isFollowing=true', async () => {
    const server = createMockApiServer({ viewerMemberId: 100 })
    const flags = flagsOf(await allCursor(server, '/members/7/followers'))
    assert.deepEqual(flags[100], [true, false])
    for (const [id, f] of Object.entries(flags)) if (Number(id) !== 100) assert.deepEqual(f, [false, false], id)
    for (const m of await allCursor(server, '/members/7/followings')) assert.deepEqual([m.isMe, m.isFollowing], [false, false])
    assert.deepEqual(flagsOf(await allCursor(server, '/members/200/followers')), { 7: [false, true] })
    // M-7과 일치
    assert.equal((await getJson(server, '/members/7')).body.isFollowing, true)
  })

  it('목록 항목 플래그는 같은 viewer의 M-7 isMe·isFollowing과 항상 일치하고, viewer를 바꾸면 따라 바뀐다', async () => {
    const server = createMockApiServer()
    for (const viewer of [null, 7, 5, 100, 105, 200]) {
      server.setViewer(viewer)
      for (const id of [7, 5, 100, 200]) {
        for (const kind of ['followers', 'followings']) {
          for (const m of await allCursor(server, `/members/${id}/${kind}`)) {
            const p = (await getJson(server, `/members/${m.memberId}`)).body
            assert.deepEqual([m.isMe, m.isFollowing], [p.isMe, p.isFollowing], `viewer ${viewer} ${id}/${kind} ${m.memberId}`)
          }
        }
      }
    }
  })
})
