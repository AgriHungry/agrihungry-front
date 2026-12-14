/** 스켈레톤을 그리기 전에 기다리는 시간(ms). 이 안에 응답이 오면 스켈레톤은 한 번도 보이지 않는다 (SCRUM-128). */
export const SKELETON_DELAY_MS = 150

/**
 * delay 뒤에 한 번 onElapsed를 부른다.
 * @returns {() => void} 취소
 */
export function startSkeletonDelay(onElapsed, delay = SKELETON_DELAY_MS) {
  const timer = setTimeout(onElapsed, delay)
  return () => clearTimeout(timer)
}
