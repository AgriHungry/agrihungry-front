// SCRUM-35: 이미지 업로드 수명주기 (P-3·P-9·미리보기·P-4/P-5 imageIds, M-3·M-4).
// 앱과 같은 구성(createHttpClient + createAuthInterceptors / createPostApi)을 게시글·프로필 개발 mock 또는 BE 응답을 흉내 낸 가짜 fetch에 연결한다.
// 실제 BE·R2 호출은 아니다. BE 규칙 근거는 agrihungry-back-spring scrum-32 PostImageController·PostImageService·ImageUploadValidator.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createAttachmentManager } from '../src/features/images/attachmentManager.js'
import {
  IMAGE_MAX_BYTES,
  IMAGE_MESSAGES,
  createProfileImageApi,
  describeImageError,
  precheckImageFile,
} from '../src/features/images/imageContract.js'
import { createPostApi } from '../src/features/posts/postApi.js'
import { buildCreateBody, buildPatchBody } from '../src/features/posts/postContract.js'
import { MOCK_POST_MEMBERS, createPostMockServer } from '../src/mocks/post/postMockServer.js'
import { createProfileImageMockServer } from '../src/mocks/profile/profileImageMockServer.js'

const NOW = Date.parse('2026-12-02T10:00:00+09:00')
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]
const WEBP = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0)))
const file = (bytes, name, type = 'image/png') => new File([new Uint8Array(bytes)], name, { type })

const TOKENS = {
  'Bearer owner': { member: { memberId: MOCK_POST_MEMBERS.OWNER, role: 'USER' } },
  'Bearer other': { member: { memberId: MOCK_POST_MEMBERS.OTHER, role: 'USER' } },
}
const authenticate = async (authorization) => TOKENS[authorization] ?? { problem: 'AUTH_UNAUTHORIZED' }

/** 게시글 mock + 앱 클라이언트. fetch 호출을 기록한다. */
function setup({ token = 'owner' } = {}) {
  let clock = NOW
  const server = createPostMockServer({ authenticate, now: () => clock })
  const calls = []
  const recorded = async (input, init = {}) => {
    calls.push({ method: init.method, url: String(input), headers: new Headers(init.headers), body: init.body })
    return server.fetch(input, init)
  }
  const as = (t) => createPostApi(createHttpClient({ env: mockEnv(recorded), headers: t ? { Authorization: `Bearer ${t}` } : undefined }))
  const urls = { created: [], revoked: [] }
  let n = 0
  const manager = (api = as(token).images, options = {}) =>
    createAttachmentManager({
      api,
      createObjectURL: () => {
        const url = `blob:test/${(n += 1)}`
        urls.created.push(url)
        return url
      },
      revokeObjectURL: (url) => urls.revoked.push(url),
      ...options,
    })
  return { server, calls, as, api: as(token), manager, urls, advance: (ms) => (clock += ms) }
}

describe('공통 클라이언트 multipart·blob', () => {
  it('FormData 본문은 Content-Type을 붙이지 않고(boundary는 fetch가 정함) 그대로 전달, file 필드 1개', async () => {
    const seen = []
    const client = createHttpClient({
      baseUrl: '/api/v1',
      env: mockEnv(async (url, init) => {
        seen.push(init)
        return new Response(JSON.stringify({ imageId: 1, url: 'https://api.test/api/v1/post-images/1/preview', expiresAt: '2026-12-03T10:00:00+09:00' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    })
    await createPostApi(client).images.upload(file(PNG, 'a.png'))
    assert.equal(seen[0].method, 'POST')
    assert.ok(seen[0].body instanceof FormData)
    assert.equal(seen[0].headers.has('Content-Type'), false)
    assert.deepEqual([...seen[0].body.keys()], ['file'])
    // 실제 fetch 직렬화도 multipart/form-data; boundary=... 를 스스로 만든다
    const req = new Request('http://x.test/', { method: 'POST', body: seen[0].body })
    assert.match(req.headers.get('Content-Type'), /^multipart\/form-data; boundary=/)
  })

  it("responseType 'blob': 2xx는 Blob, 실패는 problem+json ApiError 그대로, Accept는 이미지 형식", async () => {
    let accept = null
    const client = createHttpClient({
      env: mockEnv(async (url, init) => {
        accept = init.headers.get('Accept')
        return url.endsWith('/1/preview')
          ? new Response(new Uint8Array(PNG), { status: 200, headers: { 'Content-Type': 'image/png' } })
          : new Response(JSON.stringify({ status: 404, code: 'IMAGE_NOT_FOUND', detail: 'server' }), {
              status: 404,
              headers: { 'Content-Type': 'application/problem+json' },
            })
      }),
    })
    const api = createPostApi(client).images
    const blob = await api.preview(1)
    assert.ok(blob instanceof Blob)
    assert.equal(blob.type, 'image/png')
    assert.match(accept, /image\/png/)
    await assert.rejects(api.preview(2), (e) => e.name === 'ApiError' && e.status === 404 && e.code === 'IMAGE_NOT_FOUND')
  })

  it('미리보기는 비어 있지 않은 JPEG·PNG·WebP만: SPA fallback HTML 200·빈 본문·형식 없음은 parse 오류, 형식 대소문자·매개변수 허용', async () => {
    const responses = {
      html: () => new Response('<!doctype html><div id="app"></div>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
      empty: () => new Response(new Uint8Array(0), { status: 200, headers: { 'Content-Type': 'image/png' } }),
      untyped: () => new Response(new Uint8Array(PNG), { status: 200 }),
      upper: () => new Response(new Uint8Array(WEBP), { status: 200, headers: { 'Content-Type': 'IMAGE/WebP; q=1' } }),
    }
    let next = 'html'
    const api = createPostApi(createHttpClient({ env: mockEnv(async () => responses[next]()) })).images
    for (const kind of ['html', 'empty', 'untyped']) {
      next = kind
      await assert.rejects(api.preview(1), (e) => e.name === 'ApiError' && e.kind === 'parse', kind)
    }
    next = 'upper'
    assert.equal((await api.preview(1)).size, WEBP.length)
  })

  it('미리보기도 인증 interceptor를 거친다: Bearer 부착, 만료 시 재발급 뒤 1회 재전송 (응답 url이 아니라 기본 경로 + imageId)', async () => {
    let token = 'old'
    const seen = []
    const session = {
      getAccessToken: () => token,
      refresh: async () => {
        token = 'new'
        return { ok: true }
      },
      handleUnauthorized: () => {},
    }
    const fetch = async (url, init) => {
      const auth = new Headers(init.headers).get('Authorization')
      seen.push([url, auth])
      if (auth === 'Bearer old') {
        return new Response(JSON.stringify({ status: 401, code: 'AUTH_TOKEN_EXPIRED' }), {
          status: 401,
          headers: { 'Content-Type': 'application/problem+json' },
        })
      }
      return new Response(new Uint8Array(JPEG), { status: 200, headers: { 'Content-Type': 'image/jpeg' } })
    }
    const client = createHttpClient({ baseUrl: '/api/v1', env: mockEnv(fetch), interceptors: createAuthInterceptors({ session }) })
    const blob = await createPostApi(client).images.preview(42)
    assert.equal(blob.type, 'image/jpeg')
    assert.deepEqual(seen, [
      ['/api/v1/post-images/42/preview', 'Bearer old'],
      ['/api/v1/post-images/42/preview', 'Bearer new'],
    ])
  })
})

describe('사전 검사와 서버 판단', () => {
  it('20,000,000바이트까지 허용, 1바이트 넘으면 안내, 빈 파일·선언 형식이 다른 파일은 미리 막음, 선언 형식 없음은 서버에 맡김', () => {
    assert.equal(precheckImageFile({ size: IMAGE_MAX_BYTES, type: 'image/jpeg' }), null)
    assert.equal(precheckImageFile({ size: IMAGE_MAX_BYTES + 1, type: 'image/jpeg' }), IMAGE_MESSAGES.tooLarge)
    assert.equal(precheckImageFile({ size: 0, type: 'image/png' }), IMAGE_MESSAGES.empty)
    assert.equal(precheckImageFile({ size: 10, type: 'image/heic' }), IMAGE_MESSAGES.invalid)
    assert.equal(precheckImageFile({ size: 10, type: '' }), null)
    assert.equal(precheckImageFile({ size: 10, type: 'IMAGE/WEBP' }), null)
  })

  it('서버 오류 코드 → 고정 문구 (서버 detail 미노출)', async () => {
    const { api, server } = setup()
    await assert.rejects(api.images.upload(file([1, 2, 3, 4], 'fake.png', 'image/png')), (e) => {
      assert.equal(e.code, 'INVALID_IMAGE')
      assert.equal(describeImageError(e), IMAGE_MESSAGES.invalid)
      return true
    })
    server.failNext({ method: 'POST', path: '/post-images', code: 'IMAGE_STORAGE_UNAVAILABLE' })
    await assert.rejects(api.images.upload(file(PNG, 'a.png')), (e) => {
      assert.equal(describeImageError(e), IMAGE_MESSAGES.storage)
      assert.ok(!describeImageError(e).includes('mock-internal'))
      return true
    })
  })

  it('서버가 최종 판단: 선언 형식은 PNG인데 바이트가 아니면 400, 선언 형식이 비어도 시그니처가 맞으면 201', async () => {
    const { manager } = setup()
    const m = manager()
    await m.add([file([0x41, 0x42, 0x43], 'note.png', 'image/png'), file(WEBP, 'noext', '')])
    assert.deepEqual(
      m.state.items.map((i) => [i.status, i.error]),
      [
        ['failed', IMAGE_MESSAGES.invalid],
        ['uploaded', null],
      ],
    )
  })

  it('20,000,000바이트 정확히는 서버도 받고, 넘으면 업로드 요청 없이 실패 표시', async () => {
    const { manager, calls } = setup()
    const m = manager()
    const big = new Uint8Array(IMAGE_MAX_BYTES)
    big.set(JPEG)
    const tooBig = new Uint8Array(IMAGE_MAX_BYTES + 1)
    tooBig.set(JPEG)
    await m.add([new File([big], 'max.jpg', { type: 'image/jpeg' }), new File([tooBig], 'over.jpg', { type: 'image/jpeg' })])
    assert.deepEqual(m.state.items.map((i) => i.status), ['uploaded', 'failed'])
    assert.equal(m.state.items[1].error, IMAGE_MESSAGES.tooLarge)
    assert.equal(calls.filter((c) => c.method === 'POST').length, 1)
  })
})

describe('첨부 관리 (순서·최대 5장·미리보기·취소)', () => {
  it('선택 순서 유지: 늦게 끝난 업로드도 자기 자리, imageIds는 화면 순서', async () => {
    const { api, manager } = setup()
    // 첫 파일의 업로드를 가장 늦게 끝낸다
    const delays = [30, 0, 10]
    let i = 0
    const slow = {
      ...api.images,
      upload: async (f, o) => {
        const d = delays[i++]
        await new Promise((r) => setTimeout(r, d))
        return api.images.upload(f, o)
      },
    }
    const m = manager(slow)
    await m.add([file(PNG, '1.png'), file(JPEG, '2.jpg', 'image/jpeg'), file(WEBP, '3.webp', 'image/webp')])
    assert.deepEqual(m.state.items.map((x) => x.name), ['1.png', '2.jpg', '3.webp'])
    const ids = m.imageIds()
    assert.equal(ids.length, 3)
    assert.ok(ids[0] > ids[1], '첫 파일은 가장 늦게 업로드되어 id가 크지만 첫 자리를 지킨다')
    assert.ok(m.move(m.state.items[2].key, -1))
    assert.deepEqual(m.state.items.map((x) => x.name), ['1.png', '3.webp', '2.jpg'])
    assert.equal(m.move(m.state.items[0].key, -1), false)
  })

  it('최대 5장: 넘는 파일은 올리지 않고 안내, 실패 항목은 자리를 차지하지 않음', async () => {
    const { manager, calls } = setup()
    const m = manager()
    await m.add([file([], 'empty.png'), ...Array.from({ length: 7 }, (_, k) => file(PNG, `${k}.png`))])
    assert.equal(m.state.items.filter((x) => x.status === 'uploaded').length, 5)
    assert.equal(m.state.items.filter((x) => x.status === 'failed').length, 1)
    assert.match(m.state.notice, /최대 5장/)
    assert.match(m.state.notice, /2개 파일/)
    assert.equal(m.remaining(), 0)
    assert.equal(calls.filter((c) => c.method === 'POST').length, 5)
  })

  it('미리보기: Bearer로 받은 Blob → object URL, 빼기·종료 시 revoke', async () => {
    const { manager, urls, calls } = setup()
    const m = manager()
    await m.add([file(PNG, 'a.png'), file(JPEG, 'b.jpg', 'image/jpeg')])
    assert.deepEqual(m.state.items.map((x) => [x.previewState, x.previewUrl]), [
      ['ready', 'blob:test/1'],
      ['ready', 'blob:test/2'],
    ])
    const previews = calls.filter((c) => c.url.endsWith('/preview'))
    assert.equal(previews.length, 2)
    assert.ok(previews.every((c) => c.headers.get('Authorization') === 'Bearer owner'))
    await m.remove(m.state.items[0].key)
    assert.deepEqual(urls.revoked, ['blob:test/1'])
    m.dispose({ cancelTemporaries: false })
    assert.deepEqual(urls.revoked, ['blob:test/1', 'blob:test/2'])
  })

  it('업로드 완료 항목 빼기 → P-9 204, 서버의 임시 이미지 삭제. 이미 만료(404)여도 조용히 끝남', async () => {
    const { manager, server, calls } = setup()
    const m = manager()
    await m.add([file(PNG, 'a.png'), file(PNG, 'b.png')])
    const [a, b] = m.state.items.map((x) => ({ key: x.key, id: x.imageId }))
    await m.remove(a.key)
    assert.equal(server.data.images.has(a.id), false)
    assert.ok(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(`/post-images/${a.id}`)))
    server.expireImage(b.id)
    await m.remove(b.key)
    assert.equal(m.state.items.length, 0)
    assert.equal(m.state.notice, null)
  })

  it('P-9 실패(503 등)는 막지 않고 안내만: 첨부에서 빠지고 24시간 만료 안내', async () => {
    const { manager, server } = setup()
    const m = manager()
    await m.add([file(PNG, 'a.png')])
    server.failNext({ method: 'DELETE', path: /^\/post-images\/\d+$/, code: 'INTERNAL_ERROR' })
    await m.remove(m.state.items[0].key)
    assert.deepEqual(m.imageIds(), [])
    assert.match(m.state.notice, /24시간/)
  })

  it('업로드 중 취소: 요청 중단, 항목 제거, 응답이 늦게 와도 자리에 다시 생기지 않음', async () => {
    const { api, manager } = setup()
    let release
    const gate = new Promise((r) => (release = r))
    const held = {
      ...api.images,
      upload: async (f, o) => {
        await gate
        return api.images.upload(f, o)
      },
    }
    const m = manager(held)
    const done = m.add([file(PNG, 'a.png')])
    assert.equal(m.state.items[0].status, 'uploading')
    assert.equal(m.isBusy(), true)
    await m.remove(m.state.items[0].key)
    release()
    await done
    assert.equal(m.state.items.length, 0)
    assert.equal(m.isBusy(), false)
  })

  it('폼 종료(저장 안 함): 진행 중 요청 취소, 임시 업로드 P-9 취소, URL 해제', async () => {
    const { manager, server, urls } = setup()
    const m = manager()
    await m.add([file(PNG, 'a.png')])
    const id = m.imageIds()[0]
    m.dispose()
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(server.data.images.has(id), false)
    assert.deepEqual(urls.revoked, ['blob:test/1'])
    await m.add([file(PNG, 'late.png')]) // 종료 뒤 추가는 무시
    assert.equal(m.state.items.length, 1)
  })

  it('만료된 임시 이미지의 미리보기는 404 → 오류 문구 (다시 올리기 안내)', async () => {
    const { api, manager, server } = setup()
    const m = manager({
      ...api.images,
      upload: async (f, o) => {
        const r = await api.images.upload(f, o)
        server.expireImage(r.imageId)
        return r
      },
    })
    await m.add([file(PNG, 'a.png')])
    assert.equal(m.state.items[0].previewState, 'error')
    assert.equal(m.state.items[0].previewError, IMAGE_MESSAGES.notFound)
  })
})

describe('P-4·P-5 imageIds', () => {
  it('본문: P-4는 첨부가 있을 때만, P-5는 id·순서가 바뀐 경우에만', () => {
    const form = { category: 'FREE', itemId: null, title: 't', content: 'c' }
    assert.equal('imageIds' in buildCreateBody(form), false)
    assert.deepEqual(buildCreateBody(form, [3, 1]).imageIds, [3, 1])
    const original = { ...form, item: null, images: [{ imageId: 1 }, { imageId: 2 }] }
    assert.deepEqual(buildPatchBody(original, form, [1, 2]), {})
    assert.deepEqual(buildPatchBody(original, form, null), {})
    assert.deepEqual(buildPatchBody(original, form, [2, 1]), { imageIds: [2, 1] })
    assert.deepEqual(buildPatchBody(original, form, []), { imageIds: [] })
    assert.deepEqual(buildPatchBody(original, form, [1, 2, 9]), { imageIds: [1, 2, 9] })
  })

  it('작성: 임시 → 첨부(화면 순서 = position), 미리보기는 404, 공개 /content 200, P-9는 409', async () => {
    const { api, manager, server, as } = setup()
    const m = manager()
    await m.add([file(PNG, 'a.png'), file(JPEG, 'b.jpg', 'image/jpeg')])
    m.move(m.state.items[1].key, -1)
    const ids = m.imageIds()
    const post = await api.create(buildCreateBody({ category: 'FREE', itemId: null, title: '사진', content: '본문' }, ids))
    m.markSaved()
    assert.deepEqual(post.images.map((i) => i.imageId), ids)
    assert.ok(post.images.every((i) => typeof i.url === 'string'))
    await assert.rejects(api.images.preview(ids[0]), (e) => e.status === 404)
    const content = await server.fetch(`/api/v1/post-images/${ids[0]}/content`)
    assert.equal(content.status, 200)
    assert.equal(content.headers.get('Content-Type'), 'image/jpeg')
    await assert.rejects(api.images.cancel(ids[0]), (e) => e.status === 409 && e.code === 'IMAGE_ALREADY_ATTACHED')
    // 저장 뒤 폼 종료는 첨부를 취소하지 않는다
    m.dispose({ cancelTemporaries: true })
    assert.equal((await as(null).get(post.postId)).images.length, 2)
  })

  it('수정: 기존 첨부 유지·재배치·해제 + 새 임시 추가를 한 번에, 해제된 이미지는 공개 읽기 404', async () => {
    const { api, manager, server } = setup()
    const first = manager()
    await first.add([file(PNG, 'a.png'), file(PNG, 'b.png')])
    const post = await api.create(buildCreateBody({ category: 'FREE', itemId: null, title: 't', content: 'c' }, first.imageIds()))
    const [a, b] = post.images.map((i) => i.imageId)

    const edit = manager()
    edit.setExisting(post.images)
    assert.deepEqual(edit.state.items.map((i) => i.status), ['attached', 'attached'])
    await edit.remove(edit.state.items[0].key) // a 해제 (P-9 안 보냄)
    assert.equal(server.data.images.has(a), true, '기존 첨부 해제는 저장 때 반영')
    await edit.add([file(WEBP, 'c.webp', 'image/webp')])
    edit.move(edit.state.items[1].key, -1)
    const body = buildPatchBody(post, { category: 'FREE', itemId: null, title: 't', content: 'c' }, edit.imageIds())
    const saved = await api.update(post.postId, body)
    assert.deepEqual(saved.images.map((i) => i.imageId), [edit.imageIds()[0], b])
    assert.equal(saved.edited, true)
    assert.equal((await server.fetch(`/api/v1/post-images/${a}/content`)).status, 404)
  })

  it('만료·남의 임시 이미지면 404 IMAGE_NOT_FOUND, 글은 만들어지지 않음 (입력 유지는 화면 몫)', async () => {
    const { api, as, server, advance } = setup()
    const mine = await api.images.upload(file(PNG, 'a.png'))
    const theirs = await as('other').images.upload(file(PNG, 'b.png'))
    const before = server.data.posts.length
    await assert.rejects(
      api.create(buildCreateBody({ category: 'FREE', itemId: null, title: 't', content: 'c' }, [theirs.imageId])),
      (e) => e.status === 404 && e.code === 'IMAGE_NOT_FOUND',
    )
    advance(24 * 3_600_000) // 정각 만료
    await assert.rejects(
      api.create(buildCreateBody({ category: 'FREE', itemId: null, title: 't', content: 'c' }, [mine.imageId])),
      (e) => e.code === 'IMAGE_NOT_FOUND',
    )
    assert.equal(server.data.posts.length, before)
    await assert.rejects(api.images.cancel(theirs.imageId), (e) => e.status === 404, '남의 것은 404')
  })

  it('비로그인 업로드는 401', async () => {
    const { as } = setup()
    await assert.rejects(as(null).images.upload(file(PNG, 'a.png')), (e) => e.status === 401 && e.code === 'AUTH_UNAUTHORIZED')
  })
})

describe('프로필 이미지 M-3·M-4 (mock)', () => {
  function profileSetup() {
    const me = { memberId: 100, nickname: '목업농부', profileImageUrl: null, email: 'x@test' }
    let n = 0
    const revoked = []
    const server = createProfileImageMockServer({
      authenticate: async (h) => (h === 'Bearer owner' ? { me } : { problem: 'AUTH_UNAUTHORIZED' }),
      createObjectURL: () => `blob:profile/${(n += 1)}`,
      revokeObjectURL: (u) => revoked.push(u),
    })
    const seen = []
    const api = createProfileImageApi(
      createHttpClient({
        headers: { Authorization: 'Bearer owner' },
        env: mockEnv((url, init) => {
          seen.push(init)
          return server.fetch(url, init)
        }),
      }),
    )
    return { server, api, revoked, seen }
  }

  it('교체: PUT multipart file(Content-Type 미지정) → { profileImageUrl }, M-1에 반영, 다시 교체하면 이전 URL 해제', async () => {
    const { api, revoked, seen } = profileSetup()
    assert.equal((await api.getMe()).profileImageUrl, null)
    const r1 = await api.replace(file(PNG, 'me.png'))
    assert.equal(r1.profileImageUrl, 'blob:profile/1')
    assert.equal(seen.at(-1).method, 'PUT')
    assert.ok(seen.at(-1).body instanceof FormData)
    assert.equal(seen.at(-1).headers.has('Content-Type'), false)
    assert.equal((await api.getMe()).profileImageUrl, 'blob:profile/1')
    await api.replace(file(JPEG, 'me.jpg', 'image/jpeg'))
    assert.deepEqual(revoked, ['blob:profile/1'])
  })

  it('삭제: 204, 없어도 204', async () => {
    const { api } = profileSetup()
    await api.replace(file(PNG, 'me.png'))
    await api.remove()
    assert.equal((await api.getMe()).profileImageUrl, null)
    await api.remove()
  })

  it('잘못된 파일 400 INVALID_IMAGE, 너무 큼 413, 저장소 503 → 고정 문구', async () => {
    const { api, server } = profileSetup()
    await assert.rejects(api.replace(file([1, 2, 3], 'x.png')), (e) => describeImageError(e) === IMAGE_MESSAGES.invalid)
    const tooBig = new Uint8Array(IMAGE_MAX_BYTES + 1)
    tooBig.set(PNG)
    await assert.rejects(api.replace(new File([tooBig], 'big.png')), (e) => e.status === 413 && describeImageError(e) === IMAGE_MESSAGES.tooLarge)
    server.failNextUpload('IMAGE_STORAGE_UNAVAILABLE')
    await assert.rejects(api.replace(file(PNG, 'me.png')), (e) => e.status === 503 && describeImageError(e) === IMAGE_MESSAGES.storage)
    assert.equal((await api.getMe()).profileImageUrl, null, '실패해도 기존 상태 유지')
  })

  it('실제 BE 모양: M-3 응답에 profileImageUrl이 없으면 parse 오류', async () => {
    const api = createProfileImageApi(
      createHttpClient({ env: mockEnv(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })) }),
    )
    await assert.rejects(api.replace(file(PNG, 'me.png')), (e) => e.kind === 'parse')
  })
})
