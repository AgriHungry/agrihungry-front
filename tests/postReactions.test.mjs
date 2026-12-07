// SCRUM-35: 좋아요 P-7·P-8, 댓글 R-1~R-3, 언급 자동완성 M-14, 공유 주소.
// 앱 클라이언트(createHttpClient + createPostApi)를 게시글 개발 mock에 연결하고, BE 응답 모양을 흉내 낸 가짜 응답으로 계약 검사를 확인한다.
// BE 근거: agrihungry-back-spring scrum-32 PostLikeController·CommentController·CommentRequestParser·CommentService·MemberSearchController.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createPostApi } from '../src/features/posts/postApi.js'
import {
  applyMention,
  assertComment,
  buildCommentBody,
  describeCommentError,
  mentionQueryAt,
  postShareUrl,
  validateCommentContent,
} from '../src/features/posts/reactionContract.js'
import { MOCK_POST_MEMBERS, createPostMockServer } from '../src/mocks/post/postMockServer.js'

const TOKENS = {
  'Bearer owner': { member: { memberId: MOCK_POST_MEMBERS.OWNER, role: 'USER' } },
  'Bearer other': { member: { memberId: MOCK_POST_MEMBERS.OTHER, role: 'USER' } },
  'Bearer admin': { member: { memberId: MOCK_POST_MEMBERS.QUIET, role: 'ADMIN' } },
}
const authenticate = async (h) => TOKENS[h] ?? { problem: 'AUTH_UNAUTHORIZED' }

function setup() {
  const server = createPostMockServer({ authenticate, now: () => Date.parse('2026-12-02T10:00:00+09:00') })
  const calls = []
  const as = (t) =>
    createPostApi(
      createHttpClient({
        headers: t ? { Authorization: `Bearer ${t}` } : undefined,
        env: mockEnv((url, init) => {
          calls.push({ url: String(url), method: init.method, body: init.body, contentType: init.headers.get('Content-Type') })
          return server.fetch(url, init)
        }),
      }),
    )
  return { server, as, calls }
}
const rejects = (p, status, code) => assert.rejects(p, (e) => e.name === 'ApiError' && e.status === status && e.code === code)

describe('좋아요 P-7·P-8', () => {
  it('좋아요 201 { postId, isLiked: true, likeCount } → 상세 isLiked, 중복 409, 취소 204, 다시 취소 404', async () => {
    const { as, calls } = setup()
    const owner = as('owner')
    const before = await owner.get(23)
    const liked = await owner.like(23)
    assert.deepEqual(liked, { postId: 23, isLiked: true, likeCount: before.likeCount + 1 })
    assert.equal(calls.at(-1).body, undefined, 'P-7은 본문 없음')
    assert.equal((await owner.get(23)).isLiked, true)
    assert.equal((await as('other').get(23)).isLiked, false, 'viewer 기준')
    await rejects(owner.like(23), 409, 'ALREADY_LIKED')
    await owner.unlike(23)
    const after = await owner.get(23)
    assert.deepEqual([after.isLiked, after.likeCount], [false, before.likeCount])
    await rejects(owner.unlike(23), 404, 'LIKE_NOT_FOUND')
  })

  it('비로그인 401, 없는 글 404 POST_NOT_FOUND', async () => {
    const { as } = setup()
    await rejects(as(null).like(23), 401, 'AUTH_UNAUTHORIZED')
    await rejects(as('owner').like(9999), 404, 'POST_NOT_FOUND')
  })

  it('계약: isLiked가 true가 아니거나 likeCount가 음수면 parse 오류', async () => {
    const api = createPostApi(
      createHttpClient({
        env: mockEnv(async () =>
          new Response(JSON.stringify({ postId: 1, isLiked: false, likeCount: 1 }), { status: 201, headers: { 'Content-Type': 'application/json' } })),
      }),
    )
    await assert.rejects(api.like(1), (e) => e.kind === 'parse')
  })
})

describe('댓글 R-1~R-3', () => {
  it('목록: page 1부터, 오름차순, 삭제 댓글 자리 유지(author·content null), 언급, viewer별 isMine·canDelete', async () => {
    const { as } = setup()
    const guest = await as(null).listComments(23)
    assert.deepEqual([guest.page, guest.size, guest.totalElements], [1, 20, 4])
    const [first, deleted, withdrawn] = guest.content
    assert.deepEqual(first.mentions, [{ memberId: MOCK_POST_MEMBERS.OTHER, nickname: '농부김씨' }])
    assert.deepEqual([deleted.deleted, deleted.author, deleted.content, deleted.mentions], [true, null, null, []])
    assert.deepEqual([withdrawn.author.memberId, withdrawn.author.nickname, withdrawn.author.withdrawn], [null, '탈퇴한 회원', true])
    assert.ok(guest.content.every((c) => !c.isMine && !c.canDelete))
    const other = await as('other').listComments(23)
    assert.deepEqual(other.content.map((c) => c.canDelete), [false, false, false, true])
    const admin = await as('admin').listComments(23)
    assert.deepEqual(admin.content.map((c) => c.canDelete), [true, false, true, true])
  })

  it('작성: CRLF→LF, 언급 중복 제거·순서 유지, 201 → 마지막에 붙고 글 commentCount +1', async () => {
    const { as, calls } = setup()
    const owner = as('owner')
    const before = (await owner.get(23)).commentCount
    const created = await owner.createComment(23, { content: '첫 줄\r\n둘째 줄', mentionMemberIds: [7, 5, 7] })
    assert.equal(calls.at(-1).contentType, 'application/json')
    assert.equal(created.content, '첫 줄\n둘째 줄')
    assert.deepEqual(created.mentions.map((m) => m.memberId), [7, 5])
    assert.deepEqual([created.isMine, created.canDelete], [true, true])
    const list = await owner.listComments(23)
    assert.equal(list.content.at(-1).commentId, created.commentId)
    assert.equal((await owner.get(23)).commentCount, before + 1)
  })

  it('작성 검증: 공백만·501자 400 errors[content], 탈퇴·없는 회원 언급 404 MEMBER_NOT_FOUND(저장 안 됨), 비로그인 401', async () => {
    const { as } = setup()
    const owner = as('owner')
    await assert.rejects(owner.createComment(23, { content: ' \n ' }), (e) => {
      assert.equal(e.status, 400)
      assert.ok(describeCommentError(e).includes('500자'))
      return true
    })
    await rejects(owner.createComment(23, { content: 'x'.repeat(501) }), 400, 'INVALID_INPUT')
    const total = (await owner.listComments(23)).totalElements
    await assert.rejects(owner.createComment(23, { content: '안녕', mentionMemberIds: [MOCK_POST_MEMBERS.WITHDRAWN] }), (e) => {
      assert.equal(e.code, 'MEMBER_NOT_FOUND')
      assert.match(describeCommentError(e), /언급/)
      return true
    })
    assert.equal((await owner.listComments(23)).totalElements, total)
    await rejects(as(null).createComment(23, { content: '안녕' }), 401, 'AUTH_UNAUTHORIZED')
  })

  it('삭제: 작성자 204 → 자리 유지(deleted), 남의 댓글 403, 관리자 가능, 이미 삭제 404 COMMENT_NOT_FOUND', async () => {
    const { as } = setup()
    const created = await as('owner').createComment(23, { content: '지울 댓글' })
    await rejects(as('other').deleteComment(23, created.commentId), 403, 'AUTH_FORBIDDEN')
    await as('owner').deleteComment(23, created.commentId)
    const list = await as('owner').listComments(23)
    assert.equal(list.content.find((c) => c.commentId === created.commentId).deleted, true)
    await rejects(as('owner').deleteComment(23, created.commentId), 404, 'COMMENT_NOT_FOUND')
    const theirs = list.content.find((c) => !c.deleted && c.author.memberId === MOCK_POST_MEMBERS.OTHER)
    await as('admin').deleteComment(23, theirs.commentId)
  })

  it('없는 글의 댓글 404 POST_NOT_FOUND, size 101 400', async () => {
    const { as } = setup()
    await rejects(as(null).listComments(9999), 404, 'POST_NOT_FOUND')
    await rejects(as(null).listComments(23, { size: 101 }), 400, 'INVALID_INPUT')
  })

  it('계약: 삭제 댓글인데 content가 있거나, 살아 있는 댓글인데 author가 없으면 parse 오류', () => {
    const base = { commentId: 1, mentions: [], isMine: false, canDelete: false, createdAt: '2026-12-02T10:00:00+09:00' }
    assert.throws(() => assertComment({ ...base, deleted: true, author: null, content: 'x' }), (e) => e.kind === 'parse')
    assert.throws(() => assertComment({ ...base, deleted: false, author: null, content: 'x' }), (e) => e.kind === 'parse')
    assertComment({ ...base, deleted: true, author: null, content: null })
  })
})

describe('언급 자동완성 M-14', () => {
  it('회원 전용, 활성 회원만 접두 일치, size 1~10, 빈 nickname 400', async () => {
    const { as } = setup()
    await rejects(as(null).searchMembers('농'), 401, 'AUTH_UNAUTHORIZED')
    const found = await as('owner').searchMembers('농')
    assert.deepEqual(found.map((m) => m.nickname), ['농부김씨'])
    assert.deepEqual(Object.keys(found[0]).sort(), ['memberId', 'nickname', 'profileImageUrl'])
    assert.deepEqual(await as('owner').searchMembers('탈퇴'), [], '탈퇴 회원 제외')
    await rejects(as('owner').searchMembers('  '), 400, 'INVALID_INPUT')
    await rejects(as('owner').searchMembers('농', { size: 11 }), 400, 'INVALID_INPUT')
  })

  it('입력 중 접두어 찾기 → 고르면 `@닉네임 ` 삽입, 본문에 남은 언급만 전송', () => {
    const text = '안녕하세요 @농부'
    const q = mentionQueryAt(text, text.length)
    assert.deepEqual(q, { start: 6, prefix: '농부' })
    assert.equal(mentionQueryAt('메일a@b', 6), null, '단어 중간의 @는 언급이 아님')
    assert.equal(mentionQueryAt('@ ', 2), null)
    const applied = applyMention(text, q, text.length, '농부김씨')
    assert.deepEqual(applied, { text: '안녕하세요 @농부김씨 ', caret: 12 })
    const selected = [
      { memberId: 7, nickname: '농부김씨' },
      { memberId: 5, nickname: '초보농부' },
    ]
    assert.deepEqual(buildCommentBody(applied.text, selected), { content: '안녕하세요 @농부김씨 ', mentionMemberIds: [7] })
    assert.deepEqual(buildCommentBody('언급 없음', selected), { content: '언급 없음' })
  })

  it('댓글 D09 검사', () => {
    assert.equal(validateCommentContent('좋아요'), null)
    assert.match(validateCommentContent('　\n'), /입력/)
    assert.match(validateCommentContent('a\u0000'), /사용할 수 없는/)
    assert.equal(validateCommentContent('가'.repeat(500)), null)
    assert.match(validateCommentContent('가'.repeat(501)), /500자/)
    assert.equal(validateCommentContent('😀'.repeat(500)), null, '코드포인트 기준')
  })
})

describe('공유', () => {
  it('목록 필터 없이 상세 주소만', () => {
    assert.equal(postShareUrl('https://agri.example/', 23), 'https://agri.example/board/posts/23')
  })
})
