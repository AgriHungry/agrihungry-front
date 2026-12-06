/**
 * 작성 중인 입력이 있는 화면(글쓰기·글 수정)이 등록하는 확인 함수 모음 (SCRUM-90).
 * 보호된 화면에서 세션이 끝나도 입력이 있으면 로그인 화면으로 이동하지 않는다(입력을 말없이 버리지 않기 위해).
 */
const checks = new Set()

/** @param {() => boolean} check 지금 버려지면 안 되는 입력이 있는지. @returns {() => void} 등록 해제 */
export function registerUnsavedInput(check) {
  checks.add(check)
  return () => checks.delete(check)
}

export function hasUnsavedInput() {
  for (const check of checks) {
    try {
      if (check()) return true
    } catch {
      return true // 확인하지 못하면 입력이 있는 것으로 본다
    }
  }
  return false
}
