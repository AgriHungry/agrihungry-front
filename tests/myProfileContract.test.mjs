import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMockApiServer } from '../src/mocks/api/mockApiServer.js'

test('M-1 mock은 API v2 프로필 필드와 목록에 맞는 네 통계를 반환한다', async () => {
  const server = createMockApiServer({ counts: { posts: 3, followers: 2, followings: 1 } })
  const response = await server.fetch('/api/v1/members/me')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    memberId: 7,
    nickname: '농부김씨',
    bio: null,
    profileImageUrl: null,
    postCount: 3,
    receivedLikeCount: 3,
    followingCount: 1,
    followerCount: 2,
    email: 'farmer@example.com',
    socialProviders: [],
    hasPassword: true,
    role: 'USER',
    createdAt: '2026-11-20T14:30:00+09:00',
  })
})
