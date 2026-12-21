import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { goesBack } from '../src/router/pageBack.js'
import { parseListQuery, toListQuery } from '../src/features/challenges/challengeContract.js'

/** SCRUM-166 J: 챌린지 상세·등록의 "챌린지 목록" 링크. 768px 이상은 늘 목록, 767px 이하 화살표는 직전 화면(없으면 목록). */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const base = { history: true, listOnWide: true, plain: true, hasBack: true }

describe('goesBack (PageBar 뒤로)', () => {
  it('넓은 폭(768px 이상)에서는 기록이 있어도 목록 링크로 간다(기록으로 돌아가지 않는다)', () => {
    assert.equal(goesBack({ ...base, wide: true }), false)
    assert.equal(goesBack({ ...base, wide: true, hasBack: false }), false)
  })
  it('좁은 폭(767px 이하)에서는 앱 안의 기록이 있을 때만 직전 화면으로 돌아가고, 없으면 목록이다', () => {
    assert.equal(goesBack({ ...base, wide: false }), true)
    assert.equal(goesBack({ ...base, wide: false, hasBack: false }), false)
  })
  it('수정키·가운데 단추 누름은 기본 이동(링크 주소)이다', () => {
    assert.equal(goesBack({ ...base, wide: false, plain: false }), false)
  })
  it('listOnWide가 없는 다른 화면(알림·출하 지켜보기·약관)은 폭과 상관없이 기존대로 기록을 따른다', () => {
    const other = { history: true, listOnWide: false, plain: true, hasBack: true }
    assert.equal(goesBack({ ...other, wide: true }), true)
    assert.equal(goesBack({ ...other, wide: false }), true)
    assert.equal(goesBack({ ...other, wide: true, hasBack: false }), false)
  })
  it('history가 아닌 링크는 늘 링크 주소다', () => {
    assert.equal(goesBack({ ...base, history: false, wide: false }), false)
  })
})

describe('연결', () => {
  it('PageBar는 클릭 시점의 폭(768px 이상 질의)으로 goesBack을 부른다', () => {
    const bar = read('src/components/common/PageBar.vue')
    assert.match(bar, /listOnWide: \{ type: Boolean, default: false \}/)
    assert.match(bar, /window\.matchMedia\?\.\(WIDE_QUERY\)\.matches === true/)
    assert.match(bar, /goesBack\(\{ history: props\.history, listOnWide: props\.listOnWide, wide, plain, hasBack: Boolean\(window\.history\.state\?\.back\) \}\)/)
  })
  it('챌린지 상세·등록만 list-on-wide를 켠다(상세는 보던 목록 query를 되돌려 주고, 등록은 목록 기본 주소)', () => {
    assert.match(read('src/views/challenges/ChallengeDetailView.vue'), /<PageBar :to="\{ name: 'challenges', query: listQuery \}" label="챌린지 목록" history list-on-wide>/)
    assert.match(read('src/views/challenges/ChallengeFormView.vue'), /<PageBar :to="\{ name: 'challenges' \}" label="챌린지 목록" history list-on-wide>/)
    for (const file of ['src/views/notifications/NotificationsView.vue', 'src/views/watch/WatchGroupsView.vue', 'src/views/watch/WatchGroupDetailView.vue', 'src/views/legal/LegalDocumentView.vue']) {
      assert.ok(!read(file).includes('list-on-wide'), file)
    }
  })
  it('목록은 보던 탭·상태·페이지를 상세 주소 query로 넘기고, 되돌아올 때 그대로 쓴다', () => {
    assert.match(read('src/components/challenges/ChallengeCard.vue'), /name: 'challenge-detail', params: \{ challengeId: c\.challengeId \}, query \}/)
    const list = read('src/views/challenges/ChallengesView.vue')
    assert.match(list, /<ChallengeCard [^>]*:query="toListQuery\(view\)"/)
    // 목록 query 왕복: 탭·상태·페이지는 유지되고 계약 밖 값은 버려진다
    for (const q of [{ tab: 'mine', page: '3' }, { status: 'ONGOING', page: '2' }, {}]) assert.deepEqual(toListQuery(parseListQuery(q)), q)
    assert.deepEqual(toListQuery(parseListQuery({ tab: 'x', page: '0', junk: '1' })), {})
  })
})
