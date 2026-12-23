import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError } from '../src/api/ApiError.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { createIdempotencyKey, createKeyedSend } from '../src/features/posts/idempotencyKey.js'
import { createPostApi } from '../src/features/posts/postApi.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { MOCK_POST_MEMBERS, createPostMockServer } from '../src/mocks/post/postMockServer.js'

const KEY_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('Idempotency-Key 만들기 (SCRUM-176)', () => {
  it('randomUUID가 있으면 그것을, 없으면 getRandomValues로 같은 형식을 만든다', () => {
    const fallback = { getRandomValues: (bytes) => crypto.getRandomValues(bytes) }
    for (const make of [() => createIdempotencyKey(), () => createIdempotencyKey(fallback)]) {
      const made = Array.from({ length: 50 }, make)
      for (const key of made) assert.match(key, KEY_SHAPE)
      assert.equal(new Set(made).size, made.length)
    }
    assert.equal(createIdempotencyKey({ randomUUID: () => 'from-random-uuid' }), 'from-random-uuid')
    // 버전·변형 비트 위치
    const fill = (value) => ({ getRandomValues: (bytes) => bytes.fill(value) })
    assert.equal(createIdempotencyKey(fill(0x00)), '00000000-0000-4000-8000-000000000000')
    assert.equal(createIdempotencyKey(fill(0xff)), 'ffffffff-ffff-4fff-bfff-ffffffffffff')
  })
})

describe('같은 키를 다시 쓰는 조건 (SCRUM-176)', () => {
  const setup = () => {
    let made = 0
    const send = createKeyedSend(() => `key-${(made += 1)}`)
    const used = []
    const attempt = (body, error) =>
      send(body, async (key) => {
        used.push(key)
        if (error) throw error
        return key
      }).catch((thrown) => assert.equal(thrown, error))
    return { attempt, used }
  }
  const lost = new ApiError({ kind: 'network' })
  const rejected = new ApiError({ kind: 'http', status: 400 })

  it('결과를 모르는 같은 본문의 재전송만 같은 키다', async () => {
    const { attempt, used } = setup()
    const body = { content: '가' }
    await attempt(body, lost)
    await attempt({ ...body }, new ApiError({ kind: 'http', status: 503 }))
    await attempt(body, rejected) // 서버가 응답했다
    await attempt(body, lost)
    await attempt({ content: '나' }, lost) // 본문이 다르다
    await attempt(body) // 직전에 보낸 본문과 다르다
    await attempt(body) // 성공 뒤
    assert.deepEqual(used, ['key-1', 'key-1', 'key-1', 'key-2', 'key-3', 'key-4', 'key-5'])
  })
})

describe('게시글 mock 서버의 같은 키 재요청 (SCRUM-176)', () => {
  const setup = () => {
    const server = createPostMockServer({
      authenticate: async (authorization) => ({ member: { memberId: Number(authorization.split(' ')[1]) } }),
    })
    const as = (memberId) =>
      createPostApi(createHttpClient({ headers: { Authorization: `Bearer ${memberId}` }, env: mockEnv(server.fetch) }))
    return { server, owner: as(MOCK_POST_MEMBERS.OWNER), other: as(MOCK_POST_MEMBERS.OTHER) }
  }
  const post = (title) => ({ category: 'FREE', title, content: '본문' })
  const key = { idempotencyKey: 'key-1' }

  it('글: 같은 회원·같은 키는 첫 글을 돌려주고, 다른 회원·다른 키·키 없음은 새로 만든다', async () => {
    const { server, owner, other } = setup()
    const before = server.data.posts.length
    const first = await owner.create(post('처음'), key)
    const again = await owner.create(post('바뀐 제목'), key)
    assert.equal(again.postId, first.postId)
    assert.equal(again.title, '처음')
    assert.equal(server.data.posts.length, before + 1)

    await other.create(post('다른 회원'), key)
    await owner.create(post('다른 키'), { idempotencyKey: 'key-2' })
    await owner.create(post('키 없음'))
    await owner.create(post('키 없음'))
    assert.equal(server.data.posts.length, before + 5)

    await owner.remove(first.postId)
    await assert.rejects(owner.create(post('처음'), key), { status: 404, code: 'POST_NOT_FOUND' })
  })

  it('글: 첫 저장에 붙은 사진이 있어도 재요청은 성공한다', async () => {
    const { owner } = setup()
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], 'a.jpg', { type: 'image/jpeg' })
    const { imageId } = await owner.images.upload(jpeg)
    const body = { ...post('사진 글'), imageIds: [imageId] }
    const first = await owner.create(body, key)
    assert.equal((await owner.create(body, key)).postId, first.postId)
  })

  it('댓글: 같은 키는 첫 댓글을 돌려주고 댓글 수가 늘지 않는다. 지운 뒤에는 COMMENT_NOT_FOUND', async () => {
    const { server, owner } = setup()
    const count = () => server.data.posts.find((p) => p.postId === 11).commentCount
    const before = count()
    const first = await owner.createComment(11, { content: '처음' }, key)
    const again = await owner.createComment(11, { content: '바뀐 본문' }, key)
    assert.equal(again.commentId, first.commentId)
    assert.equal(again.content, '처음')
    assert.equal(count(), before + 1)

    await owner.deleteComment(11, first.commentId)
    await assert.rejects(owner.createComment(11, { content: '처음' }, key), { status: 404, code: 'COMMENT_NOT_FOUND' })
  })

  it('형식에 어긋난 키는 400이다', async () => {
    const { owner } = setup()
    for (const idempotencyKey of ['a'.repeat(65), 'has space', 'dot.']) {
      await assert.rejects(owner.create(post('x'), { idempotencyKey }), { status: 400 }, idempotencyKey)
    }
  })
})
