/**
 * 화면 이동 때의 스크롤 위치. 기본은 맨 위다.
 * 홈·가격 화면이 선택(지역·품목·기간)을 주소에 맞추려고 스스로 바꾼 주소(state.keepScroll)에서는 그대로 둔다 (SCRUM-128):
 * 맨 위로 올리면 지역을 바꿀 때마다 화면이 튄다.
 */
export function scrollPosition(to, from, state) {
  if (to.path === from.path && state?.keepScroll === true) return false
  return { top: 0 }
}
