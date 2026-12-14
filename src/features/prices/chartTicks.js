/** 12px 날짜 눈금 글자의 폭(px): 'MM.DD'와 '오늘' */
export const DATE_LABEL_W = 34
export const TODAY_LABEL_W = 22
/** 이웃 눈금 글자 사이의 최소 틈(px) */
const LABEL_GAP = 8

/** 글자가 차지하는 가로 구간. anchor는 SVG text-anchor */
function extent({ x, width, anchor }) {
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2
  return [left, left + width]
}

/**
 * 앞에 있는 후보부터 자리를 잡고, 이미 잡은 글자와 겹치는 후보는 뺀다.
 * @param {{ date: string, x: number, width: number, anchor: 'start'|'middle'|'end' }[]} candidates 중요한 것부터
 * @returns 남은 눈금을 날짜순으로
 */
export function pickDateTicks(candidates) {
  const picked = []
  for (const tick of candidates) {
    const [left, right] = extent(tick)
    const free = picked.every((other) => {
      const [otherLeft, otherRight] = extent(other)
      return other.date !== tick.date && (left >= otherRight + LABEL_GAP || right + LABEL_GAP <= otherLeft)
    })
    if (free) picked.push(tick)
  }
  return picked.sort((a, b) => (a.date < b.date ? -1 : 1))
}
