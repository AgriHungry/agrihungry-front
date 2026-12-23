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
import {
  buildCommentBody,
  describeCommentError,
  mentionIdsIn,
  validateCommentContent,
  validateMentionCount,
} from './reactionContract.js'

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
    original: {
      content: normalizeNewlines(comment.content),
      mentionIds: comment.mentions.map((m) => m.memberId),
      selectedIds: selected.map((m) => m.memberId), // 탈퇴한 언급을 뺀 시작 선택(사용자가 바꿨는지 판단용)
    },
  }
}

/** 현재 입력으로 보낼 R-4 본문 */
export function buildEditBody(draft) {
  return buildCommentBody(draft.content, draft.selected, draft.pinned)
}

/** 본문·언급이 모두 처음과 같은가(순서 포함, 탈퇴한 언급이 있었으면 달라진 것으로 본다) */
export function isEditUnchanged(draft) {
  const body = buildEditBody(draft)
  const ids = mentionIdsIn(draft.content, draft.selected, draft.pinned) // 상한 전 값: 손대지 않은 댓글은 "변경 없음"이다
  const before = draft.original.mentionIds
  return body.content === draft.original.content && ids.length === before.length && ids.every((id, i) => id === before[i])
}

/**
 * 저장. 던지지 않고 결과를 돌려준다.
 * - invalid: 보내기 전 검증(D09·언급 상한) 실패 → message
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
  const tooMany = validateMentionCount(draft.content, draft.selected, draft.pinned)
  if (tooMany) return { status: 'invalid', message: tooMany }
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

// ---------------------------------------------------------------- 수정 중 입력 보호 (SCRUM-87 검토 지적 2)

/**
 * 사용자가 입력을 바꿨는가. 탈퇴한 언급이 있어 서버가 변경으로 보는 경우(isEditUnchanged)와 달리,
 * 사용자 눈에 보이는 것(본문, 언급 선택)만 본다 — 아무것도 안 건드렸는데 "버릴까요?"를 묻지 않기 위해서다.
 */
export function isEditDirty(draft) {
  if (!draft) return false
  if (normalizeNewlines(draft.content) !== draft.original.content) return true
  const before = draft.original.selectedIds
  return draft.selected.length !== before.length || draft.selected.some((m, i) => m.memberId !== before[i])
}

/**
 * 목록을 바꾸는 동작(페이지 이동·새 댓글 등록)을 지금 해도 되는가.
 * - block: 저장 요청 중. 결과가 와야 하므로 아무것도 하지 않는다(버튼도 꺼 둔다)
 * - confirm: 수정 중이고 입력이 바뀌었다 → 화면 안 확인을 받은 뒤에만
 * - allow: 수정 중이 아니거나 바뀐 것이 없다(열린 수정 칸은 닫고 진행)
 * @returns {'allow' | 'confirm' | 'block'}
 */
export function guardLeave(draft, saving) {
  if (saving) return 'block'
  return isEditDirty(draft) ? 'confirm' : 'allow'
}

/**
 * 수정 결과가 화면에 일으킬 일. 화면(PostComments.vue)은 이 값대로만 한다.
 * - focus: 'edit-button'(그 댓글의 수정하기) | 'heading'(댓글 영역 제목: 폼이 사라져 갈 곳이 없을 때) | 'field'(입력 칸)
 * @param {{ status: string, comment?: object, message?: string, error?: unknown }} outcome submitCommentEdit 결과
 */
export function editOutcomeEffects(outcome) {
  switch (outcome.status) {
    case 'saved':
      return { close: true, comment: outcome.comment, announce: '댓글을 수정했습니다.', notice: '', focus: 'edit-button', reload: false }
    case 'unchanged':
      return { close: true, announce: '변경한 내용이 없어 수정을 닫았습니다.', notice: '', focus: 'edit-button', reload: false }
    case 'gone':
      // 그 사이 삭제됨: 폼이 사라지므로 초점은 제목으로, 안내는 보이는 notice로, 목록과 제목 수를 다시 맞춘다
      return { close: true, announce: '', notice: outcome.message, focus: 'heading', reload: true }
    case 'error':
      return { close: false, failure: outcome.error, focus: 'field', reload: false }
    default: // invalid · rejected
      return { close: false, fieldError: outcome.message, focus: 'field', reload: false }
  }
}

/**
 * 언급을 ×로 뺐을 때. 고정(pinned)된 언급이면 고정도 푼다 — 다시 골라도 본문에 토큰이 있어야만 보낸다(R-2와 같은 규칙).
 */
export function removeMentionFrom({ selected, pinned }, memberId) {
  return { selected: selected.filter((m) => m.memberId !== memberId), pinned: pinned.filter((id) => id !== memberId) }
}

/** Esc 처리: 한글 조합 중이면 무시, 후보가 실제로 보이면 후보만 닫고, 아니면 수정 취소로 넘긴다 */
export function escapeAction({ composing, candidatesVisible }) {
  if (composing) return 'ignore'
  return candidatesVisible ? 'close-candidates' : 'cancel'
}

/** 삭제 요청이 끝났을 때 삭제 확인 상태. 그 사이 사용자가 다른 댓글의 확인을 열었다면 그것은 닫지 않는다 */
export function settleDeleteConfirm(confirmingId, finishedId) {
  return confirmingId === finishedId ? null : confirmingId
}

// ---------------------------------------------------------------- 목록 재조회와 저장 결과의 순서 (지적 3)

/**
 * 저장 응답과 목록 재조회 응답이 어느 순서로 와도 저장 결과가 옛 값으로 덮이지 않게 한다.
 * 재조회를 시작할 때 begin()으로 번호를 받고, 응답을 반영할 때 apply(page, 번호)를 거친다.
 * 번호가 저장 완료보다 앞서 시작된 재조회(응답이 PATCH 반영 전에 만들어졌을 수 있음)에는 저장된 댓글을 다시 얹는다.
 * 사용자 기준 필드(isMine·canEdit·canDelete)는 목록에 이미 있는 값을 유지한다(그 사이 로그인 상태가 바뀌었을 수 있다).
 */
export function createListSync() {
  let seq = 0
  const saved = new Map() // commentId → { seq, comment }
  return {
    begin: () => ++seq,
    recordSaved(comment) {
      saved.set(comment.commentId, { seq: ++seq, comment })
    },
    apply(page, token = 0) {
      let next = page
      for (const [id, entry] of saved) {
        if (entry.seq <= token) {
          saved.delete(id) // 저장 뒤에 시작한 재조회는 서버의 현재 값이므로 더는 덮을 필요 없다
          continue
        }
        const current = next?.content.find((c) => c.commentId === id)
        if (!current) continue
        const { isMine, canEdit, canDelete } = current
        next = replaceComment(next, { ...entry.comment, isMine, canEdit, canDelete })
      }
      return next
    },
  }
}

// ---------------------------------------------------------------- 제목의 댓글 수와 서버 값 맞추기 (지적 1)

/** 글을 다시 읽은 값(fresh)으로 댓글 수만 맞춘다. 다른 글이면 그대로, 같은 값이면 같은 객체를 돌려준다 */
export function mergeCommentCount(post, fresh) {
  if (!post || !fresh || post.postId !== fresh.postId || post.commentCount === fresh.commentCount) return post
  return { ...post, commentCount: fresh.commentCount }
}

/**
 * 글 재조회(서버 값)와 화면의 +1·-1 반영이 엇갈리지 않게 한다.
 * begin() 뒤에 bump()가 불렸다면(재조회가 나가 있는 동안 작성·삭제가 반영됨) 그 응답은 낡았으니 버린다.
 */
export function createCountSync() {
  let epoch = 0
  return {
    bump: () => void (epoch += 1),
    begin() {
      const at = epoch
      return { isStale: () => at !== epoch }
    },
  }
}
