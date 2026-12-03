/**
 * 게시글 상세의 좋아요·기기 공유 동작 (SCRUM-35). 화면은 결과를 받아 표시만 한다.
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */

/**
 * P-7·P-8 토글. 던지지 않고 결과를 돌려준다. 결과는 요청한 글(postId)에만 applyLikeOutcome으로 반영한다.
 * - P-8은 204라 개수는 요청 시점 값에서 1 줄인다.
 * - 409 ALREADY_LIKED·404 LIKE_NOT_FOUND는 서버 상태에 맞춘다(개수는 다음 조회 때 맞춰짐).
 * @param {{ like: Function, unlike: Function }} api
 * @param {{ postId: number, isLiked: boolean, likeCount: number }} post 요청 시점의 글
 * @returns {Promise<{ postId: number, patch: object | null, message: string, error: unknown }>}
 */
export async function requestLikeToggle(api, post) {
  const { postId, isLiked, likeCount } = post
  const outcome = (patch, message = '', error = null) => ({ postId, patch, message, error })
  try {
    if (isLiked) {
      await api.unlike(postId)
      return outcome({ isLiked: false, likeCount: Math.max(0, likeCount - 1) }, '좋아요를 취소했습니다.')
    }
    const result = await api.like(postId)
    return outcome({ isLiked: true, likeCount: result.likeCount }, '좋아요를 눌렀습니다.')
  } catch (error) {
    if (error?.code === 'ALREADY_LIKED') return outcome({ isLiked: true })
    if (error?.code === 'LIKE_NOT_FOUND') return outcome({ isLiked: false })
    return outcome(null, '', error)
  }
}

/**
 * 지금 보이는 글에 좋아요 결과를 반영한다. 응답 전에 다른 글로 이동했으면 그대로 두고,
 * 같은 글이면 그 사이 바뀐 다른 값(댓글 수 등)은 유지한다.
 */
export function applyLikeOutcome(current, outcome) {
  if (!current || !outcome.patch || current.postId !== outcome.postId) return current
  return { ...current, ...outcome.patch }
}

/**
 * 상세 화면의 좋아요 상태. 요청 세대를 두어, reset()(다른 글로 이동·다시 조회) 전에 보낸 요청의 늦은 응답은
 * 글·진행 상태·문구·오류 어디에도 반영하지 않는다. 새 화면의 좋아요는 이전 요청과 무관하게 누를 수 있다.
 * @param {{
 *   state: { pending: boolean, message: string, error: unknown },
 *   getPost: () => any,
 *   setPost: (post: any) => void,
 * }} options state는 Vue reactive 객체 또는 일반 객체
 */
export function createLikeController({ state, getPost, setPost }) {
  let generation = 0

  function reset() {
    generation += 1
    Object.assign(state, { pending: false, message: '', error: null })
  }

  async function toggle(api) {
    const post = getPost()
    if (!post || state.pending) return
    const mine = generation
    Object.assign(state, { pending: true, message: '', error: null })
    const outcome = await requestLikeToggle(api, post)
    if (mine !== generation) return
    setPost(applyLikeOutcome(getPost(), outcome))
    Object.assign(state, { pending: false, message: outcome.message, error: outcome.error })
  }

  return { state, toggle, reset }
}

/**
 * 기기 공유(Web Share API). API 명세 v2 §3: 공유는 FE에서 게시글 URL 복사와 기기 공유로 처리한다.
 * @param {(data: { title: string, url: string }) => Promise<void>} share navigator.share (this 바인딩된 것)
 * @returns {Promise<'shared' | 'cancelled' | 'failed'>} 사용자가 공유 창을 닫으면 'cancelled'
 */
export async function shareToDevice(share, data) {
  try {
    await share(data)
    return 'shared'
  } catch (error) {
    return error?.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
