/**
 * 검색 화면의 주소 약속 (SCRUM-132). 검색어는 `/search?keyword=`에 둔다.
 * 게시판 안의 검색 입력이 없어졌으므로 예전 주소(`/board?keyword=`, 옛 "글 검색" 링크 `/board#search`)는 검색 화면으로 넘긴다.
 * 말머리·품목 필터는 검색 화면에 없어 버리고, 정렬·쪽은 유지한다.
 */
import { BOARD_SEARCH_HASH } from '../posts/boardSearch.js'
import { parseListQuery, toListQuery } from '../posts/postContract.js'

export const SEARCH_PATH = '/search'

/** 검색 화면이 쓰는 값만 남긴 목록 필터 */
export function parseSearchQuery(query) {
  return { ...parseListQuery(query), category: null, itemId: null }
}
export const toSearchQuery = (filters) => toListQuery({ ...filters, category: null, itemId: null })

/** router.beforeEach: 게시판 주소의 검색을 검색 화면으로 넘긴다. 그 밖의 이동은 그대로 둔다. */
export function redirectBoardSearch(to) {
  if (to.name !== 'board') return true
  const filters = parseSearchQuery(to.query)
  if (!filters.keyword && to.hash !== BOARD_SEARCH_HASH) return true
  return { name: 'search', query: filters.keyword ? toSearchQuery(filters) : {}, replace: true }
}
