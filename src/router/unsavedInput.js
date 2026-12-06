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

/**
 * 자기 요청의 결과를 화면이 직접 처리하는 화면(비밀번호 변경·탈퇴)이 등록하는 확인 함수 모음 (SCRUM-90).
 * 요청이 진행 중인 동안 세션이 끝나도(결과가 곧 세션 종료일 수 있다) 가드가 먼저 로그인 화면으로 옮기지 않는다.
 * 화면이 결과를 처리한 뒤 직접 옮긴다(leaveForLogin 또는 결과별 이동).
 */
const pendingChecks = new Set()

/** @param {() => boolean} check 지금 이 화면의 요청이 진행 중(결과 처리 전)인지. @returns {() => void} 등록 해제 */
export function registerPendingResult(check) {
  pendingChecks.add(check)
  return () => pendingChecks.delete(check)
}

export function hasPendingResult() {
  for (const check of pendingChecks) {
    try {
      if (check()) return true
    } catch {
      return true
    }
  }
  return false
}
