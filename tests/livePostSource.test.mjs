// SCRUM-31: 실제 BE 모드(livePostSource)가 BE PostController·PostResponses 계약대로 요청하고 응답을 검사하는지 확인한다.
// 앱과 같은 구성(createHttpClient + createAuthInterceptors)에 BE 응답 모양을 흉내 낸 가짜 fetch를 연결한다. 실제 BE 호출은 아니다.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createHttpClient } from '../src/api/httpClient.js'
import { mockEnv } from '../src/mocks/mockTransport.js'
import { createAuthInterceptors } from '../src/auth/authInterceptors.js'
import { createLivePostSource } from '../src/features/posts/livePostSource.js'
import { buildCreateBody, buildPatchBody, parseListQuery } from '../src/features/posts/postContract.js'

// BE PostResponses 레코드와 같은 필드·타입 (KST +09:00 ISO-8601)
const summary = (postId, extra = {}) => ({
  postId,
  category: 'PEST',
  item: { itemId: 1, name: '배추' },
  title: `제목 ${postId}`,
  excerpt: '본문 요약',
  thumbnailUrl: null,
  author: { memberId: 3, nickname: '농부', profileImageUrl: null, withdrawn: false },
  viewCount: 4,
  likeCount: 2,
  commentCount: 1,
  edited: false,
  createdAt: '2026-12-01T09:30:00.123456+09:00',
  ...extra,
})
const detail = (postId, extra = {}) => {
  const { excerpt: _e, thumbnailUrl: _t, ...base } = summary(postId)
  return {
    ...base,
    content: '본문\n둘째 줄',
    images: [],
    author: { ...base.author, isFollowing: false },
    isLiked: false,
    isMine: true,
    canDelete: true,
    updatedAt: '2026-12-01T09:30:00.123456+09:00',
    prevPost: postId > 1 ? { postId: postId - 1, title: '이전' } : null,
    nextPost: null,
    ...extra,
  }
}

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
const problem = (status, code, errors) =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'x', status, detail: 'server detail', code, ...(errors ? { errors } : {}) }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })

/** 가짜 BE: handler(method, url, request)로 응답. 요청을 기록한다. */
function setup(handler, { token = null } = {}) {
  const requests = []
  const fakeFetch = async (input, init = {}) => {
    const url = new URL(String(input), 'http://fe.test')
    const headers = new Headers(init.headers)
    const request = {
      method: init.method ?? 'GET',
      path: url.pathname,
      params: Object.fromEntries(url.searchParams),
      authorization: headers.get('Authorization'),
      contentType: headers.get('Content-Type'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    requests.push(request)
    return handler(request)
  }
  const session = { getAccessToken: () => token, refresh: async () => ({ ok: false }), handleUnauthorized: () => {} }
  const client = createHttpClient({ baseUrl: '/api/v1', env: mockEnv(fakeFetch), interceptors: createAuthInterceptors({ session }) })
  return { source: createLivePostSource({ client }), requests }
}
const page = (content, extra = {}) => ({ content, page: 1, size: 20, totalElements: content.length, totalPages: 1, ...extra })

describe('실제 BE 모드 요청', () => {
  it('kind live, mock 안내 없음', () => {
    const { source } = setup(() => json(200, page([])))
    assert.equal(source.kind, 'live')
    assert.equal(source.notice, null)
  })

  it('P-1: 기본은 page=1&size=20만, 필터는 category·itemId·keyword·sort 이름 그대로 (공개 API라 Authorization 없음)', async () => {
    const { source, requests } = setup(() => json(200, page([summary(5)])))
    const result = await source.api.list({ filters: parseListQuery({}) })
    assert.equal(result.content[0].postId, 5)
    assert.deepEqual(requests[0], {
      method: 'GET',
      path: '/api/v1/posts',
      params: { page: '1', size: '20' },
      authorization: null,
      contentType: null,
      body: undefined,
    })
    await source.api.list({
      filters: parseListQuery({ category: 'PEST', itemId: '3', keyword: ' 진딧물 방제 ', sort: 'likeCount,desc', page: '2' }),
    })
    assert.deepEqual(requests[1].params, {
      page: '2',
      size: '20',
      category: 'PEST',
      itemId: '3',
      keyword: '진딧물 방제',
      sort: 'likeCount,desc',
    })
  })

  it('P-2: 로그인 상태면 Bearer를 붙이고 PostDetail 전체를 받는다', async () => {
    const { source, requests } = setup(() => json(200, detail(7), { 'Cache-Control': 'private, no-store' }), {
      token: 'at-1',
    })
    const post = await source.api.get(7)
    assert.equal(post.isMine, true)
    assert.equal(requests[0].path, '/api/v1/posts/7')
    assert.equal(requests[0].authorization, 'Bearer at-1')
  })

  it('P-4: JSON 본문 { category, title, content, itemId? } (imageIds 없음), 201 + Location → PostDetail', async () => {
    const { source, requests } = setup((r) => json(201, detail(30, { title: r.body.title, content: r.body.content }), {
      Location: '/api/v1/posts/30',
    }), { token: 'at-1' })
    const body = buildCreateBody({ category: 'CROP', itemId: 2, title: ' 제목 ', content: 'a\r\nb' })
    const created = await source.api.create(body)
    assert.equal(created.postId, 30)
    assert.equal(requests[0].method, 'POST')
    assert.equal(requests[0].path, '/api/v1/posts')
    assert.equal(requests[0].contentType, 'application/json')
    assert.deepEqual(requests[0].body, { category: 'CROP', title: ' 제목 ', content: 'a\nb', itemId: 2 })
  })

  it('P-5: 바뀐 필드만 PATCH, P-6: DELETE 204 → 반환값 없음', async () => {
    const original = detail(7)
    const { source, requests } = setup((r) =>
      r.method === 'DELETE' ? new Response(null, { status: 204 }) : json(200, detail(7, { item: null, edited: true })),
    { token: 'at-1' })
    const patch = buildPatchBody(original, { category: 'PEST', itemId: null, title: original.title, content: original.content })
    assert.deepEqual(patch, { itemId: null })
    assert.equal((await source.api.update(7, patch)).item, null)
    assert.deepEqual([requests[0].method, requests[0].path, requests[0].body], ['PATCH', '/api/v1/posts/7', { itemId: null }])
    assert.equal(await source.api.remove(7), undefined)
    assert.deepEqual([requests[1].method, requests[1].path], ['DELETE', '/api/v1/posts/7'])
  })
})

describe('실제 BE 모드 오류·계약 검사', () => {
  it('ProblemDetail의 status·code·errors를 보존한다 (POST_NOT_FOUND, AUTH_FORBIDDEN, INVALID_INPUT, ITEM_NOT_FOUND)', async () => {
    const cases = [
      [problem(404, 'POST_NOT_FOUND'), (api) => api.get(9999), 404, 'POST_NOT_FOUND'],
      [problem(403, 'AUTH_FORBIDDEN'), (api) => api.update(7, { title: 'x' }), 403, 'AUTH_FORBIDDEN'],
      [problem(403, 'AUTH_FORBIDDEN'), (api) => api.remove(7), 403, 'AUTH_FORBIDDEN'],
      [problem(404, 'ITEM_NOT_FOUND'), (api) => api.create({ category: 'FREE', itemId: 99, title: 't', content: 'c' }), 404, 'ITEM_NOT_FOUND'],
    ]
    for (const [response, call, status, code] of cases) {
      const { source } = setup(() => response.clone(), { token: 'at-1' })
      await assert.rejects(call(source.api), (e) => e.name === 'ApiError' && e.status === status && e.code === code)
    }
    const { source } = setup(() => problem(400, 'INVALID_INPUT', [{ field: 'title', message: 'title은(는) 100자 이하여야 합니다.' }]))
    await assert.rejects(source.api.create({ category: 'FREE', title: 't', content: 'c' }), (e) => {
      assert.deepEqual(e.errors.map((x) => x.field), ['title'])
      return true
    })
  })

  it('BE 응답이 계약과 다르면 kind parse (요약 필드 누락, page 0, 상세 플래그 누락)', async () => {
    const drifts = [
      [json(200, page([{ ...summary(1), excerpt: undefined }])), (api) => api.list({ filters: parseListQuery({}) })],
      [json(200, page([summary(1)], { page: 0 })), (api) => api.list({ filters: parseListQuery({}) })],
      [json(200, { ...detail(1), isMine: undefined }), (api) => api.get(1)],
      [json(200, { ...detail(1), category: 'free' }), (api) => api.get(1)],
    ]
    for (const [response, call] of drifts) {
      const { source } = setup(() => response.clone())
      await assert.rejects(call(source.api), (e) => e.kind === 'parse')
    }
  })

  it('프록시 없이 SPA HTML이 200으로 오면 parse 오류 (실제 데이터처럼 보이지 않음)', async () => {
    const { source } = setup(() => new Response('<!doctype html><div id="app"></div>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    await assert.rejects(source.api.list({ filters: parseListQuery({}) }), (e) => e.kind === 'parse')
  })
})

describe('품목 카탈로그(I-1, SCRUM-41)는 선택 의존', () => {
  it('배포 전 404여도 getItems만 실패하고 게시글 API는 그대로 동작한다', async () => {
    const { source } = setup((r) => (r.path === '/api/v1/items' ? problem(404, 'RESOURCE_NOT_FOUND') : json(200, page([summary(1)]))))
    await assert.rejects(source.api.getItems(), (e) => e.status === 404)
    assert.equal((await source.api.list({ filters: parseListQuery({ itemId: '1' }) })).content.length, 1)
  })

  it('배포되면 region 없이 GET /items, 이름 없는 항목은 버리고 배열이 아니면 parse 오류', async () => {
    const { source, requests } = setup(() => json(200, [{ itemId: 1, name: '배추', unit: '1포기' }, { itemId: 2 }]))
    assert.deepEqual(await source.api.getItems(), [{ itemId: 1, name: '배추', unit: '1포기' }])
    assert.deepEqual([requests[0].path, requests[0].params], ['/api/v1/items', {}])
    const bad = setup(() => json(200, { items: [] }))
    await assert.rejects(bad.source.api.getItems(), (e) => e.kind === 'parse')
  })
})
