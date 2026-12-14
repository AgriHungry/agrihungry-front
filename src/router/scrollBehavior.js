/** 뒤로·앞으로 가기에서 보던 자리를 되돌리는 화면 (SCRUM-132). 이 화면들은 보관한 목록을 바로 그려 높이가 있다. */
const RESTORED = new Set(['board', 'search'])

/**
 * 화면 이동 때의 스크롤 위치. 기본은 맨 위다.
 * 게시판·검색 목록으로 뒤로·앞으로 돌아오면 떠날 때의 자리로 간다(saved는 그 이동에서만 온다).
 * 홈·가격 화면이 선택(지역·품목·기간)을 주소에 맞추려고 스스로 바꾼 주소(state.keepScroll)에서는 그대로 둔다 (SCRUM-128):
 * 맨 위로 올리면 지역을 바꿀 때마다 화면이 튄다.
 */
export function scrollPosition(to, from, state, saved = null) {
  if (saved && RESTORED.has(to.name)) return saved
  if (to.path === from.path && state?.keepScroll === true) return false
  return { top: 0 }
}
