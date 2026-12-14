/**
 * 게시글 상세 위 줄 "뒤로"가 이력으로 돌아가는 경우 (SCRUM-105, SCRUM-132).
 * 알림 목록·게시판·검색 결과에서 온 상세는 바로 그 화면(보던 자리)으로 돌아간다. 그 밖의 진입은 링크대로 게시판 목록이다.
 * 직전 화면은 authBack.js·profileBack.js와 같이 라우터 이력의 state.back(이 앱 안에서 바로 앞에 있던 주소)만 본다.
 * 주소 query(redirect 등)와 외부 주소는 목적지로 쓰지 않는다. 이전/다음 글로 옮기면 직전 화면이 글이므로 해당하지 않는다.
 */
const RETURNABLE = new Set(['notifications', 'board', 'search'])

export function cameFromList(router) {
  const back = router.options.history.state?.back
  return typeof back === 'string' && back.startsWith('/') && RETURNABLE.has(router.resolve(back).name)
}
