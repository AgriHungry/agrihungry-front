// SCRUM-87: 댓글 수정 R-4, 새 응답 필드(canEdit·edited·updatedAt), 수정 동작 규칙, 제목 개수, 삭제 확인, 프로필 연결.
// BE 근거: agrihungry-back-spring(origin/dev fbad072) CommentController·CommentService·CommentResponse, docs/db/community.md §6.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import {
  applyCommentCountDelta,
  buildEditBody,
  isEditUnchanged,
  replaceComment,
  startCommentEdit,
  submitCommentEdit,
} from '../src/features/posts/commentEditing.js'
import { createPostApi } from '../src/features/posts/postApi.js'
import { assertComment, buildCommentBody, describeCommentError } from '../src/features/posts/reactionContract.js'
import { MOCK_POST_MEMBERS, createPostMockServer } from '../src/mocks/post/postMockServer.js'

const { OWNER, OTHER, QUIET, WITHDRAWN } = MOCK_POST_MEMBERS
const TOKENS = {
  'Bearer owner': { member: { memberId: OWNER, role: 'USER' } },
  'Bearer other': { member: { memberId: OTHER, role: 'USER' } },
  'Bearer admin': { member: { memberId: QUIET, role: 'ADMIN' } },
}
const authenticate = async (h) => TOKENS[h] ?? { problem: 'AUTH_UNAUTHORIZED' }

function setup() {
  let clock = Date.parse('2026-12-02T10:00:00+09:00')
  const server = createPostMockServer({ authenticate, now: () => clock })
  const tick = (ms) => (clock += ms)
  const calls = []
  const as = (t) =>
    createPostApi(
      createHttpClient({
        headers: t ? { Authorization: `Bearer ${t}` } : undefined,
        fetch: (url, init) => {
          calls.push({ url: String(url), method: init.method, body: init.body, contentType: init.headers.get('Content-Type') })
          return server.fetch(url, init)
        },
      }),
    )
  return { server, as, calls, tick }
}
const rejects = (p, status, code) => assert.rejects(p, (e) => e.name === 'ApiError' && e.status === status && e.code === code)
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const BASE = { commentId: 1, mentions: [], isMine: false, canDelete: false, createdAt: '2026-12-02T10:00:00+09:00' }
const LIVE = { ...BASE, deleted: false, content: '안녕', author: { memberId: 3, nickname: '가나', profileImageUrl: null, withdrawn: false } }

describe('R-4 호출', () => {
  it('PATCH /posts/{postId}/comments/{commentId}에 JSON 본문 { content, mentionMemberIds }을 보내고 200 댓글을 돌려받는다', async () => {
    const { as, calls } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '처음', mentionMemberIds: [OTHER] })
    const updated = await owner.updateComment(23, created.commentId, buildCommentBody('고친 글 @농부김씨 님', [{ memberId: OTHER, nickname: '농부김씨' }]))
    const call = calls.at(-1)
    assert.equal(call.method, 'PATCH')
    assert.match(call.url, new RegExp(`/posts/23/comments/${created.commentId}$`))
    assert.equal(call.contentType, 'application/json')
    assert.deepEqual(JSON.parse(call.body), { content: '고친 글 @농부김씨 님', mentionMemberIds: [OTHER] })
    assert.equal(updated.commentId, created.commentId)
    assert.equal(updated.content, '고친 글 @농부김씨 님')
  })

  it('언급이 없으면 mentionMemberIds를 생략하고, 서버는 기존 언급을 모두 지운다', async () => {
    const { as, calls } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '@농부김씨 안녕', mentionMemberIds: [OTHER] })
    const updated = await owner.updateComment(23, created.commentId, buildCommentBody('언급 없이', []))
    assert.deepEqual(JSON.parse(calls.at(-1).body), { content: '언급 없이' })
    assert.deepEqual(updated.mentions, [])
  })

  it('commentId·postId가 양의 정수가 아니면 요청 없이 TypeError', async () => {
    const { as, calls } = setup()
    const before = calls.length
    await assert.rejects(as('owner').updateComment(23, 0, { content: 'x' }), TypeError)
    await assert.rejects(as('owner').updateComment(0, 1, { content: 'x' }), TypeError)
    assert.equal(calls.length, before)
  })
})

describe('새 응답 필드 canEdit·edited·updatedAt (선택 항목)', () => {
  it('옛 응답(세 필드 없음)도 parse 오류 없이 받고 canEdit false·edited false·updatedAt = createdAt으로 다룬다', () => {
    const comment = assertComment(LIVE)
    assert.deepEqual([comment.canEdit, comment.edited, comment.updatedAt], [false, false, LIVE.createdAt])
    const deleted = assertComment({ ...BASE, deleted: true, author: null, content: null })
    assert.deepEqual([deleted.canEdit, deleted.edited], [false, false])
  })

  it('옛 응답으로 목록·작성을 받아도 수정 버튼이 생기지 않는다(canEdit false)', async () => {
    const legacy = { ...LIVE, isMine: true, canDelete: true } // 세 필드 없음
    const api = createPostApi(
      createHttpClient({
        fetch: async (url, init) =>
          new Response(
            JSON.stringify(
              init.method === 'GET' ? { content: [legacy], page: 1, size: 20, totalElements: 1, totalPages: 1 } : legacy,
            ),
            { status: init.method === 'POST' ? 201 : 200, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    )
    const list = await api.listComments(23)
    assert.equal(list.content[0].canEdit, false)
    assert.equal(list.content[0].edited, false)
    assert.equal((await api.createComment(23, { content: '안녕' })).canEdit, false)
  })

  it('있으면 값을 그대로 쓰고(canEdit·edited true, updatedAt), 형식이 틀리면 parse 오류', () => {
    const updatedAt = '2026-12-02T11:00:00+09:00'
    const full = assertComment({ ...LIVE, canEdit: true, edited: true, updatedAt })
    assert.deepEqual([full.canEdit, full.edited, full.updatedAt], [true, true, updatedAt])
    for (const bad of [{ canEdit: 'yes' }, { edited: 1 }, { updatedAt: 'not-a-date' }, { updatedAt: null }, { canEdit: null }]) {
      assert.throws(() => assertComment({ ...LIVE, ...bad }), (e) => e.kind === 'parse', JSON.stringify(bad))
    }
  })

  it('삭제 자리는 서버가 canEdit true를 보내도 수정 불가로 다룬다', () => {
    assert.equal(assertComment({ ...BASE, deleted: true, author: null, content: null, canEdit: true, edited: true }).canEdit, false)
  })
})

describe('mock R-4 규칙 (BE CommentService.update)', () => {
  it('목록: canEdit는 내 댓글만(ADMIN·비회원 false), 삭제 자리는 canEdit·edited false에 updatedAt = createdAt', async () => {
    const { as } = setup()
    const guest = await as(null).listComments(23)
    assert.ok(guest.content.every((c) => !c.canEdit && !c.edited))
    const other = await as('other').listComments(23)
    assert.deepEqual(other.content.map((c) => c.canEdit), [false, false, false, true])
    const admin = await as('admin').listComments(23)
    // ADMIN(회원 5)은 남의 댓글을 지울 수는 있어도 고칠 수는 없다. 자기 댓글(첫 번째)만 canEdit
    assert.deepEqual(admin.content.map((c) => c.canEdit), [true, false, false, false])
    assert.deepEqual(admin.content.map((c) => c.canDelete), [true, false, true, true])
    const deleted = guest.content[1]
    assert.deepEqual([deleted.deleted, deleted.canEdit, deleted.edited, deleted.updatedAt], [true, false, false, deleted.createdAt])
    assert.ok(guest.content.every((c) => c.updatedAt === c.createdAt), '수정 전에는 updatedAt = createdAt')
  })

  it('본인이 수정하면 edited true, updatedAt이 createdAt보다 늦다. 목록·응답이 같다', async () => {
    const { as, tick } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '처음' })
    assert.deepEqual([created.canEdit, created.edited, created.updatedAt], [true, false, created.createdAt])
    tick(60_000)
    const updated = await owner.updateComment(23, created.commentId, { content: '고침' })
    assert.deepEqual([updated.content, updated.edited, updated.canEdit], ['고침', true, true])
    assert.ok(Date.parse(updated.updatedAt) > Date.parse(updated.createdAt))
    const listed = (await owner.listComments(23)).content.find((c) => c.commentId === created.commentId)
    assert.deepEqual(listed, updated)
    tick(60_000)
    const again = await owner.updateComment(23, created.commentId, { content: '또 고침' })
    assert.ok(Date.parse(again.updatedAt) > Date.parse(updated.updatedAt), '다시 고치면 updatedAt이 더 늦어진다')
  })

  it('본문(LF 정규화 뒤)과 언급(순서 포함)이 모두 그대로면 edited·updatedAt을 바꾸지 않고 200', async () => {
    const { as } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '줄1\n줄2', mentionMemberIds: [OTHER, QUIET] })
    const same = await owner.updateComment(23, created.commentId, { content: '줄1\r\n줄2', mentionMemberIds: [OTHER, QUIET, OTHER] })
    assert.deepEqual([same.edited, same.updatedAt], [false, created.updatedAt])
    const reordered = await owner.updateComment(23, created.commentId, { content: '줄1\n줄2', mentionMemberIds: [QUIET, OTHER] })
    assert.equal(reordered.edited, true, '언급 순서가 바뀌면 변경')
    assert.deepEqual(reordered.mentions.map((m) => m.memberId), [QUIET, OTHER])
  })

  it('언급은 통째로 교체된다: 생략·[]는 모두 삭제, 중복은 한 번(처음 순서)', async () => {
    const { as } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '글', mentionMemberIds: [OTHER] })
    const swapped = await owner.updateComment(23, created.commentId, { content: '글', mentionMemberIds: [QUIET, QUIET, OWNER] })
    assert.deepEqual(swapped.mentions.map((m) => m.memberId), [QUIET, OWNER])
    const emptied = await owner.updateComment(23, created.commentId, { content: '글', mentionMemberIds: [] })
    assert.deepEqual(emptied.mentions, [])
    await owner.updateComment(23, created.commentId, { content: '글', mentionMemberIds: [OTHER] })
    const omitted = await owner.updateComment(23, created.commentId, { content: '글' })
    assert.deepEqual(omitted.mentions, [])
  })

  it('작성자만 가능: 다른 회원·ADMIN 403 AUTH_FORBIDDEN, 비로그인 401 (댓글은 바뀌지 않는다)', async () => {
    const { as } = setup()
    const created = await as('owner').createComment(23, { content: '내 글' })
    await rejects(as('other').updateComment(23, created.commentId, { content: '탈취' }), 403, 'AUTH_FORBIDDEN')
    await rejects(as('admin').updateComment(23, created.commentId, { content: '탈취' }), 403, 'AUTH_FORBIDDEN')
    await rejects(as(null).updateComment(23, created.commentId, { content: '탈취' }), 401, 'AUTH_UNAUTHORIZED')
    const now = (await as('owner').listComments(23)).content.find((c) => c.commentId === created.commentId)
    assert.deepEqual([now.content, now.edited], ['내 글', false])
  })

  it('탈퇴·없는 회원 언급은 404 MEMBER_NOT_FOUND이고 본문·언급 모두 그대로', async () => {
    const { as } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '원문', mentionMemberIds: [OTHER] })
    await rejects(owner.updateComment(23, created.commentId, { content: '바뀐 글', mentionMemberIds: [OTHER, WITHDRAWN] }), 404, 'MEMBER_NOT_FOUND')
    await rejects(owner.updateComment(23, created.commentId, { content: '바뀐 글', mentionMemberIds: [99999] }), 404, 'MEMBER_NOT_FOUND')
    const now = (await owner.listComments(23)).content.find((c) => c.commentId === created.commentId)
    assert.deepEqual([now.content, now.edited, now.mentions.map((m) => m.memberId)], ['원문', false, [OTHER]])
  })

  it('오류 순서: 본문 400 → 댓글 404 → 작성자 아님 403 → 언급 404', async () => {
    const { as } = setup()
    const created = await as('owner').createComment(23, { content: '내 글' })
    await rejects(as('other').updateComment(23, created.commentId, { content: ' \n ' }), 400, 'INVALID_INPUT')
    await rejects(as('owner').updateComment(23, created.commentId, { content: 'x'.repeat(501) }), 400, 'INVALID_INPUT')
    await rejects(as('owner').updateComment(23, created.commentId, { content: '글', mentionMemberIds: ['7'] }), 400, 'INVALID_INPUT')
    await rejects(as('other').updateComment(23, created.commentId, { content: '글', mentionMemberIds: [WITHDRAWN] }), 403, 'AUTH_FORBIDDEN')
    await rejects(as('owner').updateComment(23, 99999, { content: '글' }), 404, 'COMMENT_NOT_FOUND')
    await rejects(as('owner').updateComment(9999, created.commentId, { content: '글' }), 404, 'POST_NOT_FOUND')
    await rejects(as('owner').updateComment(22, created.commentId, { content: '글' }), 404, 'COMMENT_NOT_FOUND') // 다른 글의 댓글 ID
    await assert.rejects(as('owner').updateComment(23, created.commentId, { content: ' ' }), (e) => /500자/.test(describeCommentError(e)))
  })

  it('삭제된 댓글은 404 COMMENT_NOT_FOUND', async () => {
    const { as } = setup()
    const created = await as('owner').createComment(23, { content: '곧 삭제' })
    await as('owner').deleteComment(23, created.commentId)
    await rejects(as('owner').updateComment(23, created.commentId, { content: '고침' }), 404, 'COMMENT_NOT_FOUND')
  })

  it('이전에 언급한 회원이 탈퇴한 댓글: 응답은 memberId null·"탈퇴한 회원", 그 항목을 빼야만 저장된다(본문이 같아도 변경)', async () => {
    const { as } = setup()
    const owner = as('owner')
    const seeded = (await owner.listComments(22)).content.find((c) => c.canEdit)
    assert.deepEqual(seeded.mentions, [
      { memberId: OTHER, nickname: '농부김씨' },
      { memberId: null, nickname: '탈퇴한 회원' },
    ])
    await rejects(owner.updateComment(22, seeded.commentId, { content: seeded.content, mentionMemberIds: [OTHER, WITHDRAWN] }), 404, 'MEMBER_NOT_FOUND')
    const cleaned = await owner.updateComment(22, seeded.commentId, { content: seeded.content, mentionMemberIds: [OTHER] })
    assert.deepEqual([cleaned.edited, cleaned.mentions.map((m) => m.memberId)], [true, [OTHER]])
  })
})

describe('수정 시작·변경 판단 (commentEditing)', () => {
  const comment = (over) => ({ ...LIVE, canEdit: true, ...over })

  it('기존 언급을 선택으로 채우되 탈퇴한 회원(memberId null)은 뺀다', () => {
    const draft = startCommentEdit(
      comment({ content: '@가나 @다라 안녕', mentions: [{ memberId: 3, nickname: '가나' }, { memberId: null, nickname: '탈퇴한 회원' }, { memberId: 4, nickname: '다라' }] }),
    )
    assert.deepEqual(draft.selected, [{ memberId: 3, nickname: '가나' }, { memberId: 4, nickname: '다라' }])
    assert.equal(draft.withdrawnMentions, 1)
    assert.deepEqual(draft.pinned, [])
  })

  it('본문에 토큰이 없는 기존 언급은 pinned로 기억해 토큰 없이도 보낸다(조용히 사라지지 않는다)', () => {
    const draft = startCommentEdit(comment({ content: '토큰 없이 쓴 글', mentions: [{ memberId: 3, nickname: '가나' }, { memberId: 4, nickname: '다라' }] }))
    assert.deepEqual(draft.pinned, [3, 4])
    assert.deepEqual(buildEditBody(draft), { content: '토큰 없이 쓴 글', mentionMemberIds: [3, 4] })
    // 같은 입력을 pinned 없이 보내면 기존 규칙대로 사라진다 — pinned가 이를 막는다
    assert.deepEqual(buildCommentBody(draft.content, draft.selected), { content: '토큰 없이 쓴 글' })
  })

  it('토큰이 있던 언급은 본문에서 토큰을 지우면 빠진다(기존 규칙 그대로), pinned는 선택에서 직접 빼야 빠진다', () => {
    const draft = startCommentEdit(comment({ content: '@가나 안녕, 다라도', mentions: [{ memberId: 3, nickname: '가나' }, { memberId: 4, nickname: '다라' }] }))
    assert.deepEqual(draft.pinned, [4])
    assert.deepEqual(buildEditBody({ ...draft, content: '그냥 안녕' }).mentionMemberIds, [4])
    assert.equal(buildEditBody({ ...draft, content: '그냥 안녕', selected: draft.selected.filter((m) => m.memberId !== 4) }).mentionMemberIds, undefined)
  })

  it('처음 그대로면 변경 없음(CRLF 정규화 포함), 본문·언급이 달라지거나 순서가 바뀌면 변경', () => {
    const base = comment({ content: '줄1\n줄2 @가나', mentions: [{ memberId: 3, nickname: '가나' }, { memberId: 4, nickname: '다라' }] })
    const draft = startCommentEdit(base)
    assert.equal(isEditUnchanged(draft), true)
    assert.equal(isEditUnchanged({ ...draft, content: '줄1\r\n줄2 @가나' }), true)
    assert.equal(isEditUnchanged({ ...draft, content: '줄1\n줄2 @가나!' }), false)
    assert.equal(isEditUnchanged({ ...draft, selected: draft.selected.slice(0, 1), pinned: [] }), false)
    assert.equal(isEditUnchanged({ ...draft, selected: [...draft.selected].reverse() }), false)
    assert.equal(isEditUnchanged({ ...draft, selected: [...draft.selected, { memberId: 9, nickname: '새' }], content: '줄1\n줄2 @가나 @새' }), false)
  })

  it('탈퇴한 언급이 있던 댓글은 아무것도 안 고쳐도 변경이다(서버 규칙: 탈퇴 항목을 빼면 목록이 달라진다)', () => {
    const draft = startCommentEdit(comment({ content: '@가나', mentions: [{ memberId: 3, nickname: '가나' }, { memberId: null, nickname: '탈퇴한 회원' }] }))
    assert.equal(isEditUnchanged(draft), false)
    assert.deepEqual(buildEditBody(draft), { content: '@가나', mentionMemberIds: [3] })
  })
})

describe('수정 저장 결과 (submitCommentEdit)', () => {
  const draftOf = (over) => ({ ...startCommentEdit({ ...LIVE, canEdit: true, content: '원문' }), ...over })
  const apiOf = (impl) => {
    const calls = []
    return { calls, updateComment: async (...args) => (calls.push(args), impl(...args)) }
  }
  const apiError = (status, code, errors) => Object.assign(new Error(code), { name: 'ApiError', status, code, errors })

  it('변경 없음: 요청을 보내지 않는다', async () => {
    const api = apiOf(() => assert.fail('호출하면 안 됨'))
    assert.deepEqual(await submitCommentEdit(api, 23, 1, draftOf()), { status: 'unchanged' })
    assert.equal(api.calls.length, 0)
  })

  it('검증 실패(공백만·501자·NUL): 요청 없이 invalid + 안내 문구', async () => {
    const api = apiOf(() => assert.fail('호출하면 안 됨'))
    for (const content of [' \n ', 'x'.repeat(501), 'a\u0000b']) {
      const outcome = await submitCommentEdit(api, 23, 1, draftOf({ content }))
      assert.equal(outcome.status, 'invalid')
      assert.ok(outcome.message.length > 0)
    }
    assert.equal(api.calls.length, 0)
  })

  it('성공: R-4 본문을 보내고 응답 댓글을 돌려준다', async () => {
    const saved = { ...LIVE, content: '새 글', edited: true, canEdit: true }
    const api = apiOf(() => saved)
    const outcome = await submitCommentEdit(api, 23, 7, draftOf({ content: '새 글' }))
    assert.deepEqual(outcome, { status: 'saved', comment: saved })
    assert.deepEqual(api.calls, [[23, 7, { content: '새 글' }]])
  })

  it('실패별 상태: COMMENT_NOT_FOUND=gone, 400·MEMBER_NOT_FOUND·403=rejected(문구), 401·네트워크=error(원본 오류)', async () => {
    const run = (error) => submitCommentEdit(apiOf(() => Promise.reject(error)), 23, 7, draftOf({ content: '새 글' }))
    const gone = await run(apiError(404, 'COMMENT_NOT_FOUND'))
    assert.deepEqual([gone.status, gone.message], ['gone', '이미 삭제되었거나 찾을 수 없는 댓글입니다.'])
    const member = await run(apiError(404, 'MEMBER_NOT_FOUND'))
    assert.equal(member.status, 'rejected')
    assert.match(member.message, /언급/)
    const bad = await run(apiError(400, 'INVALID_INPUT', [{ field: 'content', message: 'x' }]))
    assert.equal(bad.status, 'rejected')
    assert.match(bad.message, /500자/)
    const mention = await run(apiError(400, 'INVALID_INPUT', [{ field: 'mentionMemberIds', message: 'x' }]))
    assert.match(mention.message, /언급/)
    const forbidden = await run(apiError(403, 'AUTH_FORBIDDEN'))
    assert.deepEqual([forbidden.status, forbidden.message], ['rejected', '내가 쓴 댓글만 수정할 수 있습니다.'])
    const unauthorized = apiError(401, 'AUTH_UNAUTHORIZED')
    assert.deepEqual(await run(unauthorized), { status: 'error', error: unauthorized })
    const network = new TypeError('network')
    assert.deepEqual(await run(network), { status: 'error', error: network })
  })

  it('mock 서버 통합: 탈퇴한 언급을 뺀 본문으로 저장하면 edited true, 토큰 없는 기존 언급은 유지된다', async () => {
    const { as } = setup()
    const owner = as('owner')
    const seeded = (await owner.listComments(22)).content.find((c) => c.canEdit)
    const draft = startCommentEdit(seeded) // 본문에 @농부김씨 토큰이 없고, 탈퇴한 회원 언급이 하나 있다
    assert.deepEqual([draft.pinned, draft.withdrawnMentions], [[OTHER], 1])
    const outcome = await submitCommentEdit(owner, 22, seeded.commentId, draft)
    assert.equal(outcome.status, 'saved')
    assert.deepEqual(outcome.comment.mentions, [{ memberId: OTHER, nickname: '농부김씨' }])
    assert.equal(outcome.comment.edited, true)
    // 두 번째 저장: 이제는 변경 없음 → 요청하지 않는다
    assert.equal((await submitCommentEdit(owner, 22, seeded.commentId, startCommentEdit(outcome.comment))).status, 'unchanged')
  })

  it('mock 서버 통합: 저장 전에 삭제된 댓글은 gone', async () => {
    const { as } = setup()
    const owner = as('owner')
    const created = await owner.createComment(23, { content: '곧 삭제' })
    const draft = { ...startCommentEdit(created), content: '고침' }
    await owner.deleteComment(23, created.commentId)
    assert.equal((await submitCommentEdit(owner, 23, created.commentId, draft)).status, 'gone')
  })
})

describe('목록의 한 댓글만 바꾸기 (replaceComment)', () => {
  const page = { content: [{ commentId: 1, content: 'a' }, { commentId: 2, content: 'b' }, { commentId: 3, content: 'c' }], page: 2, totalElements: 41, totalPages: 3 }

  it('같은 commentId만 바꾸고 나머지·페이지 정보는 그대로 둔다', () => {
    const next = replaceComment(page, { commentId: 2, content: 'B' })
    assert.deepEqual(next.content.map((c) => c.content), ['a', 'B', 'c'])
    assert.deepEqual([next.page, next.totalElements, next.totalPages], [2, 41, 3])
    assert.equal(next.content[0], page.content[0])
    assert.equal(page.content[1].content, 'b', '원본은 바뀌지 않는다')
  })

  it('목록에 없는 댓글이면 같은 목록을 그대로 돌려준다', () => {
    assert.equal(replaceComment(page, { commentId: 99 }), page)
    assert.equal(replaceComment(null, { commentId: 1 }), null)
  })
})

describe('댓글 개수: 제목과 글의 commentCount가 항상 같다', () => {
  it('작성 +1·삭제 -1을 글에 반영하고 0 아래로 내려가지 않는다', () => {
    const post = { postId: 1, commentCount: 0, likeCount: 4 }
    assert.deepEqual(applyCommentCountDelta(post, 1), { ...post, commentCount: 1 })
    assert.equal(applyCommentCountDelta(post, -1).commentCount, 0)
    assert.equal(applyCommentCountDelta(null, 1), null)
  })

  it('삭제된 자리를 포함하는 totalElements와 달리, 글의 commentCount는 서버의 값과 같게 유지된다', async () => {
    const { as } = setup()
    const owner = as('owner')
    let post = await owner.get(23)
    const countOnServer = async () => (await owner.get(23)).commentCount
    const created = await owner.createComment(23, { content: '추가' })
    post = applyCommentCountDelta(post, 1)
    assert.equal(post.commentCount, await countOnServer())
    await owner.deleteComment(23, created.commentId)
    post = applyCommentCountDelta(post, -1)
    assert.equal(post.commentCount, await countOnServer(), '삭제 뒤 제목 수 = 글의 수')
    const list = await owner.listComments(23)
    const live = list.content.filter((c) => !c.deleted).length
    assert.equal(post.commentCount, live, '살아 있는 댓글 수와 같다')
    assert.ok(list.totalElements > post.commentCount, 'totalElements는 삭제 자리를 포함해 더 크다 — 제목에 쓰면 어긋난다')
  })

  it('PostComments의 제목은 commentCount 속성만 쓰고(totalElements 금지), PostDetailView가 글의 commentCount를 넘긴다', () => {
    const comments = read('src/components/board/PostComments.vue')
    const detail = read('src/views/board/PostDetailView.vue')
    const title = comments.match(/<h2 id="comments-title">([^<]*)<\/h2>/)?.[1] ?? ''
    assert.match(title, /\{\{ commentCount \}\}/)
    assert.doesNotMatch(title, /totalElements/)
    assert.match(comments, /commentCount: \{ type: Number, required: true \}/)
    assert.match(detail, /:comment-count="p\.commentCount"/)
    assert.match(detail, /댓글 \{\{ p\.commentCount \}\}/)
    assert.match(detail, /applyCommentCountDelta\(post\.value, delta\)/)
    // 페이지 수 계산은 자리를 포함한 totalElements를 그대로 쓴다
    assert.match(comments, /const total = \(result\.value\?\.totalElements \?\? 0\) \+ 1/)
    assert.match(comments, /Math\.ceil\(total \/ COMMENT_PAGE_SIZE\)/)
  })
})

describe('댓글 화면 구조 (소스 확인)', () => {
  const comments = read('src/components/board/PostComments.vue')
  const field = read('src/components/board/CommentField.vue')
  const css = read('src/styles/base.css')

  it('수정하기는 canEdit일 때만 보이고, 수정 중인 댓글에는 삭제 버튼이 없다', () => {
    assert.match(comments, /v-if="c\.canEdit"[^>]*[\s\S]*?수정하기/)
    const editForm = comments.slice(comments.indexOf('class="form post-comment__edit"'), comments.indexOf('<template v-else>', comments.indexOf('class="form post-comment__edit"')))
    assert.ok(editForm.includes('저장') && editForm.includes('취소'))
    assert.doesNotMatch(editForm, /askDelete|onDelete/)
    assert.match(comments, /:disabled="draft !== null \|\| saving"/, '한 번에 한 댓글만 수정')
  })

  it('작성과 수정이 같은 CommentField를 쓴다(자동완성 로직이 PostComments에 복사돼 있지 않다)', () => {
    assert.equal((comments.match(/<CommentField/g) ?? []).length, 2)
    assert.doesNotMatch(comments, /mentionQueryAt|insertMention|searchMembers/)
    assert.match(field, /mentionQueryAt/)
    assert.match(field, /insertMention/)
  })

  it('수정 입력 칸: 레이블, 오류·글자 수 aria-describedby, Esc는 후보가 열려 있으면 후보만 닫는다', () => {
    assert.match(field, /<label :for="`\$\{id\}-content`">\{\{ label \}\}<\/label>/)
    assert.match(field, /:aria-describedby="`\$\{id\}-count \$\{id\}-msg`"/)
    assert.match(field, /:aria-invalid="error \? 'true' : undefined"/)
    assert.match(field, /@keydown\.esc="onEscape"/)
    const esc = field.slice(field.indexOf('function onEscape'), field.indexOf('onBeforeUnmount(closeMentions)'))
    assert.ok(esc.indexOf('mentionQuery.value') < esc.indexOf("emit('escape')"), '후보 확인이 취소보다 먼저')
    assert.match(esc, /event\.stopPropagation\(\)/)
    assert.match(esc, /isComposing/)
    assert.match(comments, /@escape="cancelEdit"/)
  })

  it('수정 뒤 초점은 그 댓글의 수정하기로, 결과는 role=status로 알린다', () => {
    assert.match(comments, /id="`comment-edit-btn-\$\{c\.commentId\}`"|:id="`comment-edit-btn-\$\{c\.commentId\}`"/)
    assert.match(comments, /function focusEditButton\(commentId\)/)
    assert.match(comments, /editStatus\.value = '댓글을 수정했습니다\.'/)
    assert.match(comments, /<p class="visually-hidden" role="status">\{\{ editStatus \}\}<\/p>/)
    assert.match(comments, /result\.value = replaceComment\(result\.value, outcome\.comment\)/)
    const saved = comments.slice(comments.indexOf("outcome.status === 'saved'"), comments.indexOf("outcome.status === 'unchanged'"))
    assert.doesNotMatch(saved, /load\(/, '저장 성공은 목록 전체를 다시 불러오지 않는다')
  })

  it('수정됨: edited인 댓글의 시각 옆에 글 상세와 같은 방식으로 표시', () => {
    assert.match(comments, /<span v-if="c\.edited">수정됨 \{\{ formatPostDateTime\(c\.updatedAt\) \}\}<\/span>/)
    assert.match(read('src/views/board/PostDetailView.vue'), /v-if="p\.edited" class="post-article__date">수정됨 \{\{ formatPostDateTime\(p\.updatedAt\) \}\}/)
  })

  it('삭제 확인은 글 삭제와 같은 모양: alertdialog, 취소가 앞, 삭제하기는 위험 색(채움)이며 기본 초록 버튼이 아니다', () => {
    const confirm = comments.slice(comments.indexOf('class="post-confirm"'), comments.indexOf('<template v-else>', comments.indexOf('class="post-confirm"')))
    assert.match(confirm, /role="alertdialog"/)
    assert.ok(confirm.indexOf('@click="cancelDelete"') < confirm.indexOf('@click="onDelete(c.commentId)"'), '취소가 먼저')
    assert.ok(confirm.indexOf('취소') < confirm.indexOf('삭제하기'))
    assert.match(confirm, /class="button button--danger-solid"[^>]*\s+:disabled="deletingId !== null"\s+@click="onDelete\(c\.commentId\)"/)
    assert.doesNotMatch(confirm, /class="button"\s/)
    // 글 삭제 확인과 같은 클래스
    const detail = read('src/views/board/PostDetailView.vue')
    for (const cls of ['post-confirm__title', 'post-confirm__message', 'post-confirm__buttons', 'button--danger-solid', 'button--secondary']) {
      assert.ok(detail.includes(cls) && confirm.includes(cls), cls)
    }
  })

  it('작성자 이름은 프로필 링크(탈퇴한 회원은 글자만), 프로필 사진은 기존 avatar 규칙으로 보인다', () => {
    assert.match(comments, /<strong v-if="c\.author\.withdrawn \|\| !c\.author\.memberId" class="post-comment__author">탈퇴한 회원<\/strong>/)
    assert.match(comments, /:to="\{ name: 'member-profile', params: \{ memberId: c\.author\.memberId \} \}"/)
    assert.match(comments, /v-if="c\.author\.profileImageUrl && !c\.author\.withdrawn"[\s\S]{0,120}class="avatar avatar--small"[\s\S]{0,80}:src="c\.author\.profileImageUrl"/)
    assert.match(comments, /avatar avatar--small avatar--empty" aria-hidden="true"/)
    assert.match(css, /\.post-comments a\.post-comment__author \{/)
    assert.match(css, /\.post-comments \.post-comment__author \{[^}]*min-height: var\(--touch-min\)/)
  })

  it('언급된 회원은 프로필 링크, 탈퇴한 회원(memberId null)은 글자만', () => {
    const mentions = comments.slice(comments.indexOf('post-comment__mentions'), comments.indexOf('post-comment__actions'))
    assert.match(mentions, /<span v-if="m\.memberId === null">@\{\{ m\.nickname \}\}<\/span>/)
    assert.match(mentions, /<RouterLink v-else :to="\{ name: 'member-profile', params: \{ memberId: m\.memberId \} \}">@\{\{ m\.nickname \}\}<\/RouterLink>/)
  })

  it('새 CSS는 base.css 변수만 쓰고(색 하드코딩 없음), 누르는 버튼은 52px 이상이다', () => {
    const start = css.indexOf('.post-comment__head {')
    const mine = css.slice(start, css.indexOf('.mention-options {', start))
    assert.ok(mine.length > 500)
    assert.doesNotMatch(mine, /#[0-9a-fA-F]{3,8}\b|rgba?\(/)
    assert.match(mine, /\.post-comment__edit-buttons \.button \{\s*min-height: 54px/)
  })
})
