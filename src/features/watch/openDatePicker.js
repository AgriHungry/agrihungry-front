/**
 * 날짜 입력 칸을 눌렀을 때 달력을 연다 (SCRUM-167). showPicker가 있는 브라우저에서만 부르고, 막히거나 이미 열려 있어 예외가 나면 삼킨다.
 * disabled일 때는 열지 않는다. 직접 입력은 이 함수와 상관없이 그대로 쓸 수 있다.
 * @returns {boolean} 달력을 열었으면 true
 */
export function openDatePicker(input, disabled = false) {
  if (disabled || !input || typeof input.showPicker !== 'function') return false
  try {
    input.showPicker()
    return true
  } catch {
    return false
  }
}
