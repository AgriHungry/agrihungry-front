// SCRUM-38: 프로필·팔로우 API 호출 형식(BE origin/dev 424d449), 입력·응답 검사, 팔로우 상태, 목록 경계.
// mock은 개발용 가짜 서버다. 실제 BE 연결·권한 검증이 아니다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { effectScope } from 'vue'
import { ApiError } from '../src/api/ApiError.js'
import { describeApiError } from '../src/api/errorPresentation.js'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { useCursorList } from '../src/composables/useCursorList.js'
import { usePageList } from '../src/composables/usePageList.js'
import { useProfile } from '../src/composables/useProfile.js'
import { createProfileApi } from '../src/features/profile/profileApi.js'
import {
  MY_TABS,
  PUBLIC_TABS,
  buildProfilePatch,
  changeFollow,
  parseProfileQuery,
  toProfileQuery,
  validateProfilePatch,
} from '../src/features/profile/profileContract.js'
import { createProfileScreenMockServer } from '../src/mocks/profile/profileScreenMockServer.js'

const ME = { memberId: 100, nickname: '목업농부', email: 'me@example.com' }

function setup() {
  const server = createProfileScreenMockServer({
    authenticate: async (header) => (header === 'Bearer ok' ? { me: ME } : { problem: 'AUTH_UNAUTHORIZED' }),
  })
  const apiWith = (headers) => createProfileApi(createHttpClient({ env: mockEnv(server.fetch), headers }))
  return { server, me: apiWith({ Authorization: 'Bearer ok' }), guest: apiWith(), bad: apiWith({ Authorization: 'Bearer x' }) }
}

/** 요청만 기록하고 정해진 응답을 돌려주는 client */
function recording(responses) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ method: init.method, url, body: init.body })
    const [status, body] = responses.shift()
    return new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': status < 400 ? 'application/json' : 'application/problem+json' },
    })
  }
  return { calls, api: createProfileApi(createHttpClient({ env: mockEnv(fetch) })) }
}

const emptyPage = { content: [], page: 2, size: 20, totalElements: 0, totalPages: 0 }
const emptyCursor = { content: [], nextCursor: null }
const rejectsWith = (status, code) => (error) => error.status === status && error.code === code

describe('SCRUM-38 요청 형식', () => {
  it('작성글·좋아요한 글은 기본 size=10, 팔로우 목록은 기본 size=20 (SCRUM-170)', async () => {
    const { calls, api } = recording([
      [200, emptyPage],
      [200, emptyPage],
      [200, emptyCursor],
      [200, emptyCursor],
    ])
    await api.listMemberPosts(5)
    await api.listLikedPosts()
    await api.listFollowers(5)
    await api.listFollowings(5)
    assert.deepEqual(
      calls.map((c) => c.url),
      [
        '/api/v1/members/5/posts?page=1&size=10',
        '/api/v1/members/me/liked-posts?page=1&size=10',
        '/api/v1/members/5/followers?size=20',
        '/api/v1/members/5/followings?size=20',
      ],
    )
  })

  it('작성글·좋아요한 글은 page/size, 팔로우 목록은 cursor/size, 좋아요 경로는 me 고정', async () => {
    const { calls, api } = recording([
      [200, emptyPage],
      [200, emptyPage],
      [200, emptyCursor],
      [200, emptyCursor],
      [201, { memberId: 5, isFollowing: true, followerCount: 1 }],
      [204, null],
    ])
    await api.listMemberPosts(5, { page: 2, size: 20 })
    await api.listLikedPosts({ page: 2, size: 20 })
    await api.listFollowers(5, { size: 20 })
    await api.listFollowings(5, { cursor: 'a+b/=', size: 20 })
    await api.follow(5)
    await api.unfollow(5)
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        'GET /api/v1/members/5/posts?page=2&size=20',
        'GET /api/v1/members/me/liked-posts?page=2&size=20',
        'GET /api/v1/members/5/followers?size=20',
        'GET /api/v1/members/5/followings?cursor=a%2Bb%2F%3D&size=20',
        'POST /api/v1/members/5/followers',
        'DELETE /api/v1/members/5/followers',
      ],
    )
    assert.equal(calls[4].body, undefined)
  })

  it('계약과 다른 응답은 parse 오류, 잘못된 memberId는 요청하지 않는다', async () => {
    const { calls, api } = recording([
      [200, { memberId: 5, nickname: 'a' }],
      [200, { content: [{ memberId: 1 }], nextCursor: null }],
      [200, emptyCursor],
    ])
    await assert.rejects(api.getMember(5), { kind: 'parse' })
    await assert.rejects(api.listFollowers(5), { kind: 'parse' })
    await assert.rejects(api.listLikedPosts(), { kind: 'parse' })
    await assert.rejects(api.getMember(0), TypeError)
    assert.equal(calls.length, 3)
  })
})

describe('SCRUM-38 화면 규칙', () => {
  it('좋아요한 글 탭은 본인 화면에만 있고, 공개 화면 query의 liked는 작성글이 된다', () => {
    assert.ok(MY_TABS.includes('liked'))
    assert.ok(!PUBLIC_TABS.includes('liked'))
    assert.deepEqual(parseProfileQuery({ tab: 'liked', page: '3' }, PUBLIC_TABS), { tab: 'posts', page: 3 })
    assert.deepEqual(parseProfileQuery({ tab: 'liked', page: '0' }, MY_TABS), { tab: 'liked', page: 1 })
    assert.deepEqual(toProfileQuery('posts'), {})
    assert.deepEqual(toProfileQuery('liked', 2), { tab: 'liked', page: '2' })
  })

  it('M-2는 바뀐 필드만 보내고 비운 자기소개는 null, 보내는 필드만 검사한다', () => {
    const original = { nickname: '농부', bio: '소개' }
    assert.deepEqual(buildProfilePatch(original, { nickname: '농부', bio: '소개' }), {})
    assert.deepEqual(buildProfilePatch(original, { nickname: '농부', bio: '' }), { bio: null })
    assert.deepEqual(buildProfilePatch({ nickname: '농부', bio: null }, { nickname: '새농부', bio: '' }), {
      nickname: '새농부',
    })
    assert.deepEqual(validateProfilePatch({ bio: null }), {})
    assert.deepEqual(validateProfilePatch({ bio: '🌱'.repeat(255) }), {})
    assert.ok(validateProfilePatch({ bio: '🌱'.repeat(256) }).bio)
    assert.ok(validateProfilePatch({ bio: '\ud800' }).bio)
    assert.ok(validateProfilePatch({ nickname: 'a' }).nickname)
  })

  it('이미 바뀐 팔로우 상태는 서버에 맞추고, 그 밖의 오류는 그대로 던진다', async () => {
    const failing = (status, code) => {
      const fail = async () => {
        throw new ApiError({ kind: 'http', status, code })
      }
      return { follow: fail, unfollow: fail }
    }
    assert.equal((await changeFollow(failing(409, 'ALREADY_FOLLOWING'), 5, true)).isFollowing, true)
    assert.equal((await changeFollow(failing(404, 'NOT_FOLLOWING'), 5, false)).isFollowing, false)
    for (const [status, code] of [
      [404, 'MEMBER_NOT_FOUND'],
      [401, 'AUTH_UNAUTHORIZED'],
      [503, 'AUTH_STATE_UNAVAILABLE'],
      [400, 'CANNOT_FOLLOW_SELF'],
    ]) {
      await assert.rejects(changeFollow(failing(status, code), 5, true), rejectsWith(status, code))
      await assert.rejects(changeFollow(failing(status, code), 5, false), rejectsWith(status, code))
    }
  })
})

describe('SCRUM-38 useProfile', () => {
  const run = (fetcher) => effectScope().run(() => useProfile(fetcher))
  const httpError = (status) => new ApiError({ kind: 'http', status })

  it('refresh 503은 보이던 값을 유지하고, 401·404는 값을 지운다', async () => {
    for (const [status, kept] of [
      [503, true],
      [401, false],
      [404, false],
    ]) {
      const results = [() => ({ memberId: 1 }), () => Promise.reject(httpError(status))]
      const state = run(async () => results.shift()())
      await state.load()
      await state.refresh()
      assert.equal(state.status.value, kept ? 'success' : 'error', String(status))
      assert.equal(state.profile.value !== null, kept)
      assert.equal(state.refreshError.value !== null, kept)
    }
  })

  it('저장 응답으로 바꾼 뒤에 도착한 이전 조회는 버린다', async () => {
    let release
    const state = run(() => new Promise((resolve) => (release = resolve)))
    const pending = state.load()
    state.replace({ nickname: 'new' })
    release({ nickname: 'old' })
    await pending
    assert.equal(state.profile.value.nickname, 'new')
  })
})

describe('SCRUM-38 mock 연동 흐름', () => {
  it('게스트: 공개 조회는 되고 본인 전용·팔로우 쓰기는 401, 공개 응답에 이메일이 없다', async () => {
    const { guest, bad } = setup()
    const profile = await guest.getMember(7)
    assert.equal(profile.isFollowing, false)
    assert.equal('email' in profile, false)
    for (const call of [() => guest.getMe(), () => guest.listLikedPosts(), () => guest.follow(7)]) {
      await assert.rejects(call(), rejectsWith(401, 'AUTH_UNAUTHORIZED'))
    }
    // 선택 인증: 받아들여지지 않은 토큰은 게스트로 낮추지 않는다. M-8은 Authorization을 읽지 않는다.
    await assert.rejects(bad.getMember(7), rejectsWith(401, 'AUTH_UNAUTHORIZED'))
    await assert.rejects(bad.listFollowers(7), rejectsWith(401, 'AUTH_UNAUTHORIZED'))
    assert.equal((await bad.listMemberPosts(7)).totalElements, 45)
    await assert.rejects(guest.getMember(9), rejectsWith(404, 'MEMBER_NOT_FOUND'))
    await assert.rejects(guest.listMemberPosts(9), rejectsWith(404, 'MEMBER_NOT_FOUND'))
  })

  it('팔로우·해제가 M-7·M-1·팔로워 목록에 반영된다', async () => {
    const { me, guest } = setup()
    const before = await me.getMe()
    const target = await me.getMember(5)
    assert.equal(target.isFollowing, false)

    const result = await me.follow(5)
    assert.equal(result.followerCount, target.followerCount + 1)
    assert.equal((await me.getMember(5)).isFollowing, true)
    assert.equal((await guest.getMember(5)).isFollowing, false)
    assert.equal((await me.getMe()).followingCount, before.followingCount + 1)
    assert.ok((await me.listFollowers(5)).content.some((m) => m.memberId === ME.memberId && m.isMe))
    await assert.rejects(me.follow(5), rejectsWith(409, 'ALREADY_FOLLOWING'))

    await me.unfollow(5)
    assert.equal((await me.getMember(5)).followerCount, target.followerCount)
    await assert.rejects(me.unfollow(5), rejectsWith(404, 'NOT_FOLLOWING'))
    await assert.rejects(me.follow(ME.memberId), rejectsWith(400, 'CANNOT_FOLLOW_SELF'))
  })

  it('표본 회원과 ID가 겹치는 로그인 계정은 자기 닉네임·관계로 보인다', async () => {
    const { me } = setup()
    const mine = await me.getMe()
    assert.equal(mine.nickname, ME.nickname)
    assert.equal(mine.followingCount, 1)
    assert.equal(mine.followerCount, 1)
  })

  it('M-2 저장과 닉네임 중복', async () => {
    const { me } = setup()
    const saved = await me.updateMe({ nickname: '새농부', bio: '소개' })
    assert.equal(saved.nickname, '새농부')
    assert.equal(saved.email, ME.email)
    assert.equal((await me.updateMe({ bio: null })).bio, null)
    await assert.rejects(me.updateMe({ nickname: '초보농부' }), rejectsWith(409, 'NICKNAME_DUPLICATED'))
    assert.equal(describeApiError(await me.updateMe({ nickname: '초보농부' }).catch((e) => e)).kind, 'conflict')
  })

  it('번호 목록 경계: 첫·마지막·범위 밖 페이지', async () => {
    const { me } = setup()
    const pager = effectScope().run(() => usePageList((p) => me.listLikedPosts(p), { immediate: false }))
    await pager.goTo(1)
    assert.equal(pager.data.value.content.length, 20)
    assert.equal(pager.nav.value.canPrev, false)
    await pager.last()
    assert.equal(pager.data.value.content.length, 5)
    assert.equal(pager.nav.value.canNext, false)
    await pager.goTo(9)
    assert.equal(pager.status.value, 'empty')
    assert.equal(pager.nav.value.prevPage, 2)
  })

  it('내 팔로잉에서 해제한 항목을 지우면 남은 항목·커서는 유지되고, 비면 다음 페이지 또는 empty', async () => {
    const pages = [
      { content: [{ memberId: 1 }, { memberId: 2 }], nextCursor: 'c1' },
      { content: [{ memberId: 3 }], nextCursor: null },
    ]
    const cursors = []
    const list = effectScope().run(() =>
      useCursorList(async ({ cursor }) => (cursors.push(cursor), pages[cursors.length - 1]), { immediate: false }),
    )
    const drop = (id) => list.remove((m) => m.memberId === id)
    await list.reload()
    drop(1)
    assert.deepEqual(list.items.value.map((m) => m.memberId), [2])
    assert.equal(list.nextCursor.value, 'c1')
    assert.equal(cursors.length, 1)
    drop(2) // 보이는 항목이 없어지면 다음 페이지를 받는다
    await list.loadMore()
    assert.deepEqual(cursors, [undefined, 'c1'])
    assert.equal(list.status.value, 'success')
    drop(3)
    assert.equal(list.status.value, 'empty')
  })

  it('항목을 지운 뒤 받은 마지막 페이지도 비어 있으면 empty', async () => {
    const pages = [
      { content: [{ memberId: 1 }], nextCursor: 'c1' },
      { content: [], nextCursor: null },
    ]
    const list = effectScope().run(() => useCursorList(async () => pages.shift(), { immediate: false }))
    await list.reload()
    list.remove(() => true)
    await list.loadMore()
    assert.equal(list.status.value, 'empty')
  })

  it('커서 목록 경계: 중복 없이 끝까지, 위조 커서는 400', async () => {
    const { me } = setup()
    const list = effectScope().run(() =>
      useCursorList((p) => me.listFollowers(7, p), { size: 5, getKey: (m) => m.memberId, immediate: false }),
    )
    await list.reload()
    while (list.nextCursor.value !== null) await list.loadMore()
    const ids = list.items.value.map((m) => m.memberId)
    assert.equal(new Set(ids).size, ids.length)
    assert.equal(ids.length, (await me.getMember(7)).followerCount)
    await assert.rejects(me.listFollowers(7, { cursor: 'forged' }), rejectsWith(400, 'INVALID_CURSOR'))
  })
})
