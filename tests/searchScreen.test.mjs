import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import { formatListDate } from '../src/features/posts/listDate.js'
import { RECENT_SEARCH_KEY, createRecentSearches, normalizeRecent } from '../src/features/search/recentSearches.js'
import { parseSearchQuery, redirectBoardSearch, toSearchQuery } from '../src/features/search/searchRoutes.js'
import { LIST_CACHE_MAX, clearLists, readList, writeList } from '../src/features/ui/listCache.js'
import { scrollPosition } from '../src/router/scrollBehavior.js'

/** SCRUM-132: 검색 화면의 주소·옛 주소 넘김·최근 검색어·뒤로 가기 자리. 화면 동작은 boardMobile.test.mjs가 실제 SFC로 확인한다. */
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const board = (query = {}, hash = '') => ({ name: 'board', path: '/board', query, hash })

describe('게시판 주소의 검색은 검색 화면으로 넘긴다', () => {
  it('keyword가 있으면 /search?keyword=로 바꾸고(이력에 남기지 않음), 말머리·품목은 버리고 정렬·쪽은 둔다', () => {
    assert.deepEqual(redirectBoardSearch(board({ keyword: ' 양파 ' })), { name: 'search', query: { keyword: '양파' }, replace: true })
    assert.deepEqual(redirectBoardSearch(board({ keyword: 'x', category: 'PEST', itemId: '3', sort: 'viewCount,desc', page: '2' })), {
      name: 'search',
      query: { keyword: 'x', sort: 'viewCount,desc', page: '2' },
      replace: true,
    })
  })

  it('옛 "글 검색" 링크(/board#search)는 검색어 없는 검색 화면이다', () => {
    assert.deepEqual(redirectBoardSearch(board({ category: 'PEST' }, '#search')), { name: 'search', query: {}, replace: true })
  })

  it('검색어 없는 게시판 주소와 다른 화면은 그대로 둔다', () => {
    for (const to of [board(), board({ category: 'PEST', itemId: '1' }), board({ keyword: '   ' }), { name: 'post-detail', query: { keyword: 'x' }, hash: '' }]) {
      assert.equal(redirectBoardSearch(to), true, JSON.stringify(to))
    }
  })

  it('검색 화면의 query에는 검색어·정렬·쪽만 있다', () => {
    const filters = parseSearchQuery({ keyword: '마늘', category: 'CROP', itemId: '2', sort: 'likeCount,desc' })
    assert.equal(filters.category, null)
    assert.equal(filters.itemId, null)
    assert.deepEqual(toSearchQuery(filters), { keyword: '마늘', sort: 'likeCount,desc' })
  })

  it('라우터에 /search(로그인 불필요)와 넘김 가드가 있다', () => {
    const router = read('src/router/index.js')
    assert.match(router, /path: '\/search',\s*name: 'search',[\s\S]{0,120}meta: \{ title: '검색', group: 'C' \}/)
    assert.match(router, /router\.beforeEach\(redirectBoardSearch\)/)
  })
})

describe('최근 검색어 (이 기기에만 저장)', () => {
  const fake = (initial) => {
    const data = new Map(initial === undefined ? [] : [[RECENT_SEARCH_KEY, initial]])
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) }
  }

  it('최신순으로 10개까지 두고, 같은 말은 앞으로 옮긴다', () => {
    const storage = fake()
    const recent = createRecentSearches(() => storage)
    for (let i = 1; i <= 12; i += 1) recent.add(`말${i}`)
    assert.deepEqual(recent.list().slice(0, 3), ['말12', '말11', '말10'])
    assert.equal(recent.list().length, 10)
    assert.deepEqual(recent.add('  말5 ').slice(0, 2), ['말5', '말12'])
    assert.equal(recent.list().length, 10)
  })

  it('공백만 있는 말과 100자를 넘는 말은 저장하지 않는다(코드포인트 기준)', () => {
    const storage = fake()
    const recent = createRecentSearches(() => storage)
    for (const word of ['', '   ', '가'.repeat(101)]) assert.deepEqual(recent.add(word), [])
    assert.equal(storage.data.size, 0)
    assert.equal(normalizeRecent('🌱'.repeat(100)), '🌱'.repeat(100))
  })

  it('하나씩 지우고 전체를 지운다', () => {
    const storage = fake(JSON.stringify(['가', '나', '다']))
    const recent = createRecentSearches(() => storage)
    assert.deepEqual(recent.remove('나'), ['가', '다'])
    assert.deepEqual(recent.clear(), [])
    assert.equal(storage.data.has(RECENT_SEARCH_KEY), false)
  })

  it('저장소를 못 쓰면 조용히 저장 없이 동작한다', () => {
    const throwing = () => {
      throw new Error('SecurityError')
    }
    for (const storage of [throwing, () => undefined, () => ({ getItem: throwing, setItem: throwing, removeItem: throwing })]) {
      const recent = createRecentSearches(storage)
      assert.deepEqual(recent.list(), [])
      assert.deepEqual(recent.add('양파'), [])
      assert.deepEqual(recent.remove('양파'), [])
      assert.deepEqual(recent.clear(), [])
    }
  })

  it('용량 초과로 쓰기만 실패하면 저장돼 있던 값을 그대로 보인다', () => {
    const storage = fake(JSON.stringify(['가']))
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    assert.deepEqual(createRecentSearches(() => storage).add('나'), ['가'])
  })

  it('깨진 저장 값은 버린다', () => {
    assert.deepEqual(createRecentSearches(() => fake('{')).list(), [])
    assert.deepEqual(createRecentSearches(() => fake('{"a":1}')).list(), [])
    assert.deepEqual(createRecentSearches(() => fake(JSON.stringify([1, null, ' 가 ', '가']))).list(), ['가'])
  })

  it('로그아웃 때 지우는 코드가 없다(기기 단위)', () => {
    assert.doesNotMatch(read('src/stores/auth.js'), /recentSearch/i)
  })
})

describe('뒤로 가기로 돌아온 목록', () => {
  const saved = { left: 0, top: 640 }

  it('게시판·검색은 보던 자리로, 그 밖의 화면은 맨 위로 간다', () => {
    for (const name of ['board', 'search']) {
      assert.deepEqual(scrollPosition({ name, path: `/${name}` }, { path: '/board/posts/1' }, {}, saved), saved)
      assert.deepEqual(scrollPosition({ name, path: `/${name}` }, { path: '/board/posts/1' }, {}, null), { top: 0 })
    }
    assert.deepEqual(scrollPosition({ name: 'post-detail', path: '/board/posts/1' }, { path: '/board' }, {}, saved), { top: 0 })
  })

  it('보관한 목록은 가장 오래된 것부터 버린다', () => {
    clearLists()
    for (let i = 0; i <= LIST_CACHE_MAX; i += 1) writeList(`k${i}`, i)
    assert.equal(readList('k0'), null)
    assert.equal(readList(`k${LIST_CACHE_MAX}`), LIST_CACHE_MAX)
    clearLists()
  })
})

describe('목록의 짧은 시각 (한국 시간)', () => {
  const now = Date.parse('2026-12-14T12:00:00+09:00')
  it('방금·분·시간·어제·월.일·연.월.일', () => {
    const cases = [
      ['2026-12-14T11:59:40+09:00', '방금'],
      ['2026-12-14T11:48:00+09:00', '12분 전'],
      ['2026-12-14T09:00:00+09:00', '3시간 전'],
      ['2026-12-13T23:00:00+09:00', '어제'],
      ['2026-12-12T23:00:00+09:00', '12.12'],
      ['2025-03-02T10:00:00+09:00', '2025.03.02'],
      ['잘못된 값', ''],
    ]
    for (const [value, expected] of cases) assert.equal(formatListDate(value, now), expected, value)
  })
})
