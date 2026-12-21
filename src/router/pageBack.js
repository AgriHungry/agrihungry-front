/**
 * 하위 화면 위 줄의 뒤로 링크(PageBar)가 이전 화면(브라우저 기록)으로 돌아갈지 정한다 (SCRUM-166).
 * - history가 아니면 늘 링크 주소(to)로 간다.
 * - listOnWide: 글자가 보이는 768px 이상에서는 "챌린지 목록" 같은 이름이 붙은 링크이므로 기록과 무관하게 늘 to로 간다.
 *   767px 이하의 화살표만 직전 화면으로 돌아간다(기록이 없으면 to).
 * - 수정키·가운데 단추 누름, 앱 안에서 온 기록(history.state.back)이 없을 때는 브라우저 기본 이동(to)이다.
 * @param {{ history: boolean, listOnWide: boolean, wide: boolean, plain: boolean, hasBack: boolean }} input
 */
export function goesBack({ history, listOnWide, wide, plain, hasBack }) {
  if (!history || !plain || !hasBack) return false
  return !(listOnWide && wide)
}
