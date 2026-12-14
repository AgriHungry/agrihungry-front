/**
 * 뒤로 가기로 돌아온 목록을 바로 그리기 위한 메모리 보관 (SCRUM-132).
 * 상세에서 돌아올 때 목록이 비어 있으면 스크롤 위치를 되돌릴 수 없고 화면이 깜빡인다.
 * 보관한 값은 먼저 그리기만 하고 곧바로 다시 요청해 바꾼다. 탭 메모리에만 두고 가장 오래된 것부터 버린다.
 */
export const LIST_CACHE_MAX = 10
const entries = new Map()

export function readList(key) {
  return entries.get(key) ?? null
}
export function writeList(key, value) {
  entries.delete(key)
  entries.set(key, value)
  if (entries.size > LIST_CACHE_MAX) entries.delete(entries.keys().next().value)
}
export function clearLists() {
  entries.clear()
}
