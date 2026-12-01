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
 * mock 가정(명세·BE에서 확인하지 않은 부분, 테스트로 고정하지 않음):
 *   - keyword는 대소문자를 구분하지 않는 부분 일치(BE는 MySQL LIKE, 기본 collation 가정).
 *   - JSON 1.0과 1은 JS에서 구분할 수 없어 정수로 받는다(BE는 1.0 거부).
 *   - 조회수 증가·좋아요·팔로우·이미지는 다루지 않는다(isLiked·author.isFollowing은 false, images []).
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
export const MOCK_POST_ITEMS = Object.freeze({ 1: '배추', 2: '무', 3: '양파', 4: '사과' })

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
    23: [OTHER, 'PEST', 1, '배추 진딧물 방제 질문', '잎 뒷면에 진딧물이 많습니다.\n친환경 방제 방법이 있을까요?'],
    22: [QUIET, 'CROP', 3, '양파 모종 정식 시기', '중부 지방 기준으로 양파 모종은 언제 옮겨 심나요?'],
    21: [WITHDRAWN, 'FREE', null, '탈퇴한 회원이 남긴 글', '작성자가 탈퇴해도 글은 남습니다.'],
    20: [OWNER, 'PEST', 2, '무 잎마름 증상', '무 잎 끝이 누렇게 마릅니다. 병인지 비료 문제인지 궁금합니다.'],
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
  return { members, posts }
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

  /** 다음 요청(들)을 실패시킨다. kind 'network'는 연결 실패. */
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

  function summary(p) {
    return {
      postId: p.postId,
      category: p.category,
      item: itemRef(p.itemId),
      title: p.title,
      excerpt: excerptOf(p.content),
      thumbnailUrl: null,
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
      images: [],
      author: { ...authorOf(p.memberId), isFollowing: false },
      viewCount: p.viewCount,
      likeCount: p.likeCount,
      commentCount: p.commentCount,
      isLiked: false,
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
      if (command.itemId !== null && !itemRef(command.itemId)) return problem('ITEM_NOT_FOUND', instance)
      if (command.imageIds.length) return problem('IMAGE_NOT_FOUND', instance) // W18 전에는 붙일 이미지가 없다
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
      return json(201, detail(post, viewer), { ...PRIVATE, Location: `${basePath}/posts/${post.postId}` })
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
    if (command.imageIds !== null && command.imageIds.length) return problem('IMAGE_NOT_FOUND', instance)
    const changed = Object.keys(next).some((k) => next[k] !== post[k])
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
      const response = rule
        ? problem(rule.code, url.pathname)
        : await route(method, path, url.searchParams, init, url.pathname)
      entry.status = response.status
      return response
    } catch (error) {
      entry.status = error?.name === 'AbortError' ? 'aborted' : 'network-error'
      throw error
    }
  }

  return { marker: MOCK_POST_MARKER, basePath, fetch: mockFetch, log, data, failNext }
}
