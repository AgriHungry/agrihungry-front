// SCRUM-31: 게시글 FE 계약 도우미(D09 텍스트 규칙, 목록 필터 query, 요청 본문, 응답 형식 검사).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  DEFAULT_POST_SORT,
  POST_CONTENT_MAX,
  POST_TITLE_MAX,
  assertPostDetail,
  buildCreateBody,
  buildPatchBody,
  codePointLength,
  isBlankText,
  normalizeNewlines,
  parseListQuery,
  pickListQuery,
  toApiQuery,
  toListQuery,
  validatePostForm,
  validatePostText,
} from '../src/features/posts/postContract.js'

/** 보이지 않는 문자를 소스에 문자 그대로 두지 않는다 (U+2028·U+2029는 JS 줄 종결자). */
const cp = (...codePoints) => String.fromCodePoint(...codePoints)

describe('D09 텍스트 규칙', () => {
  it('CRLF·CR을 LF로 바꾼다', () => {
    assert.equal(normalizeNewlines('a\r\nb\rc\nd'), 'a\nb\nc\nd')
  })

  it('유니코드 코드포인트로 센다 (이모지·한글·결합 없는 서로게이트 쌍 = 1자)', () => {
    assert.equal(codePointLength('가😀a'), 3)
    assert.equal('😀'.length, 2)
  })

  it(`제목은 1~${POST_TITLE_MAX}자: 이모지 100개 통과, 101개 거부`, () => {
    assert.equal(validatePostText('title', '😀'.repeat(100)), null)
    assert.match(validatePostText('title', '😀'.repeat(101)), /100자 이하/)
  })

  it(`본문은 줄바꿈 정규화 뒤 ${POST_CONTENT_MAX}자까지 (CRLF는 1자)`, () => {
    const crlf = 'a\r\n'.repeat(2500) // 정규화 전 7500 UTF-16, 정규화 후 5000 코드포인트
    assert.equal(validatePostText('content', crlf), null)
    assert.match(validatePostText('content', crlf + 'b'), /5000자 이하/)
  })

  it('공백만 있는 값(줄바꿈·전각 공백·NBSP 포함)과 빈 값은 거부한다', () => {
    for (const blank of ['', '   ', '\r\n\t', cp(0x3000), cp(0xa0, 0x20), cp(0x2028), cp(0x2029), cp(0x1c, 0x0b)]) {
      assert.ok(isBlankText(normalizeNewlines(blank)), JSON.stringify(blank))
      assert.match(validatePostText('title', blank), /입력해 주세요/)
    }
    // BE(Java isWhitespace·isSpaceChar)와 같게 BOM(U+FEFF)은 공백이 아니다
    assert.equal(isBlankText(cp(0xfeff)), false)
    // Java isWhitespace도 isSpaceChar도 아닌 NEL(U+0085)·ZWSP(U+200B)은 공백이 아니다
    assert.equal(isBlankText(cp(0x85)), false)
    assert.equal(isBlankText(cp(0x200b)), false)
  })

  it('검증 문구는 받침에 맞는 조사를 쓰고, 분류는 화면 이름으로 부른다 (SCRUM-174)', () => {
    assert.equal(validatePostText('title', ''), '제목을 입력해 주세요.')
    assert.equal(validatePostText('content', ''), '본문을 입력해 주세요.')
    assert.match(validatePostText('title', '가'.repeat(101)), /^제목은 100자 이하로/)
    assert.match(validatePostText('content', '가'.repeat(5001)), /^본문은 5000자 이하로/)
    assert.equal(validatePostForm({ category: null, itemId: null, title: '합성', content: '합성' }).category, '분류를 선택해 주세요.')
  })

  it('U+2028(줄 구분자)·U+2029(문단 구분자)만 있는 제목·본문은 거부하고, 글자와 섞이면 1자로 센다', () => {
    for (const sep of [cp(0x2028), cp(0x2029), cp(0x2028, 0x2029, 0x2028)]) {
      assert.equal(isBlankText(sep), true)
      assert.match(validatePostText('title', sep), /^제목을 입력해 주세요/)
      assert.match(validatePostText('content', sep), /^본문을 입력해 주세요/)
      assert.deepEqual(Object.keys(validatePostForm({ category: 'FREE', itemId: null, title: sep, content: sep })).sort(), [
        'content',
        'title',
      ])
    }
    const mixed = `a${cp(0x2028)}b`
    assert.equal(validatePostText('title', mixed), null)
    assert.equal(codePointLength(mixed), 3)
    // 줄바꿈 정규화 대상은 CR·CRLF뿐이다 (U+2028·U+2029는 그대로 보낸다)
    assert.equal(normalizeNewlines(mixed), mixed)
    assert.equal(buildCreateBody({ category: 'FREE', itemId: null, title: mixed, content: mixed }).content, mixed)
  })

  it('NUL과 짝 없는 서로게이트는 거부한다', () => {
    assert.match(validatePostText('content', 'a\u0000b'), /사용할 수 없는 문자/)
    assert.match(validatePostText('content', 'a\ud800b'), /사용할 수 없는 문자/)
    assert.match(validatePostText('content', 'a\udc00'), /사용할 수 없는 문자/)
  })

  it('폼 검사: 카테고리 필수, 품목은 선택(양의 정수)', () => {
    assert.deepEqual(validatePostForm({ category: 'FREE', itemId: null, title: 't', content: 'c' }), {})
    const errors = validatePostForm({ category: '', itemId: 0, title: ' ', content: '' })
    assert.deepEqual(Object.keys(errors).sort(), ['category', 'content', 'itemId', 'title'])
  })
})

describe('요청 본문', () => {
  it('P-4: 줄바꿈 정규화, 앞뒤 공백 유지, 품목 없으면 itemId 생략, 이미지 없음', () => {
    const body = buildCreateBody({ category: 'PEST', itemId: null, title: '  제목 ', content: 'a\r\nb' })
    assert.deepEqual(body, { category: 'PEST', title: '  제목 ', content: 'a\nb' })
    assert.equal(buildCreateBody({ category: 'CROP', itemId: 3, title: 't', content: 'c' }).itemId, 3)
  })

  it('P-5: 바뀐 필드만 보내고, 품목 해제는 itemId:null, 그대로인 품목은 생략', () => {
    const original = { category: 'FREE', item: { itemId: 1, name: '배추' }, title: '제목', content: '본문\n둘째 줄' }
    assert.deepEqual(
      buildPatchBody(original, { category: 'FREE', itemId: 1, title: '제목', content: '본문\r\n둘째 줄' }),
      {},
    )
    assert.deepEqual(buildPatchBody(original, { category: 'PEST', itemId: null, title: '새 제목', content: original.content }), {
      category: 'PEST',
      itemId: null,
      title: '새 제목',
    })
    assert.deepEqual(buildPatchBody({ ...original, item: null }, { ...original, itemId: 2 }), { itemId: 2 })
  })
})

describe('목록 필터 query', () => {
  it('계약 값만 받고 나머지는 버린다 (서버로 잘못된 값을 보내지 않음)', () => {
    assert.deepEqual(parseListQuery({}), { category: null, itemId: null, keyword: null, sort: DEFAULT_POST_SORT, page: 1 })
    assert.deepEqual(
      parseListQuery({ category: 'pest', itemId: '0', keyword: '  ', sort: 'title,asc', page: '2abc' }),
      { category: null, itemId: null, keyword: null, sort: DEFAULT_POST_SORT, page: 1 },
    )
    assert.deepEqual(
      parseListQuery({ category: 'PEST', itemId: '3', keyword: ' 진딧물\r\n', sort: 'likeCount,desc', page: '4' }),
      { category: 'PEST', itemId: 3, keyword: '진딧물', sort: 'likeCount,desc', page: 4 },
    )
  })

  it('주소 query는 기본값을 생략하고, 다시 읽으면 같은 필터가 된다', () => {
    const filters = { category: 'CROP', itemId: 2, keyword: '양파', sort: 'viewCount,desc', page: 3 }
    const query = toListQuery(filters)
    assert.deepEqual(query, { category: 'CROP', itemId: '2', keyword: '양파', sort: 'viewCount,desc', page: '3' })
    assert.deepEqual(parseListQuery(query), filters)
    assert.deepEqual(toListQuery(parseListQuery({})), {})
  })

  it('상세 주소에서 목록 필터만 골라낸다', () => {
    assert.deepEqual(pickListQuery({ category: 'FREE', page: '2', other: 'x' }), { category: 'FREE', page: '2' })
  })

  it('P-1 query: page 1부터, 기본 정렬은 생략, 없는 필터는 null(전송 생략)', () => {
    assert.deepEqual(toApiQuery(parseListQuery({}), 20), {
      page: 1,
      size: 20,
      category: null,
      itemId: null,
      keyword: null,
      sort: null,
    })
    assert.equal(toApiQuery(parseListQuery({})).size, 10, '글 목록 한 쪽 10개(SCRUM-170, 게시판·검색 공통)')
    assert.equal(toApiQuery(parseListQuery({ sort: 'likeCount,desc' })).sort, 'likeCount,desc')
  })
})

describe('응답 형식 검사', () => {
  // BE PostResponses.PostDetail 레코드와 같은 필드
  const detail = {
    postId: 1,
    category: 'FREE',
    item: null,
    title: 't',
    content: 'c',
    images: [],
    author: { memberId: 1, nickname: 'n', profileImageUrl: null, withdrawn: false, isFollowing: false },
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
    isLiked: false,
    isMine: false,
    canDelete: false,
    edited: false,
    createdAt: '2026-12-01T10:00:00+09:00',
    updatedAt: '2026-12-01T10:00:00+09:00',
    prevPost: null,
    nextPost: { postId: 2, title: 'n' },
  }
  const parseError = (e) => e.kind === 'parse'

  it('prevPost·nextPost는 null 또는 { postId, title }', () => {
    assert.equal(assertPostDetail(detail), detail)
    const { prevPost, ...missing } = detail
    assert.throws(() => assertPostDetail(missing), parseError)
    assert.throws(() => assertPostDetail({ ...detail, nextPost: { postId: '2' } }), parseError)
  })

  it('BE 레코드와 다른 형태(소문자 category, 누락된 플래그, 음수 카운트, 잘못된 item·이미지)는 parse 오류', () => {
    for (const drift of [
      { category: 'free' },
      { isLiked: undefined },
      { author: { ...detail.author, isFollowing: undefined } },
      { likeCount: -1 },
      { item: { itemId: 1 } },
      { images: [{ imageId: 1 }] },
      { createdAt: 'not-a-date' },
    ]) {
      assert.throws(() => assertPostDetail({ ...detail, ...drift }), parseError, JSON.stringify(drift))
    }
    // 탈퇴 작성자(memberId null)·카탈로그에 없는 품목(item null)은 정상
    assert.ok(assertPostDetail({ ...detail, author: { ...detail.author, memberId: null, withdrawn: true } }))
  })
})
