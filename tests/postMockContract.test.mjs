// SCRUM-31: 게시글 개발 mock(P-1·P-2·P-4·P-5·P-6)이 BE PostController·PostResponses 계약과 맞는지 확인한다.
// 실제 앱 클라이언트 구성(createHttpClient + createPostApi, 인증은 createAuthInterceptors)으로 호출한다. 실제 BE 연동 검증이 아니다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createPostApi } from '../src/features/posts/postApi.js'
import { parseListQuery } from '../src/features/posts/postContract.js'
import { MOCK_POST_ITEMS, MOCK_POST_MEMBERS, createPostMockServer } from '../src/mocks/post/postMockServer.js'
import { createPriceMockServer } from '../src/mocks/price/priceMockServer.js'

const SUMMARY_KEYS = [
  'postId', 'category', 'item', 'title', 'excerpt', 'thumbnailUrl', 'author',
  'viewCount', 'likeCount', 'commentCount', 'edited', 'createdAt',
].sort()
const DETAIL_KEYS = [
  'postId', 'category', 'item', 'title', 'content', 'images', 'author', 'viewCount', 'likeCount', 'commentCount',
  'isLiked', 'isMine', 'canDelete', 'edited', 'createdAt', 'updatedAt', 'prevPost', 'nextPost',
].sort()
const NOW = Date.parse('2026-12-01T10:00:00+09:00')

const TOKENS = {
  'Bearer owner': { member: { memberId: MOCK_POST_MEMBERS.OWNER, role: 'USER' } },
  'Bearer other': { member: { memberId: MOCK_POST_MEMBERS.OTHER, role: 'USER' } },
  'Bearer admin': { member: { memberId: MOCK_POST_MEMBERS.QUIET, role: 'ADMIN' } },
  'Bearer expired': { problem: 'AUTH_TOKEN_EXPIRED' },
  'Bearer down': { problem: 'AUTH_STATE_UNAVAILABLE' },
}
const authenticate = async (authorization) => TOKENS[authorization] ?? { problem: 'AUTH_UNAUTHORIZED' }

function setup() {
  const server = createPostMockServer({ authenticate, now: () => NOW })
  const as = (token) =>
    createPostApi(
      createHttpClient({ env: mockEnv(server.fetch), headers: token ? { Authorization: `Bearer ${token}` } : undefined }),
    )
  return { server, guest: as(null), as }
}
const list = (api, query = {}, size) => api.list({ filters: parseListQuery(query), size })
const rejects = (promise, status, code) =>
  assert.rejects(promise, (e) => e.name === 'ApiError' && e.status === status && e.code === code)

describe('P-1 목록', () => {
  it('page 1부터, 클라이언트 기본 size 10, 작성일·ID 내림차순(동률은 ID 내림차순), PostSummary 필드만', async () => {
    const { guest } = setup()
    const page = await list(guest)
    assert.deepEqual([page.page, page.size, page.totalElements, page.totalPages], [1, 10, 24, 3])
    assert.equal(page.content.length, 10)
    assert.deepEqual(Object.keys(page.content[0]).sort(), SUMMARY_KEYS)
    const ids = (await list(guest, {}, 100)).content.map((p) => p.postId)
    assert.deepEqual(ids.slice(0, 3), [24, 23, 22])
    // 11과 12는 같은 시각 → ID 내림차순
    assert.ok(ids.indexOf(12) < ids.indexOf(11))
    assert.match(page.content[0].createdAt, /\+09:00$/)
    assert.equal((await list(guest, { page: '3' })).content.length, 4)
  })

  it('범위 밖 page는 200 + 빈 content(합계 유지), page 0·size 101은 400 INVALID_INPUT', async () => {
    const { guest, server } = setup()
    const empty = await list(guest, { page: '99' })
    assert.deepEqual([empty.content.length, empty.totalElements, empty.totalPages], [0, 24, 3])
    const res = await server.fetch('/api/v1/posts?page=0&size=101')
    const body = await res.json()
    assert.equal(res.status, 400)
    assert.equal(body.code, 'INVALID_INPUT')
    assert.deepEqual(body.errors.map((e) => e.field).sort(), ['page', 'size'])
  })

  it('category·itemId·keyword(제목·본문)·정렬, 함께 주면 AND', async () => {
    const { guest } = setup()
    const pest = await list(guest, { category: 'PEST' }, 100)
    assert.ok(pest.content.length > 0 && pest.content.every((p) => p.category === 'PEST'))
    const cabbage = await list(guest, { itemId: '1' }, 100)
    assert.ok(cabbage.content.every((p) => p.item?.itemId === 1))
    // 본문에만 있는 단어
    assert.deepEqual((await list(guest, { keyword: '친환경' })).content.map((p) => p.postId), [23])
    // 대소문자 무시(mock 가정), 제목·본문 모두
    assert.deepEqual((await list(guest, { keyword: 'tomato' })).content.map((p) => p.postId), [19])
    // LIKE 와일드카드는 문자 그대로
    assert.deepEqual((await list(guest, { keyword: '100%' })).content.map((p) => p.postId), [18])
    assert.deepEqual((await list(guest, { keyword: '_100' })).content.map((p) => p.postId), [18])
    const and = await list(guest, { category: 'PEST', itemId: '1', keyword: '진딧물' })
    assert.deepEqual(and.content.map((p) => p.postId), [23])
    assert.equal((await list(guest, { category: 'CROP', keyword: '진딧물' })).totalElements, 0)
  })

  it('viewCount·likeCount 내림차순, 같으면 작성일·ID 내림차순', async () => {
    const { guest } = setup()
    for (const [sort, field] of [['viewCount,desc', 'viewCount'], ['likeCount,desc', 'likeCount']]) {
      const { content } = await list(guest, { sort }, 100)
      for (let i = 1; i < content.length; i += 1) {
        const [a, b] = [content[i - 1], content[i]]
        assert.ok(
          a[field] > b[field] ||
            (a[field] === b[field] && (a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.postId > b.postId))),
          `${sort} ${a.postId}→${b.postId}`,
        )
      }
    }
  })

  it('계약 밖 category·sort·itemId는 400 INVALID_INPUT (빈 category는 필터 없음)', async () => {
    const { server } = setup()
    for (const qs of ['category=pest', 'sort=title,asc', 'itemId=0', 'itemId=abc']) {
      const res = await server.fetch(`/api/v1/posts?${qs}`)
      assert.equal(res.status, 400, qs)
      assert.equal((await res.json()).code, 'INVALID_INPUT')
    }
    const all = await (await server.fetch('/api/v1/posts?category=')).json()
    assert.equal(all.totalElements, 24)
  })

  it('탈퇴 회원 글: memberId·이미지 null, 닉네임 "탈퇴한 회원"', async () => {
    const { guest } = setup()
    const post = (await list(guest)).content.find((p) => p.postId === 21)
    assert.deepEqual(post.author, { memberId: null, nickname: '탈퇴한 회원', profileImageUrl: null, withdrawn: true })
  })
})

describe('P-2 상세', () => {
  it('PostDetail 필드, 이전 = 더 오래된 글·다음 = 더 새로운 글, 끝은 null', async () => {
    const { guest } = setup()
    const mid = await guest.get(20)
    assert.deepEqual(Object.keys(mid).sort(), DETAIL_KEYS)
    assert.deepEqual(mid.prevPost, { postId: 19, title: 'Tomato 재배 일지' })
    assert.deepEqual(mid.nextPost, { postId: 21, title: '탈퇴한 회원이 남긴 글' })
    assert.equal((await guest.get(24)).nextPost, null)
    assert.equal((await guest.get(1)).prevPost, null)
    // 같은 시각 11·12: ID로 순서
    assert.equal((await guest.get(12)).prevPost.postId, 11)
    assert.equal((await guest.get(11)).nextPost.postId, 12)
  })

  it('이전·다음은 목록 필터와 무관한 전체 순서다', async () => {
    const { guest } = setup()
    const pest = await guest.get(23) // PEST 글
    assert.equal(pest.prevPost.postId, 22) // CROP 글
  })

  it('비회원: isMine·canDelete false / 작성자: 둘 다 true / ADMIN: 삭제만 가능', async () => {
    const { guest, as } = setup()
    const g = await guest.get(24)
    assert.deepEqual([g.isMine, g.canDelete, g.isLiked, g.author.isFollowing], [false, false, false, false])
    const mine = await as('owner').get(24)
    assert.deepEqual([mine.isMine, mine.canDelete], [true, true])
    const admin = await as('admin').get(24)
    assert.deepEqual([admin.isMine, admin.canDelete], [false, true])
    const other = await as('other').get(24)
    assert.deepEqual([other.isMine, other.canDelete], [false, false])
  })

  it('없는 글은 404 POST_NOT_FOUND, 인증 실패 헤더는 그 사유(401·503)', async () => {
    const { guest, as } = setup()
    await rejects(guest.get(9999), 404, 'POST_NOT_FOUND')
    await rejects(as('expired').get(24), 401, 'AUTH_TOKEN_EXPIRED')
    await rejects(as('bogus').get(24), 401, 'AUTH_UNAUTHORIZED')
    await rejects(as('down').get(24), 503, 'AUTH_STATE_UNAVAILABLE')
  })
})

describe('P-4 작성', () => {
  it('비로그인은 401 AUTH_UNAUTHORIZED', async () => {
    const { guest } = setup()
    await rejects(guest.create({ category: 'FREE', title: 't', content: 'c' }), 401, 'AUTH_UNAUTHORIZED')
  })

  it('201 + Location + 전체 PostDetail, 줄바꿈 LF·앞뒤 공백 유지, 가장 새 글이 된다', async () => {
    const { server, as } = setup()
    const res = await server.fetch('/api/v1/posts', {
      method: 'POST',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: 'CROP', itemId: 3, title: '  새 글 ', content: '첫 줄\r\n둘째\r셋째' }),
    })
    assert.equal(res.status, 201)
    assert.equal(res.headers.get('Location'), '/api/v1/posts/25')
    const created = await res.json()
    assert.deepEqual(Object.keys(created).sort(), DETAIL_KEYS)
    assert.equal(created.title, '  새 글 ')
    assert.equal(created.content, '첫 줄\n둘째\n셋째')
    assert.deepEqual(created.item, { itemId: 3, name: '양파' })
    assert.deepEqual([created.isMine, created.canDelete, created.edited], [true, true, false])
    assert.equal(created.nextPost, null)
    assert.equal(created.prevPost.postId, 24)
    assert.equal((await list(as(null))).content[0].postId, 25)
  })

  it('코드포인트 기준 길이·공백만·필수·형식 오류는 400 INVALID_INPUT + errors[field]', async () => {
    const { as } = setup()
    const owner = as('owner')
    assert.equal((await owner.create({ category: 'FREE', title: '😀'.repeat(100), content: 'c' })).title.length, 200)
    const cases = [
      [{ category: 'FREE', title: '😀'.repeat(101), content: 'c' }, ['title']],
      [{ category: 'FREE', title: 't', content: 'x'.repeat(5001) }, ['content']],
      [{ category: 'FREE', title: `${String.fromCodePoint(0x3000)} `, content: '\r\n' }, ['content', 'title']],
      // U+2028·U+2029만 있는 값 (Java isSpaceChar: Zl·Zp)
      [{ category: 'FREE', title: String.fromCodePoint(0x2028), content: String.fromCodePoint(0x2029) }, ['content', 'title']],
      [{ title: 't', content: 'c' }, ['category']],
      [{ category: 'free', title: 't', content: 'c', itemId: '1' }, ['category', 'itemId']],
    ]
    for (const [body, fields] of cases) {
      await assert.rejects(owner.create(body), (e) => {
        assert.equal(e.status, 400)
        assert.equal(e.code, 'INVALID_INPUT')
        assert.deepEqual(e.errors.map((x) => x.field).sort(), fields)
        return true
      })
    }
  })

  it('없는 품목은 404 ITEM_NOT_FOUND, 없는 이미지 ID는 404 IMAGE_NOT_FOUND', async () => {
    const { as } = setup()
    await rejects(as('owner').create({ category: 'FREE', itemId: 99, title: 't', content: 'c' }), 404, 'ITEM_NOT_FOUND')
    await rejects(as('owner').create({ category: 'FREE', imageIds: [1], title: 't', content: 'c' }), 404, 'IMAGE_NOT_FOUND')
  })
})

describe('P-5 수정', () => {
  it('작성자만 수정 (다른 회원·ADMIN은 403 AUTH_FORBIDDEN), 없는 글은 404', async () => {
    const { as } = setup()
    await rejects(as('other').update(24, { title: 'x' }), 403, 'AUTH_FORBIDDEN')
    await rejects(as('admin').update(24, { title: 'x' }), 403, 'AUTH_FORBIDDEN')
    await rejects(as('owner').update(9999, { title: 'x' }), 404, 'POST_NOT_FOUND')
    await rejects(as(null).update(24, { title: 'x' }), 401, 'AUTH_UNAUTHORIZED')
  })

  it('본문 검증이 존재·권한 확인보다 먼저다 (BE 컨트롤러 파서 순서)', async () => {
    const { as } = setup()
    await rejects(as('owner').update(9999, { title: '  ' }), 400, 'INVALID_INPUT')
    await rejects(as('other').update(24, { content: '' }), 400, 'INVALID_INPUT')
  })

  it('생략 필드는 유지, itemId:null은 해제, 바뀌면 edited·updatedAt 갱신', async () => {
    const { as } = setup()
    const owner = as('owner')
    const before = await owner.get(20)
    const after = await owner.update(20, { title: '무 잎마름 (해결)', itemId: null })
    assert.equal(after.title, '무 잎마름 (해결)')
    assert.equal(after.content, before.content)
    assert.equal(after.category, before.category)
    assert.equal(after.item, null)
    assert.equal(after.edited, true)
    assert.notEqual(after.updatedAt, before.updatedAt)
    assert.equal(after.createdAt, before.createdAt)
  })

  it('바뀐 값이 없으면 edited를 바꾸지 않는다', async () => {
    const { as } = setup()
    const same = await as('owner').update(24, {})
    assert.equal(same.edited, false)
  })
})

describe('P-6 삭제', () => {
  it('다른 회원 403, ADMIN·작성자 204, 삭제 뒤 404·목록 제외·이전/다음 재연결', async () => {
    const { as, guest } = setup()
    await rejects(as('other').remove(20), 403, 'AUTH_FORBIDDEN')
    await rejects(as(null).remove(20), 401, 'AUTH_UNAUTHORIZED')
    assert.equal(await as('owner').remove(20), undefined)
    await rejects(guest.get(20), 404, 'POST_NOT_FOUND')
    await rejects(as('owner').remove(20), 404, 'POST_NOT_FOUND')
    assert.equal((await list(guest)).totalElements, 23)
    assert.equal((await guest.get(21)).prevPost.postId, 19)
    assert.equal((await guest.get(19)).nextPost.postId, 21)
    await as('admin').remove(23) // ADMIN은 타인 글 삭제 가능
    await rejects(guest.get(23), 404, 'POST_NOT_FOUND')
  })
})

describe('mock 구성', () => {
  it('게시글 mock 품목은 가격 mock I-1(region 생략) 합집합과 같다', async () => {
    const prices = createPriceMockServer({})
    const items = await createPostApi(createHttpClient({ env: mockEnv(prices.fetch) })).getItems()
    assert.deepEqual(
      items.map((i) => [i.itemId, i.name]),
      Object.entries(MOCK_POST_ITEMS).map(([id, name]) => [Number(id), name]),
    )
  })

  it('앱 인증 interceptor와 함께: AUTH_TOKEN_EXPIRED면 재발급 후 한 번만 다시 보내 작성된다', async () => {
    const server = createPostMockServer({
      now: () => NOW,
      authenticate: async (h) => (h === 'Bearer fresh' ? TOKENS['Bearer owner'] : TOKENS['Bearer expired']),
    })
    let token = 'stale'
    let refreshes = 0
    const session = {
      getAccessToken: () => token,
      refresh: async () => {
        refreshes += 1
        token = 'fresh'
        return { ok: true, outcome: 'ok' }
      },
      handleUnauthorized: () => {},
    }
    const api = createPostApi(createHttpClient({ env: mockEnv(server.fetch), interceptors: createAuthInterceptors({ session }) }))
    const created = await api.create({ category: 'FREE', title: 't', content: 'c' })
    assert.equal(refreshes, 1)
    assert.equal(created.isMine, true)
    assert.deepEqual(
      server.log.filter((e) => e.method === 'POST').map((e) => e.status),
      [401, 201],
    )
  })

  it('운영 번들 검사 표식을 가진다', () => {
    assert.equal(setup().server.marker, 'AGRIHUNGRY_DEV_MOCK_POST')
  })
})
