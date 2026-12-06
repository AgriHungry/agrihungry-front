/**
 * 댓글 수정(R-4, SCRUM-87) 동작. 화면(PostComments.vue)은 여기서 돌려준 결과를 표시만 한다.
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 *
 * 규칙(BE CommentService.update):
 * - 언급은 요청 값으로 통째로 바뀐다. 본문(LF 정규화 뒤)과 언급 목록(순서 포함)이 모두 그대로면 서버는 edited를 바꾸지 않는다.
 * - 이전에 언급한 회원이 탈퇴했으면 응답에 memberId:null로만 나온다. 다시 보낼 수 없으므로(404) 요청에서 빼야 하고,
 *   그러면 본문이 같아도 서버는 변경으로 본다.
 */
import { normalizeNewlines } from './postContract.js'
import { buildCommentBody, describeCommentError, validateCommentContent } from './reactionContract.js'

/**
 * 수정 시작 상태. 탈퇴한 회원의 언급은 선택에서 뺀다.
 * 본문에 `@닉네임` 토큰이 없는 기존 언급(다른 클라이언트가 보냈거나 닉네임이 바뀐 경우)은 `pinned`로 기억해 두었다가
 * 저장할 때 그대로 보낸다 — buildCommentBody의 "토큰이 남은 회원만" 규칙 때문에 수정으로 조용히 사라지지 않게 하기 위함이다.
 * @param {{ content: string, mentions: { memberId: number | null, nickname: string }[] }} comment
 */
export function startCommentEdit(comment) {
  const selected = comment.mentions
    .filter((m) => m.memberId !== null)
    .map(({ memberId, nickname }) => ({ memberId, nickname }))
  const withToken = new Set(buildCommentBody(comment.content, selected).mentionMemberIds ?? [])
  return {
    content: comment.content,
    selected,
    pinned: selected.filter((m) => !withToken.has(m.memberId)).map((m) => m.memberId),
    withdrawnMentions: comment.mentions.length - selected.length,
    original: { content: normalizeNewlines(comment.content), mentionIds: comment.mentions.map((m) => m.memberId) },
  }
}

/** 현재 입력으로 보낼 R-4 본문 */
export function buildEditBody(draft) {
  return buildCommentBody(draft.content, draft.selected, draft.pinned)
}

/** 본문·언급이 모두 처음과 같은가(순서 포함, 탈퇴한 언급이 있었으면 달라진 것으로 본다) */
export function isEditUnchanged(draft) {
  const body = buildEditBody(draft)
  const ids = body.mentionMemberIds ?? []
  const before = draft.original.mentionIds
  return body.content === draft.original.content && ids.length === before.length && ids.every((id, i) => id === before[i])
}

/**
 * 저장. 던지지 않고 결과를 돌려준다.
 * - invalid: 보내기 전 검증(D09) 실패 → message
 * - unchanged: 변경 없음 → 요청하지 않고 닫는다
 * - saved: 200 → comment(응답)
 * - gone: 404 COMMENT_NOT_FOUND(그 사이 삭제됨) → message, 목록을 다시 불러온다
 * - rejected: 400·403·MEMBER_NOT_FOUND 등 안내 문구가 있는 실패 → message, 입력 유지
 * - error: 그 밖의 실패(401·네트워크 등) → error, 입력 유지. 화면이 공통 오류 표시·세션 흐름에 맡긴다
 * @param {{ updateComment: Function }} api
 */
export async function submitCommentEdit(api, postId, commentId, draft) {
  const invalid = validateCommentContent(draft.content)
  if (invalid) return { status: 'invalid', message: invalid }
  if (isEditUnchanged(draft)) return { status: 'unchanged' }
  try {
    const comment = await api.updateComment(postId, commentId, buildEditBody(draft))
    return { status: 'saved', comment }
  } catch (error) {
    const message = describeCommentError(error)
    if (error?.code === 'COMMENT_NOT_FOUND') return { status: 'gone', message }
    if (message) return { status: 'rejected', message }
    return { status: 'error', error }
  }
}

/** 목록 응답에서 한 댓글만 바꾼다(전체를 다시 불러오지 않는다). 없으면 그대로 */
export function replaceComment(page, comment) {
  if (!page || !page.content.some((c) => c.commentId === comment.commentId)) return page
  return { ...page, content: page.content.map((c) => (c.commentId === comment.commentId ? comment : c)) }
}

/** 댓글 작성(+1)·삭제(-1)를 글의 commentCount에 반영한다. 제목의 댓글 수는 이 값을 그대로 쓴다. */
export function applyCommentCountDelta(post, delta) {
  if (!post) return post
  return { ...post, commentCount: Math.max(0, post.commentCount + delta) }
}
