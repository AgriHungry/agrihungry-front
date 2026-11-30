/**
 * 개발·테스트 전용 가짜 API 서버. fetch와 같은 시그니처로 API 명세 v2 응답을 흉내 낸다.
 * - 개발 전용 화면(/dev/api-*)과 Node 테스트에서만 import 한다. 운영 번들에는 포함되지 않는다 (check:build로 확인).
 * - 데이터는 화면 확인용 임의 값이다.
 *
 * 구현한 경로 (기본 경로 basePath 아래):
 *   GET  /posts?page&size                      P-1  Page<PostSummary>
 *   GET  /posts/{postId}                       P-2  (101만 존재, 그 외 404 POST_NOT_FOUND)
 *   GET  /posts/{postId}/comments?page&size    R-1  Page<Comment>
 *   GET  /notifications?cursor&size            N-1  CursorPage<Notification>
 *   POST /notifications/read-all               N-4  204
 *   GET  /members/me                           M-1  MyProfile
 *   GET  /members/{memberId}                   M-7  PublicProfile (선택 인증 → mock viewer 기준 isMe/isFollowing)
 *   GET  /members/{memberId}/posts?page&size   M-8  Page<PostSummary>
 *   GET  /members/{memberId}/followers         M-11 CursorPage<MemberListItem>
 *   GET  /members/{memberId}/followings        M-10 (가안) CursorPage<MemberListItem>
 *
 * 회원·통계 (API v2 §2, 15 D32):
 * - 회원 7(농부김씨)은 모든 게시글의 작성자이며 followers/followings 목록의 상대 회원(100번대·200번대)과 관계를 갖는다.
 *   회원 5(초보농부)는 글·관계가 없는 회원, 회원 9는 탈퇴 회원(M-7·M-8·M-10·M-11 모두 404 MEMBER_NOT_FOUND)이다.
 * - M-1과 M-7의 네 통계는 같은 함수(statsOf)로 게시글 목록·팔로우 관계에서 계산한다.
 *   postCount = 작성 글 수, receivedLikeCount = 작성 글 likeCount 합, followingCount/followerCount = 관계 수.
 * - 타인 좋아요 목록 경로(/members/{id}/liked-posts)는 만들지 않는다 (M-9는 본인 전용, 이 mock 범위 밖).
 *
 * mock viewer (개발·테스트 전용):
 * - M-7의 isMe/isFollowing은 options.viewerMemberId 또는 setViewer()로 정한 mock viewer 기준이다. 기본은 게스트(null).
 * - Authorization 헤더·토큰은 읽지 않는다. 실제 인증 성공·권한 검사를 흉내 내지 않으며, 그렇게 간주하면 안 된다.
 * - 게스트는 isMe·isFollowing 모두 false (API v2 §0 응답 기본값).
 */
export const MOCK_API_MARKER = 'AGRIHUNGRY_DEV_MOCK_API'

const DEFAULT_COUNTS = { posts: 45, comments: 7, notifications: 23, followers: 12, followings: 3 }
const PROFILE_MEMBER_ID = 7
const QUIET_MEMBER_ID = 5 // 글·관계가 없는 활성 회원 (빈 목록 확인용)
const WITHDRAWN_MEMBER_ID = 9 // 탈퇴 회원: 공개 프로필·하위 목록 404
const POST_WITH_COMMENTS = 101
const BASE_TIME = Date.parse('2026-11-20T15:00:00+09:00')

const PROBLEMS = {
  INVALID_INPUT: [400, 'Bad Request', '요청 값이 올바르지 않습니다.'],
  INVALID_CURSOR: [400, 'Bad Request', '커서 값이 올바르지 않습니다.'],
  AUTH_UNAUTHORIZED: [401, 'Unauthorized', '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, 'Unauthorized', '인증이 만료되었습니다.'],
  AUTH_FORBIDDEN: [403, 'Forbidden', '권한이 없습니다.'],
  RESOURCE_NOT_FOUND: [404, 'Not Found', '요청한 리소스를 찾을 수 없습니다.'],
  POST_NOT_FOUND: [404, 'Not Found', '게시글을 찾을 수 없습니다.'],
  MEMBER_NOT_FOUND: [404, 'Not Found', '회원을 찾을 수 없습니다.'],
  INTERNAL_ERROR: [500, 'Internal Server Error', '서버 오류가 발생했습니다.'],
  // detail에 내부 정보를 일부러 넣어, 화면이 서버 원문을 노출하지 않는지 확인한다.
  AUTH_STATE_UNAVAILABLE: [503, 'Service Unavailable', 'mock-internal: redis 10.0.0.3:6379 connection refused'],
}

const iso = (ms) => new Date(ms).toISOString().replace('Z', '+00:00')
const member = (id, nickname) => ({ memberId: id, nickname, profileImageUrl: null, withdrawn: false })

function buildData(counts) {
  const posts = Array.from({ length: counts.posts }, (_, i) => ({
    postId: 1000 - i,
    category: ['FREE', 'PEST', 'CROP'][i % 3],
    item: i % 2 === 0 ? { itemId: 1, name: '배추' } : null,
    title: `임시 게시글 ${counts.posts - i}`,
    excerpt: '화면 확인용 임시 본문입니다.',
    thumbnailUrl: null,
    author: member(7, '농부김씨'),
    viewCount: i * 3,
    likeCount: i % 7,
    commentCount: i % 4,
    edited: false,
    createdAt: iso(BASE_TIME - i * 3_600_000),
  }))
  const comments = Array.from({ length: counts.comments }, (_, i) => ({
    commentId: 501 + i,
    author: member(5, '초보농부'),
    content: `임시 댓글 ${i + 1}`,
    mentions: [],
    deleted: false,
    isMine: false,
    canDelete: false,
    createdAt: iso(BASE_TIME + i * 60_000),
  }))
  const types = ['MENTION', 'COMMENT', 'FOLLOW', 'FOLLOWING_POST']
  const notifications = Array.from({ length: counts.notifications }, (_, i) => {
    const type = types[i % types.length]
    return {
      notificationId: 900 - i,
      type,
      actor: member(5, '초보농부'),
      target: type === 'FOLLOW' ? { type: 'MEMBER', memberId: 5 } : { type: 'POST', postId: 101, commentId: 501 },
      message: `임시 알림 ${i + 1} (${type})`,
      read: i % 3 === 0,
      createdAt: iso(BASE_TIME - i * 600_000),
    }
  })
  const relation = (n, offset) =>
    Array.from({ length: n }, (_, i) => ({
      memberId: offset + i,
      nickname: `회원${offset + i}`,
      bio: null,
      profileImageUrl: null,
      createdAt: iso(BASE_TIME - i * 86_400_000),
    }))
  const followers = relation(counts.followers, 100)
  const followings = relation(counts.followings, 200)

  // 공개 프로필 회원 목록. joinedAt은 KST 가입 날짜(YYYY-MM-DD) — 회원 7은 M-1 createdAt과 같은 날짜.
  const members = new Map()
  const addMember = (memberId, nickname, extra = {}) =>
    members.set(memberId, {
      memberId,
      nickname,
      bio: null,
      profileImageUrl: null,
      joinedAt: '2026-11-20',
      withdrawn: false,
      ...extra,
    })
  addMember(PROFILE_MEMBER_ID, '농부김씨')
  addMember(QUIET_MEMBER_ID, '초보농부', { bio: '배추와 무를 키우고 있어요.', joinedAt: '2026-11-21' })
  addMember(WITHDRAWN_MEMBER_ID, '탈퇴 회원', { withdrawn: true })
  for (const m of [...followers, ...followings]) {
    if (!members.has(m.memberId)) addMember(m.memberId, m.nickname, { joinedAt: '2026-11-01' })
  }
  // 팔로우 관계 (from이 to를 팔로우). 회원 7의 followers/followings 목록과 같은 관계에서 만든다.
  const follows = [
    ...followers.map((m) => ({ from: m.memberId, to: PROFILE_MEMBER_ID, createdAt: m.createdAt })),
    ...followings.map((m) => ({ from: PROFILE_MEMBER_ID, to: m.memberId, createdAt: m.createdAt })),
  ]

  return { posts, comments, notifications, followers, followings, members, follows }
}

// BE CursorCodec과 같은 모양의 불투명 커서 (base64url, 패딩 없음). 클라이언트는 내부를 해석하지 않는다.
function encodeCursor(listType, scope, index) {
  const raw = ['v1', listType, scope ?? '', index].join('|')
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function decodeCursor(cursor, listType, scope) {
  try {
    const b64 = cursor.replace(/-/g, '+').replace(/_/g, '/')
    const [version, type, s, index] = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)).split('|')
    const n = Number(index)
    if (version !== 'v1' || type !== listType || s !== (scope ?? '') || !Number.isInteger(n) || n < 1) return null
    return n
  } catch {
    return null
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
function problem(code, instance, errors) {
  const [status, title, detail] = PROBLEMS[code]
  const body = { type: 'about:blank', title, status, detail, instance, code }
  if (errors?.length) body.errors = errors
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

function parseSize(query, errors) {
  const raw = query.get('size')
  if (raw === null) return 20
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 100) errors.push({ field: 'size', message: 'size는 1~100이어야 합니다.' })
  return n
}

function pageOf(list, query, instance) {
  const errors = []
  const rawPage = query.get('page')
  const page = rawPage === null ? 1 : Number(rawPage)
  if (!Number.isInteger(page) || page < 1) errors.push({ field: 'page', message: 'page는 1 이상이어야 합니다.' })
  const size = parseSize(query, errors)
  if (errors.length) return problem('INVALID_INPUT', instance, errors)
  const start = (page - 1) * size
  return json(200, {
    content: list.slice(start, start + size),
    page,
    size,
    totalElements: list.length,
    totalPages: Math.ceil(list.length / size),
  })
}

function cursorOf(list, query, instance, listType, scope) {
  const errors = []
  const size = parseSize(query, errors)
  if (errors.length) return problem('INVALID_INPUT', instance, errors)
  const cursor = query.get('cursor')
  let start = 0
  // 명세 v2 §0: 생략·빈 값·공백만 있는 값은 첫 페이지. 그 밖의 값은 정규화하지 않고 불투명 커서로 해석한다.
  if (cursor !== null && cursor.trim() !== '') {
    const index = decodeCursor(cursor, listType, scope)
    if (index === null) return problem('INVALID_CURSOR', instance)
    start = index
  }
  const content = list.slice(start, start + size)
  const end = start + content.length
  return json(200, { content, nextCursor: end < list.length ? encodeCursor(listType, scope, end) : null })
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
 * @param {{ basePath?: string, delayMs?: number, counts?: Partial<typeof DEFAULT_COUNTS>, log?: any[],
 *   viewerMemberId?: number | null }} [options]
 */
export function createMockApiServer(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const delayMs = options.delayMs ?? 0
  const data = buildData({ ...DEFAULT_COUNTS, ...options.counts })

  function activeMember(memberId) {
    const found = data.members.get(memberId)
    return found && !found.withdrawn ? found : null
  }

  let viewerMemberId = null
  /**
   * 개발·테스트 전용 mock viewer 설정. null이면 게스트. 실제 인증과 무관하다.
   * 존재하지 않거나 탈퇴한 회원은 viewer로 둘 수 없다 (잘못된 시험 조건을 조용히 받아들이지 않도록 예외).
   * @param {number | null} memberId
   */
  function setViewer(memberId) {
    if (memberId !== null && !activeMember(memberId)) {
      throw new Error(`mock viewer는 활성 mock 회원이어야 합니다: ${memberId}`)
    }
    viewerMemberId = memberId
  }
  setViewer(options.viewerMemberId ?? null)

  const postsBy = (memberId) =>
    data.posts
      .filter((p) => p.author.memberId === memberId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.postId - a.postId)
  const follows = (from, to) => data.follows.some((f) => f.from === from && f.to === to)
  // 게스트는 false, 본인은 자기 자신을 팔로우할 수 없으므로(CANNOT_FOLLOW_SELF) false.
  const viewerFlags = (memberId) => {
    const isMe = viewerMemberId !== null && viewerMemberId === memberId
    return { isMe, isFollowing: viewerMemberId !== null && !isMe && follows(viewerMemberId, memberId) }
  }

  /** M-1·M-7 공통 집계 (15 D32). */
  function statsOf(memberId) {
    const posts = postsBy(memberId)
    return {
      postCount: posts.length,
      receivedLikeCount: posts.reduce((total, post) => total + post.likeCount, 0),
      followingCount: data.follows.filter((f) => f.from === memberId).length,
      followerCount: data.follows.filter((f) => f.to === memberId).length,
    }
  }

  function publicProfile(memberId) {
    const { nickname, bio, profileImageUrl, joinedAt } = activeMember(memberId)
    return { memberId, nickname, bio, profileImageUrl, ...statsOf(memberId), joinedAt, ...viewerFlags(memberId) }
  }

  // 모든 회원의 M-10/M-11: 관계 그래프에서 만든 목록. isFollowing·isMe는 항목마다 현재 mock viewer 기준으로 계산한다
  // (게스트는 둘 다 false, API v2 §0). 회원 7의 목록 순서·건수는 기존과 같다(작성일 내림차순, 같으면 ID 내림차순).
  function relationList(memberId, kind) {
    const edges =
      kind === 'followers'
        ? data.follows.filter((f) => f.to === memberId).map((f) => ({ id: f.from, createdAt: f.createdAt }))
        : data.follows.filter((f) => f.from === memberId).map((f) => ({ id: f.to, createdAt: f.createdAt }))
    return edges
      .filter((e) => activeMember(e.id))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id - a.id)
      .map(({ id, createdAt }) => {
        const { nickname, bio, profileImageUrl } = activeMember(id)
        const { isMe, isFollowing } = viewerFlags(id)
        return { memberId: id, nickname, bio, profileImageUrl, isFollowing, isMe, createdAt }
      })
  }
  /** @type {{ method: string, path: string, query: Record<string,string>, status: number|string }[]} */
  const log = options.log ?? [] // 화면에서는 reactive 배열을 넘겨 요청 기록을 바로 표시한다
  const failures = []

  /**
   * 다음 요청(들)을 실패시킨다.
   * @param {{ method?: string, path: string | RegExp, times?: number,
   *   code?: keyof typeof PROBLEMS, kind?: 'problem'|'network'|'html'|'invalid-json'|'no-code' }} rule
   */
  function failNext(rule) {
    failures.push({ method: 'GET', times: 1, kind: 'problem', ...rule })
  }
  function clearFailures() {
    failures.length = 0
  }

  function takeFailure(method, path) {
    const index = failures.findIndex(
      (f) =>
        f.method === method &&
        f.times > 0 &&
        (f.path instanceof RegExp ? f.path.test(path) : f.path === path),
    )
    if (index === -1) return null
    const rule = failures[index]
    rule.times -= 1
    if (rule.times <= 0) failures.splice(index, 1)
    return rule
  }

  function failureResponse(rule, instance) {
    switch (rule.kind) {
      case 'network':
        throw new TypeError('Failed to fetch (mock network error)')
      case 'html':
        return new Response('<html><body>502 Bad Gateway (mock proxy)</body></html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        })
      case 'invalid-json':
        return new Response('{"status":500, "code": "INTERNAL_', {
          status: 500,
          headers: { 'Content-Type': 'application/problem+json' },
        })
      case 'no-code':
        return new Response(JSON.stringify({ type: 'about:blank', title: 'Service Unavailable', status: 503 }), {
          status: 503,
          headers: { 'Content-Type': 'application/problem+json' },
        })
      default:
        return problem(rule.code ?? 'INTERNAL_ERROR', instance)
    }
  }

  function route(method, path, query, instance) {
    let m
    if (method === 'GET' && path === '/posts') return pageOf(data.posts, query, instance)
    if (method === 'GET' && (m = path.match(/^\/posts\/(\d+)$/))) {
      const post = Number(m[1]) === POST_WITH_COMMENTS ? data.posts.find((p) => p.postId === 1000) : null
      return post ? json(200, { ...post, postId: POST_WITH_COMMENTS }) : problem('POST_NOT_FOUND', instance)
    }
    if (method === 'GET' && (m = path.match(/^\/posts\/(\d+)\/comments$/))) {
      if (Number(m[1]) !== POST_WITH_COMMENTS) return problem('POST_NOT_FOUND', instance)
      return pageOf(data.comments, query, instance)
    }
    if (method === 'GET' && path === '/notifications') {
      return cursorOf(data.notifications, query, instance, 'notifications', null)
    }
    if (method === 'POST' && path === '/notifications/read-all') {
      for (const n of data.notifications) n.read = true
      return new Response(null, { status: 204 })
    }
    if (method === 'GET' && path === '/members/me') {
      return json(200, {
        memberId: PROFILE_MEMBER_ID,
        nickname: '농부김씨',
        bio: null,
        profileImageUrl: null,
        ...statsOf(PROFILE_MEMBER_ID),
        email: 'farmer@example.com',
        socialProviders: [],
        hasPassword: true,
        role: 'USER',
        createdAt: '2026-11-20T14:30:00+09:00',
      })
    }
    if (method === 'GET' && (m = path.match(/^\/members\/(\d+)$/))) {
      const memberId = Number(m[1])
      return activeMember(memberId) ? json(200, publicProfile(memberId)) : problem('MEMBER_NOT_FOUND', instance)
    }
    if (method === 'GET' && (m = path.match(/^\/members\/(\d+)\/posts$/))) {
      const memberId = Number(m[1])
      // 미존재·탈퇴 회원 확인을 page/size 검증보다 먼저 한다 (오류 우선순위는 명세 미확정, 이 mock의 가정).
      if (!activeMember(memberId)) return problem('MEMBER_NOT_FOUND', instance)
      return pageOf(postsBy(memberId), query, instance)
    }
    if (method === 'GET' && (m = path.match(/^\/members\/(\d+)\/(followers|followings)$/))) {
      const memberId = Number(m[1])
      if (!activeMember(memberId)) return problem('MEMBER_NOT_FOUND', instance)
      const list = relationList(memberId, m[2])
      return cursorOf(list, query, instance, m[2], m[1])
    }
    return problem('RESOURCE_NOT_FOUND', instance)
  }

  /** fetch 호환 함수 */
  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    log.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), status: 'pending' })
    const entry = log[log.length - 1] // reactive 배열이면 proxy를 통해 갱신해야 화면에 반영된다
    try {
      await wait(delayMs, init.signal)
      if (!url.pathname.startsWith(basePath + '/')) {
        entry.status = 404
        return problem('RESOURCE_NOT_FOUND', url.pathname)
      }
      const path = url.pathname.slice(basePath.length)
      const rule = takeFailure(method, path)
      const response = rule ? failureResponse(rule, url.pathname) : route(method, path, url.searchParams, url.pathname)
      entry.status = response.status
      return response
    } catch (error) {
      entry.status = error?.name === 'AbortError' ? 'aborted' : 'network-error'
      throw error
    }
  }

  return {
    marker: MOCK_API_MARKER,
    basePath,
    fetch: mockFetch,
    log,
    failNext,
    clearFailures,
    data,
    setViewer,
    get viewerMemberId() {
      return viewerMemberId
    },
  }
}
