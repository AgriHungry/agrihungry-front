/**
 * 최근 검색어 (SCRUM-132). 이 기기의 localStorage에만 둔다: 최신순 10개, 같은 말은 맨 앞으로 옮긴다.
 * 공백만 있는 말과 100자를 넘는 말은 저장하지 않는다. 로그아웃해도 지우지 않는다(계정이 아니라 기기 단위).
 * 저장소를 못 쓰는 환경(접근 거부·용량 초과·깨진 값)에서는 조용히 저장 없이 동작한다.
 *
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 쓴다.
 */
export const RECENT_SEARCH_KEY = 'agrimate.recentSearches'
export const RECENT_SEARCH_MAX = 10
export const RECENT_SEARCH_LENGTH_MAX = 100

/** 저장할 수 있는 모양(앞뒤 공백 제거). 저장하지 않는 말이면 null. 길이는 코드포인트 기준이다. */
export function normalizeRecent(word) {
  const value = String(word ?? '').trim()
  if (!value || [...value].length > RECENT_SEARCH_LENGTH_MAX) return null
  return value
}

/** @param {() => Storage | null | undefined} [storage] 접근 자체가 던질 수 있어 함수로 받는다 */
export function createRecentSearches(storage = () => globalThis.localStorage) {
  function read() {
    try {
      const stored = JSON.parse(storage()?.getItem(RECENT_SEARCH_KEY) ?? '[]')
      if (!Array.isArray(stored)) return []
      const words = stored.map((w) => (typeof w === 'string' ? normalizeRecent(w) : null)).filter(Boolean)
      return [...new Set(words)].slice(0, RECENT_SEARCH_MAX)
    } catch {
      return []
    }
  }
  /** 저장에 실패하면 지금 저장돼 있는 값을 돌려준다(화면이 저장된 것처럼 보이지 않는다). */
  function write(words) {
    try {
      const target = storage()
      if (!target) return []
      if (words.length) target.setItem(RECENT_SEARCH_KEY, JSON.stringify(words))
      else target.removeItem(RECENT_SEARCH_KEY)
      return words
    } catch {
      return read()
    }
  }
  return {
    list: read,
    add(word) {
      const value = normalizeRecent(word)
      if (!value) return read()
      return write([value, ...read().filter((w) => w !== value)].slice(0, RECENT_SEARCH_MAX))
    },
    remove: (word) => write(read().filter((w) => w !== word)),
    clear: () => write([]),
  }
}
