import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createProfileImageApi } from '../src/features/images/imageContract.js'
import { createProfileApi } from '../src/features/profile/profileApi.js'
import { createProfileImageMockServer } from '../src/mocks/profile/profileImageMockServer.js'
import { createProfileScreenMockServer } from '../src/mocks/profile/profileScreenMockServer.js'
import { sharedProfileImages } from '../src/mocks/profile/sharedProfileImages.js'

/**
 * SCRUM-90 2/2 검토 반영: 개발 mock에서 프로필 화면 mock(M-1)과 이미지 mock(M-3·M-4)이 같은 회원 이미지 상태를 본다.
 * (사용자 저장소가 M-1을 프로필 화면 소스에서 받으므로, 이미지를 올린 뒤 새로 고친 M-1이 사진을 잃지 않아야 한다.)
 */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const ME = { memberId: 100, nickname: '목업농부', email: 'me@example.com', profileImageUrl: null }

function setup(images) {
  const authenticate = async (h) => (h === 'Bearer ok' ? { me: ME } : { problem: 'AUTH_UNAUTHORIZED' })
  let n = 0
  const imageServer = createProfileImageMockServer({
    authenticate,
    images,
    createObjectURL: () => `blob:profile/${(n += 1)}`,
    revokeObjectURL: () => {},
  })
  const screenServer = createProfileScreenMockServer({ authenticate, images })
  const headers = { Authorization: 'Bearer ok' }
  return {
    imageApi: createProfileImageApi(createHttpClient({ env: mockEnv(imageServer.fetch), headers })),
    screenApi: createProfileApi(createHttpClient({ env: mockEnv(screenServer.fetch), headers })),
  }
}

describe('개발 mock: 프로필 화면 mock과 이미지 mock이 같은 이미지 상태를 본다', () => {
  it('사진을 올린 뒤 프로필 화면 소스의 M-1이 올린 사진을 돌려주고, 바꾸면 따라가고, 삭제하면 null이다', async () => {
    const { imageApi, screenApi } = setup(new Map())
    assert.equal((await screenApi.getMe()).profileImageUrl, null)
    const up = await imageApi.replace(new File([new Uint8Array(PNG)], 'a.png', { type: 'image/png' }))
    assert.equal(up.profileImageUrl, 'blob:profile/1')
    assert.equal((await screenApi.getMe()).profileImageUrl, 'blob:profile/1')
    const again = await imageApi.replace(new File([new Uint8Array(PNG)], 'b.png', { type: 'image/png' }))
    assert.equal((await screenApi.getMe()).profileImageUrl, again.profileImageUrl)
    await imageApi.remove()
    assert.equal((await screenApi.getMe()).profileImageUrl, null, '삭제 뒤에도 같다')
    assert.equal((await screenApi.getMe()).nickname, ME.nickname, '다른 필드는 화면 mock 그대로')
  })

  it('표를 나눠 쓰지 않는 경우(기존 단독 사용)는 화면 mock이 이미지 mock의 상태를 읽지 않는다', async () => {
    const { imageApi, screenApi } = setup(undefined)
    await imageApi.replace(new File([new Uint8Array(PNG)], 'a.png', { type: 'image/png' }))
    assert.equal((await screenApi.getMe()).profileImageUrl, null)
  })

  it('앱의 두 mock 소스는 같은 공유 표를 꽂는다', () => {
    for (const file of ['mockProfileSource.js', 'mockProfileScreenSource.js']) {
      assert.match(readFileSync(new URL(`../src/mocks/profile/${file}`, import.meta.url), 'utf8'), /images: sharedProfileImages/, file)
    }
    assert.ok(sharedProfileImages instanceof Map)
  })
})
