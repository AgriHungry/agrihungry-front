/**
 * 개발·테스트 전용 프로필·팔로우 mock (SCRUM-38). 운영 번들에는 포함되지 않는다 (check:build의 AGRIHUNGRY_DEV_MOCK 표식).
 * 읽기(M-7·M-8·M-10·M-11)는 SCRUM-60 mockApiServer의 데이터·커서를 그대로 쓰고, 그 위에 인증과
 * M-1·M-2·M-9·M-12·M-13을 더한다 (BE ProfileController·FollowController 기준).
 *
 * 인증: options.authenticate(authorization, signal) → { me: { memberId, nickname, email, ... } } | { problem }.
 * mock 가정: 좋아요한 글은 표본 게시글 앞 25건 고정. 저장은 탭 메모리뿐.
 */
import { createMockApiServer } from '../api/mockApiServer.js'

export const MOCK_PROFILE_SCREEN_MARKER = 'AGRIHUNGRY_DEV_MOCK_PROFILE_SCREENS'
const LIKED_COUNT = 25

const PROBLEMS = {
  AUTH_UNAUTHORIZED: 401,
  AUTH_TOKEN_EXPIRED: 401,
  AUTH_STATE_UNAVAILABLE: 503,
  INVALID_INPUT: 400,
  CANNOT_FOLLOW_SELF: 400,
  MEMBER_NOT_FOUND: 404,
  NOT_FOLLOWING: 404,
  NICKNAME_DUPLICATED: 409,
  ALREADY_FOLLOWING: 409,
}

function problem(code, instance, errors) {
  const status = PROBLEMS[code]
  const body = { type: 'about:blank', title: code, status, detail: `mock-internal: ${code}`, instance, code }
  if (errors) body.errors = errors
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } })
}
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const noContent = () => new Response(null, { status: 204 })

export function createProfileScreenMockServer(options = {}) {
  const inner = createMockApiServer({ basePath: options.basePath, counts: options.counts })
  const { basePath, data } = inner
  const authenticate = options.authenticate ?? (async () => ({ problem: 'AUTH_UNAUTHORIZED' }))
  const log = options.log ?? []
  const accounts = new Map() // memberId → M-1의 본인 전용 값
  // 프로필 이미지 mock(M-3·M-4)과 나눠 쓰는 memberId → profileImageUrl 표. 있으면 M-1의 profileImageUrl이 이 표를 따른다(같은 회원 상태).
  const images = options.images ?? null

  /** 인증 mock의 회원을 이 mock 데이터에 처음 한 번 추가한다. 표본 팔로우 관계도 함께 만든다. */
  function ensureMember(me) {
    if (accounts.has(me.memberId)) {
      // 구독 mock의 등급(tier)은 요청마다 바뀔 수 있다.
      if (me.tier) accounts.get(me.memberId).tier = me.tier
      return
    }
    accounts.set(me.memberId, {
      email: me.email ?? 'mock@example.com',
      socialProviders: me.socialProviders ?? [],
      hasPassword: me.hasPassword ?? true,
      role: me.role ?? 'USER',
      createdAt: me.createdAt ?? '2026-11-20T14:30:00+09:00',
      ...(me.tier ? { tier: me.tier } : {}),
    })
    if (me.memberId === 7) return
    // 인증 mock의 회원 ID(100부터)는 표본 회원과 겹칠 수 있다. 겹치면 그 표본 회원과 관계를 이 계정으로 대체한다.
    for (let i = data.follows.length - 1; i >= 0; i -= 1) {
      if (data.follows[i].from === me.memberId || data.follows[i].to === me.memberId) data.follows.splice(i, 1)
    }
    data.members.set(me.memberId, {
      memberId: me.memberId,
      nickname: me.nickname,
      bio: null,
      profileImageUrl: null,
      joinedAt: '2026-11-20',
      withdrawn: false,
    })
    const createdAt = '2026-11-19T00:00:00+09:00'
    data.follows.push({ from: me.memberId, to: 7, createdAt }, { from: 101, to: me.memberId, createdAt })
  }

  /** viewer 설정과 inner 호출이 다른 요청과 섞이지 않게 한 번에 하나씩 처리한다. */
  let queue = Promise.resolve()
  function readAs(viewerId, input, init) {
    const run = queue.then(() => {
      inner.setViewer(viewerId)
      return inner.fetch(input, init)
    })
    queue = run.catch(() => {})
    return run
  }

  async function myProfile(viewerId) {
    const response = await readAs(viewerId, `${basePath}/members/${viewerId}`, {})
    const { isMe, isFollowing, joinedAt, ...shared } = await response.json()
    const own = { ...shared, ...accounts.get(viewerId) }
    if (images?.has(viewerId)) own.profileImageUrl = images.get(viewerId)
    return own
  }

  async function update(memberId, body, instance) {
    const target = data.members.get(memberId)
    if ('nickname' in body) {
      if (!/^[가-힣A-Za-z0-9]{2,12}$/.test(body.nickname ?? '')) {
        return problem('INVALID_INPUT', instance, [{ field: 'nickname', message: 'nickname' }])
      }
      if ([...data.members.values()].some((m) => m.memberId !== memberId && m.nickname === body.nickname)) {
        return problem('NICKNAME_DUPLICATED', instance)
      }
    }
    if (typeof body.bio === 'string' && [...body.bio].length > 255) {
      return problem('INVALID_INPUT', instance, [{ field: 'bio', message: 'bio' }])
    }
    if ('nickname' in body) target.nickname = body.nickname
    if ('bio' in body) target.bio = body.bio
    return json(200, await myProfile(memberId))
  }

  function likedPosts(query) {
    const page = Number(query.get('page') ?? 1)
    const size = Number(query.get('size') ?? 20)
    const liked = data.posts.slice(0, LIKED_COUNT)
    return json(200, {
      content: liked.slice((page - 1) * size, page * size),
      page,
      size,
      totalElements: liked.length,
      totalPages: Math.ceil(liked.length / size),
    })
  }

  function writeFollow(method, viewerId, targetId, instance) {
    if (viewerId === targetId) return problem(method === 'POST' ? 'CANNOT_FOLLOW_SELF' : 'NOT_FOLLOWING', instance)
    const target = data.members.get(targetId)
    if (!target || target.withdrawn) return problem('MEMBER_NOT_FOUND', instance)
    const index = data.follows.findIndex((f) => f.from === viewerId && f.to === targetId)
    if (method === 'DELETE') {
      if (index === -1) return problem('NOT_FOLLOWING', instance)
      data.follows.splice(index, 1)
      return noContent()
    }
    if (index !== -1) return problem('ALREADY_FOLLOWING', instance)
    data.follows.push({ from: viewerId, to: targetId, createdAt: new Date().toISOString() })
    const followerCount = data.follows.filter((f) => f.to === targetId).length
    return json(201, { memberId: targetId, isFollowing: true, followerCount })
  }

  async function route(method, url, init) {
    const path = url.pathname.slice(basePath.length)
    const instance = url.pathname
    // M-8은 공개이며 Authorization을 읽지 않는다.
    if (method === 'GET' && /^\/members\/\d+\/posts$/.test(path)) {
      return readAs(null, `${url.pathname}${url.search}`, { signal: init.signal })
    }
    const authorization = new Headers(init.headers).get('Authorization')
    let viewerId = null
    if (authorization !== null) {
      const auth = await authenticate(authorization, init.signal)
      if (!auth?.me) return problem(PROBLEMS[auth?.problem] ? auth.problem : 'AUTH_UNAUTHORIZED', instance)
      ensureMember(auth.me)
      viewerId = auth.me.memberId
    }
    const own = path === '/members/me' || path === '/members/me/liked-posts'
    const write = (method === 'POST' || method === 'DELETE') && path.match(/^\/members\/(\d+)\/followers$/)
    if ((own || write) && viewerId === null) return problem('AUTH_UNAUTHORIZED', instance)
    if (write) return writeFollow(method, viewerId, Number(write[1]), instance)
    if (path === '/members/me') {
      if (method === 'PATCH') return update(viewerId, JSON.parse(init.body), instance)
      return json(200, await myProfile(viewerId))
    }
    if (path === '/members/me/liked-posts') return likedPosts(url.searchParams)
    return readAs(viewerId, `${url.pathname}${url.search}`, { method, signal: init.signal })
  }

  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    const entry = { method, path: url.pathname, query: Object.fromEntries(url.searchParams), status: 'pending' }
    log.push(entry)
    const response = await route(method, url, init)
    entry.status = response.status
    return response
  }

  return { marker: MOCK_PROFILE_SCREEN_MARKER, basePath, fetch: mockFetch, log, data }
}
