/**
 * 개발·테스트 전용 게시글 mock 서버 (SCRUM-31). fetch와 같은 시그니처로 P-1·P-2·P-4·P-5·P-6을 흉내 낸다.
 * - 게시판 화면(개발 서버 + VITE_USE_MOCK=true)과 Node 테스트에서만 import 한다. 운영 번들에는 포함되지 않는다 (check:build).
 * - SCRUM-60 mockApiServer(/dev/api-pages 번호 목록 확인용 P-1·P-2)와 별개다. 그 파일은 바꾸지 않는다.
 * - 응답 모양·검증·권한 규칙은 BE PostController·PostRequestParser·PostQueryService·PostCommandService를 따른다.
 *
 * 경로 (basePath 아래):
 *   GET    /posts?page&size&category&itemId&keyword&sort   P-1 Page<PostSummary>  (공개, Authorization을 읽지 않음)
 *   GET    /posts/{postId}                                  P-2 PostDetail         (선택 인증)
 *   POST   /posts                                           P-4 201 PostDetail + Location
 *   PATCH  /posts/{postId}                                  P-5 200 PostDetail (생략 = 유지, itemId:null = 해제)
 *   DELETE /posts/{postId}                                  P-6 204
 *
 * 인증: options.authenticate(authorizationHeader, signal) → { member: { memberId, nickname, role } } | { problem: code }.
 *   헤더가 없으면 비회원. 쓰기는 비회원이면 401 AUTH_UNAUTHORIZED. 헤더가 있는데 인증 실패면 그 code(401/503)로 응답한다.
 *   authenticate를 주지 않으면 모든 Authorization을 AUTH_UNAUTHORIZED로 거절한다(토큰을 직접 해석하지 않는다).
 *   브라우저에서는 mockPostSource가 개발 인증 mock(M-1 /members/me)에 물어본다.
 * 권한: 수정은 작성자만(관리자도 불가) 403 AUTH_FORBIDDEN, 삭제는 작성자 또는 ADMIN. 검사 순서: 인증 → 본문 → 404 → 403 → 품목.
 *
 * SCRUM-35 추가 (BE scrum-32 PostImageController·PostImageService·PostLikeController·CommentController·MemberSearchController 규칙):
 *   POST   /post-images                         P-3 multipart file → 201 { imageId, url(미리보기 경로), expiresAt } + Location
 *   DELETE /post-images/{id}                    P-9 204 / 404 IMAGE_NOT_FOUND / 409 IMAGE_ALREADY_ATTACHED
 *   GET    /post-images/{id}/preview            업로더 본인의 만료 전 임시만 200 바이트 (Bearer 필요)
 *   GET    /post-images/{id}/content            살아 있는 글에 첨부된 것만 200 바이트 (공개)
 *   POST   /posts (imageIds) · PATCH /posts/{id} (imageIds)   본인 만료 전 임시 또는 그 글의 현재 첨부만, 그 외 404 (변경 없음)
 *   POST/DELETE /posts/{id}/likes               P-7 201 LikeResult / 409 ALREADY_LIKED, P-8 204 / 404 LIKE_NOT_FOUND
 *   GET/POST /posts/{id}/comments, PATCH·DELETE /posts/{id}/comments/{cid}   R-1~R-4 (R-4: SCRUM-87)
 *   GET    /members?nickname&size               M-14 활성 회원 닉네임 접두 검색 (회원 전용)
 *   파일 검증: 빈 파일·시그니처가 JPEG·PNG·WebP가 아님 400 INVALID_IMAGE, 20,000,000바이트 초과 413 (선언 형식은 보지 않음).
 *
 * SCRUM-176: POST /posts · POST /posts/{id}/comments의 선택 헤더 Idempotency-Key(1~64자 [A-Za-z0-9_-]). 같은 회원이 같은 키로 다시
 *   보내면 새로 만들지 않고 처음 만든 것을 201로 돌려준다(본문이 달라도 첫 저장이 이긴다). 그 사이 삭제됐으면 POST_NOT_FOUND·COMMENT_NOT_FOUND.
 *   검사 순서(키 형식 400, 본문 검증 뒤 키 조회)는 mock 가정이다.
 *
 * mock 가정(명세·BE에서 확인하지 않은 부분, 테스트로 고정하지 않음):
 *   - keyword는 대소문자를 구분하지 않는 부분 일치(BE는 MySQL LIKE, 기본 collation 가정).
 *   - JSON 1.0과 1은 JS에서 구분할 수 없어 정수로 받는다(BE는 1.0 거부).
 *   - 조회수 증가·팔로우는 다루지 않는다(author.isFollowing은 false).
 *   - 첨부 이미지 images[].url·thumbnailUrl은 브라우저 메모리 Blob의 object URL이다(실제 BE는 API origin의 /content 경로).
 *     <img src>가 개발 서버로 가지 않게 하려는 mock 전용 처리다. 저장은 탭 메모리뿐이다.
 */
export const MOCK_POST_MARKER = 'AGRIHUNGRY_DEV_MOCK_POST'

const CATEGORIES = ['FREE', 'PEST', 'CROP']
const SORTS = {
  'createdAt,desc': null,
  'viewCount,desc': 'viewCount',
  'likeCount,desc': 'likeCount',
}
const TITLE_MAX = 100
const CONTENT_MAX = 5000
const EXCERPT_LENGTH = 100
const WITHDRAWN_NICKNAME = '탈퇴한 회원'
const AUTH_FAILURE_CODES = ['AUTH_UNAUTHORIZED', 'AUTH_TOKEN_EXPIRED', 'AUTH_STATE_UNAVAILABLE']

/** 게시글 태그용 품목. 가격 mock I-1(region 생략) 합집합과 같은 ID·이름이다 (tests/postMockContract가 확인). */
export const MOCK_POST_ITEMS = Object.freeze({
  1: '대파', 2: '감자', 3: '양파', 4: '사과', 5: '깐마늘', 6: '고구마',
  7: '오이', 8: '애호박', 9: '토마토', 10: '당근', 11: '양배추', 12: '배',
})

/** mock 회원. 100은 개발 인증 mock 로그인 계정(mock-farmer, 목업농부)의 memberId와 같다. */
export const MOCK_POST_MEMBERS = Object.freeze({
  OWNER: 100, // 로그인 mock 계정 → 본인 글 수정·삭제 확인
  OTHER: 7, // 다른 회원 → 403 확인
  QUIET: 5,
  WITHDRAWN: 9,
})

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  AUTH_UNAUTHORIZED: [401, 'Unauthorized', '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, 'Unauthorized', '인증이 만료되었습니다.'],
  AUTH_FORBIDDEN: [403, 'Forbidden', '권한이 없습니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  POST_NOT_FOUND: [404, 'Not Found', '게시글을 찾을 수 없습니다.'],
  ITEM_NOT_FOUND: [404, 'Not Found', '품목을 찾을 수 없습니다.'],
  IMAGE_NOT_FOUND: [404, 'Not Found', '이미지를 찾을 수 없습니다.'],
  IMAGE_ALREADY_ATTACHED: [409, 'Conflict', '이미 게시글에 첨부된 이미지입니다.'],
  INVALID_IMAGE: [400, 'Bad Request', '올바른 이미지 파일이 아닙니다.'],
  IMAGE_TOO_LARGE: [413, 'Content Too Large', '이미지 파일이 너무 큽니다.'],
  IMAGE_STORAGE_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: image storage unavailable'],
  ALREADY_LIKED: [409, 'Conflict', '이미 좋아요한 게시글입니다.'],
  LIKE_NOT_FOUND: [404, 'Not Found', '좋아요하지 않은 게시글입니다.'],
  COMMENT_NOT_FOUND: [404, 'Not Found', '댓글을 찾을 수 없습니다.'],
  MEMBER_NOT_FOUND: [404, 'Not Found', '회원을 찾을 수 없습니다.'],
  INTERNAL_ERROR: [500, 'Internal Server Error', '서버 오류가 발생했습니다.'],
  // detail에 내부 정보를 일부러 넣어 화면이 서버 원문을 노출하지 않는지 확인한다.
  AUTH_STATE_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: post auth state unavailable'],
}

const HOUR = 3_600_000
const BASE_TIME = Date.parse('2026-11-28T18:00:00+09:00')

/** KST +09:00 ISO-8601 (BE PostQueryService.kst와 같은 모양, 초 단위) */
export function kst(ms) {
  return new Date(ms + 9 * HOUR).toISOString().replace(/(\.\d{3})?Z$/, '') + '+09:00'
}

// ---------------------------------------------------------------- 텍스트 규칙 (BE PostRequestParser·PostQueryService)

const normalizeNewlines = (v) => v.replace(/\r\n?/g, '\n')
// Java isWhitespace || isSpaceChar. U+2028·U+2029(JS 줄 종결자)는 문자 그대로 쓰지 않고 \p{Zl}·\p{Zp}로 쓴다.
const isSpaceCp = (ch) => /^[\t\n\v\f\r\x1c-\x1f\p{Zs}\p{Zl}\p{Zp}]$/u.test(ch)
const codePoints = (v) => [...v]

/** 유니코드 공백 연속을 한 칸으로, 앞뒤 공백 제거, 앞 100 코드포인트 */
export function excerptOf(content) {
  let out = ''
  let count = 0
  let pendingSpace = false
  for (const ch of content) {
    if (count >= EXCERPT_LENGTH) break
    if (isSpaceCp(ch)) {
      pendingSpace = out.length > 0
      continue
    }
    if (pendingSpace) {
      out += ' '
      count += 1
      pendingSpace = false
      if (count >= EXCERPT_LENGTH) break
    }
    out += ch
    count += 1
  }
  return out
}

function textField(body, field, max, required, errors) {
  if (!Object.hasOwn(body, field)) {
    if (required) errors.push({ field, message: `${field}은(는) 필수입니다.` })
    return null
  }
  const raw = body[field]
  if (typeof raw !== 'string') {
    errors.push({ field, message: `${field}은(는) 문자열이어야 합니다.` })
    return null
  }
  const value = normalizeNewlines(raw)
  const cps = codePoints(value)
  if (cps.every(isSpaceCp)) {
    errors.push({ field, message: `${field}은(는) 비어 있을 수 없습니다.` })
    return null
  }
  if (cps.some((ch) => ch === '\u0000' || /^[\ud800-\udfff]$/.test(ch))) {
    errors.push({ field, message: `${field}에 허용되지 않는 문자가 있습니다.` })
    return null
  }
  if (cps.length > max) {
    errors.push({ field, message: `${field}은(는) ${max}자 이하여야 합니다.` })
    return null
  }
  return value
}

function categoryField(body, required, errors) {
  if (!Object.hasOwn(body, 'category')) {
    if (required) errors.push({ field: 'category', message: 'category는 필수입니다.' })
    return null
  }
  if (CATEGORIES.includes(body.category)) return body.category
  errors.push({ field: 'category', message: 'category는 FREE, PEST, CROP 중 하나여야 합니다.' })
  return null
}

function positiveId(value, field, errors) {
  if (Number.isSafeInteger(value) && value > 0) return value
  errors.push({ field, message: `${field}은(는) 양의 정수여야 합니다.` })
  return null
}

function imageIdsField(value, errors) {
  if (!Array.isArray(value)) {
    errors.push({ field: 'imageIds', message: 'imageIds는 배열이어야 합니다.' })
    return []
  }
  if (value.length > 5) {
    errors.push({ field: 'imageIds', message: '이미지는 최대 5장입니다.' })
    return []
  }
  const seen = new Set()
  for (const v of value) {
    if (positiveId(v, 'imageIds', errors) === null) return []
    if (seen.has(v)) {
      errors.push({ field: 'imageIds', message: 'imageIds에 중복이 있습니다.' })
      return []
    }
    seen.add(v)
  }
  return value
}

/** P-4 본문 검증 → { command } | { errors } */
function parseCreate(body) {
  const errors = []
  const category = categoryField(body, true, errors)
  const title = textField(body, 'title', TITLE_MAX, true, errors)
  const content = textField(body, 'content', CONTENT_MAX, true, errors)
  let itemId = null
  if (body.itemId !== undefined && body.itemId !== null) itemId = positiveId(body.itemId, 'itemId', errors)
  let imageIds = []
  if (body.imageIds !== undefined && body.imageIds !== null) imageIds = imageIdsField(body.imageIds, errors)
  return errors.length ? { errors } : { command: { category, title, content, itemId, imageIds } }
}

/** P-5 본문 검증 (생략과 null 구분) */
function parsePatch(body) {
  const errors = []
  const category = categoryField(body, false, errors)
  const title = textField(body, 'title', TITLE_MAX, false, errors)
  const content = textField(body, 'content', CONTENT_MAX, false, errors)
  const itemIdPresent = Object.hasOwn(body, 'itemId')
  let itemId = null
  if (itemIdPresent && body.itemId !== null) itemId = positiveId(body.itemId, 'itemId', errors)
  let imageIds = null
  if (Object.hasOwn(body, 'imageIds')) {
    if (body.imageIds === null) errors.push({ field: 'imageIds', message: 'imageIds은(는) null일 수 없습니다.' })
    else imageIds = imageIdsField(body.imageIds, errors)
  }
  return errors.length ? { errors } : { command: { category, title, content, itemIdPresent, itemId, imageIds } }
}

// ---------------------------------------------------------------- 표본 데이터

function seed() {
  const members = new Map(
    [
      [MOCK_POST_MEMBERS.OWNER, '목업농부', false],
      [MOCK_POST_MEMBERS.OTHER, '농부김씨', false],
      [MOCK_POST_MEMBERS.QUIET, '초보농부', false],
      [MOCK_POST_MEMBERS.WITHDRAWN, '탈퇴 회원', true],
    ].map(([memberId, nickname, withdrawn]) => [memberId, { memberId, nickname, profileImageUrl: null, withdrawn }]),
  )
  const { OWNER, OTHER, QUIET, WITHDRAWN } = MOCK_POST_MEMBERS
  // id 오름차순 = 작성 순서. 직접 쓴 표본 + 번호 목록 확인용 채움 글.
  const featured = {
    24: [OWNER, 'FREE', null, '목업농부의 첫 글', '로그인한 mock 계정(목업농부)이 쓴 글입니다.\n수정·삭제 버튼을 확인할 수 있습니다.'],
    23: [OTHER, 'PEST', 1, '대파 진딧물 방제 질문', '잎 뒷면에 진딧물이 많습니다.\n친환경 방제 방법이 있을까요?'],
    22: [QUIET, 'CROP', 3, '양파 모종 정식 시기', '중부 지방 기준으로 양파 모종은 언제 옮겨 심나요?'],
    21: [WITHDRAWN, 'FREE', null, '탈퇴한 회원이 남긴 글', '작성자가 탈퇴해도 글은 남습니다.'],
    20: [OWNER, 'PEST', 2, '감자 잎마름 증상', '감자 잎 끝이 누렇게 마릅니다. 병인지 비료 문제인지 궁금합니다.'],
    19: [OTHER, 'CROP', null, 'Tomato 재배 일지', '방울토마토(TOMATO) 첫 수확 기록입니다.'],
    18: [QUIET, 'FREE', 4, '사과 수확량 100% 달성', '작년 대비 수확량_100% 달성했습니다.'],
  }
  const authors = [OTHER, QUIET, OWNER]
  const items = [1, 2, null, 4, 3]
  const posts = []
  for (let id = 1; id <= 24; id += 1) {
    const [memberId, category, itemId, title, content] = featured[id] ?? [
      authors[id % 3],
      CATEGORIES[id % 3],
      items[id % 5],
      `임시 게시글 ${id}`,
      `번호 목록 확인용 임시 본문 ${id}입니다.`,
    ]
    // 11과 12는 같은 시각(동률은 ID 내림차순)
    const createdAt = BASE_TIME - (24 - (id === 11 ? 12 : id)) * 2 * HOUR
    posts.push({
      postId: id,
      memberId,
      category,
      itemId,
      title,
      content,
      viewCount: (id * 7) % 23,
      likeCount: (id * 5) % 11,
      commentCount: id % 4,
      createdAt,
      updatedAt: createdAt,
      edited: false,
      deleted: false,
    })
  }
  const edited = posts.find((p) => p.postId === 22)
  edited.updatedAt = edited.createdAt + HOUR
  edited.edited = true

  // 댓글: 글마다 commentCount개(살아 있는 댓글 수와 같게). 23번은 언급·삭제 자리·탈퇴 작성자 확인용.
  const comments = []
  let commentId = 0
  const addComment = (postId, memberId, content, at, extra = {}) => {
    commentId += 1
    comments.push({ commentId, postId, memberId, content, mentions: [], deleted: false, createdAt: at, updatedAt: at, ...extra })
  }
  for (const post of posts) {
    if (post.postId === 23) continue
    for (let i = 0; i < post.commentCount; i += 1) {
      addComment(post.postId, authors[(post.postId + i) % 3], `임시 댓글 ${i + 1}입니다.`, post.createdAt + (i + 1) * 60_000)
    }
  }
  const p23 = posts.find((p) => p.postId === 23)
  addComment(23, QUIET, '저도 같은 증상이 있었어요. @농부김씨 님 사진 있나요?', p23.createdAt + 60_000, { mentions: [OTHER] })
  addComment(23, OWNER, '삭제될 댓글', p23.createdAt + 120_000, { deleted: true })
  addComment(23, WITHDRAWN, '탈퇴 회원의 댓글입니다.', p23.createdAt + 180_000)
  addComment(23, OTHER, '난황유를 써 보세요.', p23.createdAt + 240_000)
  p23.commentCount = 3
  // 22번 글의 목업농부 댓글: 본문에 토큰이 없는 언급(농부김씨)과 이후 탈퇴한 회원의 언급 — 수정 화면의 언급 처리 확인용
  const mine22 = comments.find((c) => c.postId === 22 && c.memberId === OWNER)
  if (mine22) mine22.mentions = [OTHER, WITHDRAWN] // 시드가 바뀌어 없어도 mock 생성이 실패하지 않게
  return { members, posts, comments, images: new Map(), likes: new Set() }
}

// ---------------------------------------------------------------- 이미지 (BE ImageFormat.sniff·ImageUploadValidator)

export const MOCK_IMAGE_MAX_BYTES = 20_000_000
const TEMP_TTL_MS = 24 * HOUR

/** 앞 바이트 시그니처로 형식 판정. 선언 Content-Type·파일 이름은 보지 않는다. */
export function sniffImage(bytes) {
  const b = (i) => bytes[i]
  if (bytes.length >= 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return 'image/jpeg'
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b(i) === v)
  ) {
    return 'image/png'
  }
  const ascii = (from, to) => String.fromCharCode(...bytes.slice(from, to))
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

// ---------------------------------------------------------------- HTTP 도우미

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}
const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' }

function problem(code, instance, errors) {
  const [status, title, detail] = PROBLEMS[code]
  const body = { type: 'about:blank', title, status, detail, instance, code }
  if (errors?.length) body.errors = errors
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    if (!ms) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

/**
 * @param {{ basePath?: string, delayMs?: number, log?: any[], now?: () => number,
 *   authenticate?: (authorization: string, signal?: AbortSignal) => Promise<{ member?: { memberId: number, nickname?: string, role?: string }, problem?: string }> }} [options]
 */
export function createPostMockServer(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const delayMs = options.delayMs ?? 0
  const log = options.log ?? []
  const now = options.now ?? (() => Date.now())
  const authenticate = options.authenticate ?? (async () => ({ problem: 'AUTH_UNAUTHORIZED' }))
  const data = seed()
  const failures = []
  const idempotent = new Map() // `post|comment:memberId:Idempotency-Key` → 처음 만든 id

  /** null(헤더 없음) | { key } | { invalid: true } */
  function idempotencyKeyOf(init) {
    const key = new Headers(init.headers).get('Idempotency-Key')
    if (key === null) return null
    return /^[A-Za-z0-9_-]{1,64}$/.test(key) ? { key } : { invalid: true }
  }

  /** 다음 요청(들)을 실패시킨다. kind 'network'는 연결 실패, 'lost'는 처리(저장)한 뒤 응답만 끊김. */
  function failNext(rule) {
    failures.push({ method: 'GET', times: 1, kind: 'problem', code: 'INTERNAL_ERROR', ...rule })
  }
  function takeFailure(method, path) {
    const i = failures.findIndex(
      (f) => f.method === method && f.times > 0 && (f.path instanceof RegExp ? f.path.test(path) : f.path === path),
    )
    if (i === -1) return null
    const rule = failures[i]
    rule.times -= 1
    if (rule.times <= 0) failures.splice(i, 1)
    return rule
  }

  const live = () => data.posts.filter((p) => !p.deleted)
  const byNewest = (a, b) => b.createdAt - a.createdAt || b.postId - a.postId
  const findLive = (postId) => data.posts.find((p) => p.postId === postId && !p.deleted) ?? null
  const itemRef = (itemId) =>
    itemId !== null && Object.hasOwn(MOCK_POST_ITEMS, itemId) ? { itemId, name: MOCK_POST_ITEMS[itemId] } : null

  function authorOf(memberId) {
    const m = data.members.get(memberId) ?? { memberId, nickname: `회원${memberId}`, profileImageUrl: null, withdrawn: false }
    return m.withdrawn
      ? { memberId: null, nickname: WITHDRAWN_NICKNAME, profileImageUrl: null, withdrawn: true }
      : { memberId: m.memberId, nickname: m.nickname, profileImageUrl: m.profileImageUrl, withdrawn: false }
  }

  // ---- 이미지 상태
  let imageSeq = 0
  const attachedOf = (postId) =>
    [...data.images.values()].filter((img) => img.postId === postId).sort((a, b) => a.position - b.position)
  /** 첨부 이미지 표시 주소: mock은 메모리 Blob의 object URL (BE는 API origin /content) */
  function contentUrl(img) {
    if (img.objectUrl === undefined) {
      img.objectUrl = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(img.blob) : null
    }
    return img.objectUrl
  }
  const isLiveTemporary = (img, memberId) =>
    img.postId === null && img.memberId === memberId && img.expiresAt > now()
  /** 화면 순서대로 position 1~ (임시 → 첨부, expiresAt 없음) */
  function attach(postId, images) {
    images.forEach((img, i) => Object.assign(img, { postId, position: i + 1, expiresAt: null }))
  }
  function detach(img) {
    if (img.objectUrl) URL.revokeObjectURL?.(img.objectUrl)
    data.images.delete(img.imageId)
  }
  const imageBytes = (img) =>
    new Response(img.blob, {
      status: 200,
      headers: { 'Content-Type': img.contentType, 'Content-Length': String(img.size), 'X-Content-Type-Options': 'nosniff' },
    })

  async function routeImages(method, path, init, instance) {
    const m = path.match(/^\/post-images(?:\/(\d+)(\/preview|\/content)?)?$/)
    if (!m) return problem('RESOURCE_NOT_FOUND', instance)
    const imageId = m[1] ? Number(m[1]) : null
    const sub = m[2] ?? null
    const img = imageId === null ? null : data.images.get(imageId)

    if (sub === '/content') {
      if (method !== 'GET') return problem('RESOURCE_NOT_FOUND', instance)
      // 공개: 살아 있는 글에 첨부된 것만
      return img && img.postId !== null && findLive(img.postId) ? imageBytes(img) : problem('IMAGE_NOT_FOUND', instance)
    }
    const allowed = imageId === null ? method === 'POST' : sub === '/preview' ? method === 'GET' : method === 'DELETE'
    if (!allowed) return problem('RESOURCE_NOT_FOUND', instance)

    const auth = await resolveViewer(new Headers(init.headers), init.signal)
    if (auth.problem) return problem(auth.problem, instance)
    if (auth.viewer === null) return problem('AUTH_UNAUTHORIZED', instance)
    const { viewer } = auth

    if (sub === '/preview') {
      return img && isLiveTemporary(img, viewer.memberId) ? imageBytes(img) : problem('IMAGE_NOT_FOUND', instance)
    }
    if (method === 'DELETE') {
      if (!img || img.memberId !== viewer.memberId) return problem('IMAGE_NOT_FOUND', instance)
      if (img.postId !== null) return problem('IMAGE_ALREADY_ATTACHED', instance)
      if (img.expiresAt <= now()) return problem('IMAGE_NOT_FOUND', instance)
      detach(img)
      return new Response(null, { status: 204 })
    }
    // P-3 multipart file
    const file = typeof FormData !== 'undefined' && init.body instanceof FormData ? init.body.get('file') : null
    if (!(file instanceof Blob) || file.size === 0) return problem('INVALID_IMAGE', instance)
    if (file.size > MOCK_IMAGE_MAX_BYTES) return problem('IMAGE_TOO_LARGE', instance)
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const contentType = sniffImage(head)
    if (!contentType) return problem('INVALID_IMAGE', instance)
    imageSeq += 1
    const id = 9000 + imageSeq
    const expiresAt = now() + TEMP_TTL_MS
    data.images.set(id, {
      imageId: id,
      memberId: viewer.memberId,
      blob: new Blob([file], { type: contentType }),
      contentType,
      size: file.size,
      postId: null,
      position: null,
      expiresAt,
    })
    const url = `${basePath}/post-images/${id}/preview`
    return json(201, { imageId: id, url, expiresAt: kst(expiresAt) }, { ...PRIVATE, Location: url })
  }

  // ---- 좋아요 (P-7·P-8)
  async function routeLikes(method, postId, init, instance) {
    if (method !== 'POST' && method !== 'DELETE') return problem('RESOURCE_NOT_FOUND', instance)
    const auth = await resolveViewer(new Headers(init.headers), init.signal)
    if (auth.problem) return problem(auth.problem, instance)
    if (auth.viewer === null) return problem('AUTH_UNAUTHORIZED', instance)
    const post = findLive(postId)
    if (!post) return problem('POST_NOT_FOUND', instance)
    const key = `${postId}:${auth.viewer.memberId}`
    if (method === 'POST') {
      if (data.likes.has(key)) return problem('ALREADY_LIKED', instance)
      data.likes.add(key)
      post.likeCount += 1
      return json(
        201,
        { postId, isLiked: true, likeCount: post.likeCount },
        { ...PRIVATE, Location: `${basePath}/posts/${postId}/likes` },
      )
    }
    if (!data.likes.delete(key)) return problem('LIKE_NOT_FOUND', instance)
    post.likeCount = Math.max(0, post.likeCount - 1)
    return new Response(null, { status: 204 })
  }

  // ---- 댓글 (R-1~R-3)
  function commentResponse(c, viewer) {
    if (c.deleted) {
      // 삭제 자리: canEdit·edited false, updatedAt은 삭제 시각을 드러내지 않도록 createdAt과 같게 (BE CommentService.toResponses)
      return {
        commentId: c.commentId,
        author: null,
        content: null,
        mentions: [],
        deleted: true,
        isMine: false,
        canDelete: false,
        createdAt: kst(c.createdAt),
        canEdit: false,
        edited: false,
        updatedAt: kst(c.createdAt),
      }
    }
    const author = authorOf(c.memberId)
    const mine = viewer !== null && !author.withdrawn && viewer.memberId === c.memberId
    return {
      commentId: c.commentId,
      author,
      content: c.content,
      mentions: c.mentions.map((id) => {
        const a = authorOf(id)
        return { memberId: a.memberId, nickname: a.nickname }
      }),
      deleted: false,
      isMine: mine,
      canDelete: mine || viewer?.role === 'ADMIN',
      createdAt: kst(c.createdAt),
      canEdit: mine, // 작성자 본인만(ADMIN도 false)
      edited: c.updatedAt > c.createdAt,
      updatedAt: kst(c.updatedAt),
    }
  }

  /** R-2·R-4 공통 본문 검증 (BE CommentRequestParser). 실패면 { errors }, 아니면 { content, mentions } */
  function parseCommentBody(body) {
    const errors = []
    let content = null
    if (body.content === undefined || body.content === null) errors.push({ field: 'content', message: 'content는 필수입니다.' })
    else if (typeof body.content !== 'string') errors.push({ field: 'content', message: 'content는 문자열이어야 합니다.' })
    else {
      content = normalizeNewlines(body.content)
      const cps = codePoints(content)
      if (cps.every(isSpaceCp)) errors.push({ field: 'content', message: '댓글은 비어 있을 수 없습니다.' })
      else if (cps.some((ch) => ch === '\u0000' || /^[\ud800-\udfff]$/.test(ch))) {
        errors.push({ field: 'content', message: '댓글에 허용되지 않는 문자가 있습니다.' })
      } else if (cps.length > 500) errors.push({ field: 'content', message: '댓글은 1~500자입니다.' })
    }
    const mentions = []
    if (body.mentionMemberIds !== undefined && body.mentionMemberIds !== null) {
      if (!Array.isArray(body.mentionMemberIds) || !body.mentionMemberIds.every((v) => Number.isSafeInteger(v) && v > 0)) {
        errors.push({ field: 'mentionMemberIds', message: 'mentionMemberIds는 양의 정수 배열이어야 합니다.' })
      } else {
        for (const id of body.mentionMemberIds) if (!mentions.includes(id)) mentions.push(id)
        if (mentions.length > 10) errors.push({ field: 'mentionMemberIds', message: '언급은 서로 다른 회원 10명까지입니다.' })
      }
    }
    return errors.length ? { errors } : { content, mentions }
  }
  const hasInactiveMember = (ids) => ids.some((id) => !data.members.get(id) || data.members.get(id).withdrawn)

  async function routeComments(method, postId, commentIdRaw, query, init, instance) {
    if (commentIdRaw !== null ? !['PATCH', 'DELETE'].includes(method) : !['GET', 'POST'].includes(method)) {
      return problem('RESOURCE_NOT_FOUND', instance)
    }
    const auth = await resolveViewer(new Headers(init.headers), init.signal)
    if (auth.problem) return problem(auth.problem, instance)
    const { viewer } = auth
    const ofPost = () =>
      data.comments.filter((c) => c.postId === postId).sort((a, b) => a.createdAt - b.createdAt || a.commentId - b.commentId)

    if (method === 'GET') {
      const errors = []
      const rawPage = query.get('page')
      const page = rawPage === null ? 1 : Number(rawPage)
      if (!Number.isInteger(page) || page < 1) errors.push({ field: 'page', message: 'page는 1 이상이어야 합니다.' })
      const rawSize = query.get('size')
      const size = rawSize === null ? 20 : Number(rawSize)
      if (!Number.isInteger(size) || size < 1 || size > 100) errors.push({ field: 'size', message: 'size는 1~100이어야 합니다.' })
      if (errors.length) return problem('INVALID_INPUT', instance, errors)
      if (!findLive(postId)) return problem('POST_NOT_FOUND', instance)
      const rows = ofPost()
      const start = (page - 1) * size
      return json(
        200,
        {
          content: rows.slice(start, start + size).map((c) => commentResponse(c, viewer)),
          page,
          size,
          totalElements: rows.length,
          totalPages: Math.ceil(rows.length / size),
        },
        PRIVATE,
      )
    }
    if (viewer === null) return problem('AUTH_UNAUTHORIZED', instance)

    if (method === 'DELETE') {
      if (!/^\d+$/.test(commentIdRaw)) return problem('INVALID_INPUT', instance)
      const post = findLive(postId)
      if (!post) return problem('POST_NOT_FOUND', instance)
      const comment = data.comments.find((c) => c.postId === postId && c.commentId === Number(commentIdRaw) && !c.deleted)
      if (!comment) return problem('COMMENT_NOT_FOUND', instance)
      if (comment.memberId !== viewer.memberId && viewer.role !== 'ADMIN') return problem('AUTH_FORBIDDEN', instance)
      comment.deleted = true
      post.commentCount = Math.max(0, post.commentCount - 1)
      return new Response(null, { status: 204 })
    }

    if (method === 'PATCH') {
      // R-4: 본문 400 → 게시글 404 → 댓글 404 → 작성자 아님 403(ADMIN도) → 언급 대상 404 (BE 오류 순서)
      if (!/^\d+$/.test(commentIdRaw)) return problem('INVALID_INPUT', instance)
      const patch = readBody(init)
      if (patch === null) return problem('INVALID_INPUT', instance)
      const parsed = parseCommentBody(patch)
      if (parsed.errors) return problem('INVALID_INPUT', instance, parsed.errors)
      if (!findLive(postId)) return problem('POST_NOT_FOUND', instance)
      const comment = data.comments.find((c) => c.postId === postId && c.commentId === Number(commentIdRaw) && !c.deleted)
      if (!comment) return problem('COMMENT_NOT_FOUND', instance)
      if (comment.memberId !== viewer.memberId) return problem('AUTH_FORBIDDEN', instance)
      if (hasInactiveMember(parsed.mentions)) return problem('MEMBER_NOT_FOUND', instance)
      const changed =
        parsed.content !== comment.content ||
        parsed.mentions.length !== comment.mentions.length ||
        parsed.mentions.some((id, i) => id !== comment.mentions[i])
      if (changed) {
        // updated_at은 이전 값·created_at보다 항상 커야 한다(수정 여부의 기준)
        comment.updatedAt = Math.max(now(), comment.updatedAt + 1)
        comment.content = parsed.content
        comment.mentions = parsed.mentions
      }
      return json(200, commentResponse(comment, viewer), PRIVATE)
    }

    // POST
    const body = readBody(init)
    if (body === null) return problem('INVALID_INPUT', instance)
    const parsed = parseCommentBody(body)
    if (parsed.errors) return problem('INVALID_INPUT', instance, parsed.errors)
    const { content, mentions } = parsed
    const idem = idempotencyKeyOf(init)
    if (idem?.invalid) return problem('INVALID_INPUT', instance)
    const post = findLive(postId)
    if (!post) return problem('POST_NOT_FOUND', instance)
    const scope = idem && `comment:${viewer.memberId}:${idem.key}`
    const created = (c) =>
      json(201, commentResponse(c, viewer), { ...PRIVATE, Location: `${basePath}/posts/${c.postId}/comments/${c.commentId}` })
    if (scope && idempotent.has(scope)) {
      const first = data.comments.find((c) => c.commentId === idempotent.get(scope))
      return first.deleted ? problem('COMMENT_NOT_FOUND', instance) : created(first)
    }
    if (hasInactiveMember(mentions)) return problem('MEMBER_NOT_FOUND', instance)
    const at = Math.max(now(), ...ofPost().map((c) => c.createdAt + 1))
    const comment = {
      commentId: Math.max(0, ...data.comments.map((c) => c.commentId)) + 1,
      postId,
      memberId: viewer.memberId,
      content,
      mentions,
      deleted: false,
      createdAt: at,
      updatedAt: at,
    }
    data.comments.push(comment)
    post.commentCount += 1
    if (scope) idempotent.set(scope, comment.commentId)
    return created(comment)
  }

  // ---- 언급 자동완성 (M-14)
  async function routeMemberSearch(method, query, init, instance) {
    if (method !== 'GET') return problem('RESOURCE_NOT_FOUND', instance)
    const auth = await resolveViewer(new Headers(init.headers), init.signal)
    if (auth.problem) return problem(auth.problem, instance)
    if (auth.viewer === null) return problem('AUTH_UNAUTHORIZED', instance)
    const errors = []
    const prefix = (query.get('nickname') ?? '').trim()
    if (!prefix) errors.push({ field: 'nickname', message: 'nickname은 필수입니다.' })
    else if (codePoints(prefix).length > 12) errors.push({ field: 'nickname', message: 'nickname은 12자 이하여야 합니다.' })
    const rawSize = query.get('size')
    const size = rawSize === null ? 10 : Number(rawSize)
    if (!Number.isInteger(size) || size < 1 || size > 10) errors.push({ field: 'size', message: 'size는 1~10이어야 합니다.' })
    if (errors.length) return problem('INVALID_INPUT', instance, errors)
    const content = [...data.members.values()]
      .filter((m) => !m.withdrawn && m.nickname.toLowerCase().startsWith(prefix.toLowerCase()))
      .sort((a, b) => a.nickname.localeCompare(b.nickname) || a.memberId - b.memberId)
      .slice(0, size)
      .map(({ memberId, nickname, profileImageUrl }) => ({ memberId, nickname, profileImageUrl }))
    return json(200, { content }, PRIVATE)
  }

  function summary(p) {
    const first = attachedOf(p.postId)[0]
    return {
      postId: p.postId,
      category: p.category,
      item: itemRef(p.itemId),
      title: p.title,
      excerpt: excerptOf(p.content),
      thumbnailUrl: first ? contentUrl(first) : null,
      author: authorOf(p.memberId),
      viewCount: p.viewCount,
      likeCount: p.likeCount,
      commentCount: p.commentCount,
      edited: p.edited,
      createdAt: kst(p.createdAt),
    }
  }

  function detail(p, viewer) {
    const ordered = live().sort(byNewest)
    const index = ordered.findIndex((x) => x.postId === p.postId)
    const ref = (x) => (x ? { postId: x.postId, title: x.title } : null)
    const mine = viewer !== null && viewer.memberId === p.memberId
    const admin = viewer !== null && viewer.role === 'ADMIN'
    return {
      postId: p.postId,
      category: p.category,
      item: itemRef(p.itemId),
      title: p.title,
      content: p.content,
      images: attachedOf(p.postId).map((img) => ({ imageId: img.imageId, url: contentUrl(img) })),
      author: { ...authorOf(p.memberId), isFollowing: false },
      viewCount: p.viewCount,
      likeCount: p.likeCount,
      commentCount: p.commentCount,
      isLiked: viewer !== null && data.likes.has(`${p.postId}:${viewer.memberId}`),
      isMine: mine,
      canDelete: mine || admin,
      edited: p.edited,
      createdAt: kst(p.createdAt),
      updatedAt: kst(p.updatedAt),
      prevPost: ref(ordered[index + 1]), // 더 오래된 글
      nextPost: ref(ordered[index - 1]), // 더 새로운 글
    }
  }

  function list(query, instance) {
    const errors = []
    const category = query.get('category')
    if (category !== null && category !== '' && !CATEGORIES.includes(category)) {
      errors.push({ field: 'category', message: 'category는 FREE, PEST, CROP 중 하나여야 합니다.' })
    }
    const rawItem = query.get('itemId')
    let itemId = null
    if (rawItem !== null) {
      itemId = /^-?\d+$/.test(rawItem) ? Number(rawItem) : NaN
      if (!Number.isSafeInteger(itemId) || itemId <= 0) {
        errors.push({ field: 'itemId', message: 'itemId는 양의 정수여야 합니다.' })
      }
    }
    const sort = query.get('sort')
    if (sort !== null && !Object.hasOwn(SORTS, sort)) {
      errors.push({ field: 'sort', message: 'sort는 createdAt,desc · viewCount,desc · likeCount,desc 중 하나여야 합니다.' })
    }
    const rawPage = query.get('page')
    const page = rawPage === null ? 1 : Number(rawPage)
    if (!Number.isInteger(page) || page < 1) errors.push({ field: 'page', message: 'page는 1 이상이어야 합니다.' })
    const rawSize = query.get('size')
    const size = rawSize === null ? 20 : Number(rawSize)
    if (!Number.isInteger(size) || size < 1 || size > 100) {
      errors.push({ field: 'size', message: 'size는 1~100이어야 합니다.' })
    }
    if (errors.length) return problem('INVALID_INPUT', instance, errors)

    const rawKeyword = query.get('keyword')
    const keyword = rawKeyword === null ? null : normalizeNewlines(rawKeyword).trim().toLowerCase() || null
    const field = sort === null ? null : SORTS[sort]
    const rows = live()
      .filter((p) => !category || p.category === category)
      .filter((p) => itemId === null || p.itemId === itemId)
      .filter((p) => !keyword || p.title.toLowerCase().includes(keyword) || p.content.toLowerCase().includes(keyword))
      .sort((a, b) => (field ? b[field] - a[field] : 0) || byNewest(a, b))
    const start = (page - 1) * size
    return json(200, {
      content: rows.slice(start, start + size).map(summary),
      page,
      size,
      totalElements: rows.length,
      totalPages: Math.ceil(rows.length / size),
    })
  }

  async function resolveViewer(headers, signal) {
    const authorization = headers.get('Authorization')
    if (authorization === null) return { viewer: null }
    const result = await authenticate(authorization, signal)
    if (result?.member && Number.isSafeInteger(result.member.memberId)) {
      return { viewer: { memberId: result.member.memberId, role: result.member.role ?? 'USER' } }
    }
    return { problem: AUTH_FAILURE_CODES.includes(result?.problem) ? result.problem : 'AUTH_UNAUTHORIZED' }
  }

  function readBody(init) {
    if (typeof init.body !== 'string') return null
    try {
      const parsed = JSON.parse(init.body)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  async function route(method, path, query, init, instance) {
    if (path === '/post-images' || path.startsWith('/post-images/')) return routeImages(method, path, init, instance)
    if (path === '/members') return routeMemberSearch(method, query, init, instance)
    const sub = path.match(/^\/posts\/(\d+)\/(likes|comments)(?:\/([^/]+))?$/)
    if (sub) {
      const postId = Number(sub[1])
      if (sub[2] === 'likes') return sub[3] === undefined ? routeLikes(method, postId, init, instance) : problem('RESOURCE_NOT_FOUND', instance)
      return routeComments(method, postId, sub[3] ?? null, query, init, instance)
    }
    if (path === '/posts') {
      if (method === 'GET') return list(query, instance)
      if (method !== 'POST') return problem('RESOURCE_NOT_FOUND', instance)
    }
    const m = path.match(/^\/posts\/([^/]+)$/)
    if (path !== '/posts' && !m) return problem('RESOURCE_NOT_FOUND', instance)
    if (m && !['GET', 'PATCH', 'DELETE'].includes(method)) return problem('RESOURCE_NOT_FOUND', instance)
    if (m && !/^\d+$/.test(m[1])) return problem('INVALID_INPUT', instance) // @PathVariable long 변환 실패
    const postId = m ? Number(m[1]) : null

    const headers = new Headers(init.headers)
    const auth = await resolveViewer(headers, init.signal)
    if (auth.problem) return problem(auth.problem, instance)
    const { viewer } = auth

    if (method === 'GET') {
      const post = findLive(postId)
      return post ? json(200, detail(post, viewer), PRIVATE) : problem('POST_NOT_FOUND', instance)
    }
    // 쓰기: 로그인 필수
    if (viewer === null) return problem('AUTH_UNAUTHORIZED', instance)

    if (method === 'DELETE') {
      const post = findLive(postId)
      if (!post) return problem('POST_NOT_FOUND', instance)
      if (post.memberId !== viewer.memberId && viewer.role !== 'ADMIN') return problem('AUTH_FORBIDDEN', instance)
      post.deleted = true
      return new Response(null, { status: 204 })
    }

    const body = readBody(init)
    if (body === null) return problem('INVALID_INPUT', instance)

    if (method === 'POST') {
      const parsed = parseCreate(body)
      if (parsed.errors) return problem('INVALID_INPUT', instance, parsed.errors)
      const { command } = parsed
      const idem = idempotencyKeyOf(init)
      if (idem?.invalid) return problem('INVALID_INPUT', instance)
      const scope = idem && `post:${viewer.memberId}:${idem.key}`
      const created = (p) => json(201, detail(p, viewer), { ...PRIVATE, Location: `${basePath}/posts/${p.postId}` })
      // 이미지 검사보다 먼저: 첫 저장에서 붙은 사진은 더 이상 임시가 아니다
      if (scope && idempotent.has(scope)) {
        const first = findLive(idempotent.get(scope))
        return first ? created(first) : problem('POST_NOT_FOUND', instance)
      }
      if (command.itemId !== null && !itemRef(command.itemId)) return problem('ITEM_NOT_FOUND', instance)
      const toAttach = command.imageIds.map((id) => data.images.get(id))
      if (toAttach.some((img) => !img || !isLiveTemporary(img, viewer.memberId))) {
        return problem('IMAGE_NOT_FOUND', instance) // 글 변경 전체 롤백(아무것도 만들지 않음)
      }
      const at = Math.max(now(), ...data.posts.map((p) => p.createdAt))
      const post = {
        postId: Math.max(0, ...data.posts.map((p) => p.postId)) + 1,
        memberId: viewer.memberId,
        category: command.category,
        itemId: command.itemId,
        title: command.title,
        content: command.content,
        viewCount: 0,
        likeCount: 0,
        commentCount: 0,
        createdAt: at,
        updatedAt: at,
        edited: false,
        deleted: false,
      }
      data.posts.push(post)
      attach(post.postId, toAttach)
      if (scope) idempotent.set(scope, post.postId)
      return created(post)
    }

    // PATCH
    const parsed = parsePatch(body)
    if (parsed.errors) return problem('INVALID_INPUT', instance, parsed.errors)
    const post = findLive(postId)
    if (!post) return problem('POST_NOT_FOUND', instance)
    if (post.memberId !== viewer.memberId) return problem('AUTH_FORBIDDEN', instance) // 관리자도 타인 글 수정 불가
    const { command } = parsed
    const next = {
      category: command.category ?? post.category,
      title: command.title ?? post.title,
      content: command.content ?? post.content,
      itemId: command.itemIdPresent ? command.itemId : post.itemId,
    }
    if (command.itemIdPresent && next.itemId !== null && !itemRef(next.itemId)) {
      return problem('ITEM_NOT_FOUND', instance)
    }
    let imagesChanged = false
    if (command.imageIds !== null) {
      const requested = command.imageIds.map((id) => data.images.get(id))
      if (requested.some((img) => !img || !(img.postId === post.postId || isLiveTemporary(img, viewer.memberId)))) {
        return problem('IMAGE_NOT_FOUND', instance)
      }
      const before = attachedOf(post.postId).map((img) => img.imageId)
      imagesChanged = before.length !== command.imageIds.length || before.some((id, i) => id !== command.imageIds[i])
      for (const img of attachedOf(post.postId)) {
        if (!command.imageIds.includes(img.imageId)) detach(img)
      }
      attach(post.postId, requested)
    }
    const changed = Object.keys(next).some((k) => next[k] !== post[k]) || imagesChanged
    if (changed) {
      Object.assign(post, next, { updatedAt: Math.max(now(), post.createdAt), edited: true })
    }
    return json(200, detail(post, viewer), PRIVATE)
  }

  /** fetch 호환 함수 */
  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    log.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), status: 'pending' })
    const entry = log[log.length - 1]
    try {
      await wait(delayMs, init.signal)
      if (!url.pathname.startsWith(basePath + '/')) {
        entry.status = 404
        return problem('RESOURCE_NOT_FOUND', url.pathname)
      }
      const path = url.pathname.slice(basePath.length)
      const rule = takeFailure(method, path)
      if (rule?.kind === 'network') throw new TypeError('Failed to fetch (mock network error)')
      const response = rule && rule.kind !== 'lost'
        ? problem(rule.code, url.pathname)
        : await route(method, path, url.searchParams, init, url.pathname)
      if (rule?.kind === 'lost') throw new TypeError('Failed to fetch (mock response lost)')
      entry.status = response.status
      return response
    } catch (error) {
      entry.status = error?.name === 'AbortError' ? 'aborted' : 'network-error'
      throw error
    }
  }

  /** 임시 업로드를 바로 만료시킨다 (24시간 경과 확인용) */
  function expireImage(imageId) {
    const img = data.images.get(imageId)
    if (img && img.postId === null) img.expiresAt = now()
  }

  return { marker: MOCK_POST_MARKER, basePath, fetch: mockFetch, log, data, failNext, expireImage }
}
