/**
 * 개발·테스트 전용 프로필 이미지 mock (SCRUM-35). fetch와 같은 시그니처로 M-1(이미지 필드 덮어쓰기)·M-3·M-4를 흉내 낸다.
 * 운영 번들에는 포함되지 않는다 (check:build의 AGRIHUNGRY_DEV_MOCK 표식).
 *
 * BE 근거: ProfileController·ProfileImageService·ImageUploadValidator (scrum-32).
 *   GET    /members/me                 M-1 (인증 mock 응답 + 이 mock의 profileImageUrl)
 *   PUT    /members/me/profile-image   M-3 multipart file → 200 { profileImageUrl }. 400 INVALID_IMAGE, 413 IMAGE_TOO_LARGE, 503 IMAGE_STORAGE_UNAVAILABLE
 *   DELETE /members/me/profile-image   M-4 → 204 (이미지가 없어도 204)
 *
 * 인증: options.authenticate(authorization, signal) → { me } | { problem }. 헤더가 없으면 401 AUTH_UNAUTHORIZED.
 * mock 가정: profileImageUrl은 브라우저 메모리 Blob의 object URL이다(실제 BE는 공개 버킷 URL). 저장은 탭 메모리뿐.
 */
import { MOCK_IMAGE_MAX_BYTES, sniffImage } from '../post/postMockServer.js'

export const MOCK_PROFILE_MARKER = 'AGRIHUNGRY_DEV_MOCK_PROFILE'

const PROBLEMS = {
  AUTH_UNAUTHORIZED: [401, '인증이 필요합니다.'],
  AUTH_TOKEN_EXPIRED: [401, '인증이 만료되었습니다.'],
  RESOURCE_NOT_FOUND: [404, '요청한 리소스를 찾을 수 없습니다.'],
  INVALID_IMAGE: [400, '올바른 이미지 파일이 아닙니다.'],
  IMAGE_TOO_LARGE: [413, '이미지 파일이 너무 큽니다.'],
  IMAGE_STORAGE_UNAVAILABLE: [503, 'mock-internal: profile image storage unavailable'],
  AUTH_STATE_UNAVAILABLE: [503, 'mock-internal: profile auth state unavailable'],
}

function problem(code, instance) {
  const [status, detail] = PROBLEMS[code]
  return new Response(JSON.stringify({ type: 'about:blank', title: code, status, detail, instance, code }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}
const PRIVATE = { 'Cache-Control': 'private, no-store', Vary: 'Authorization' }
const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...PRIVATE } })

/**
 * options.images: 프로필 화면 mock과 나눠 쓰는 memberId → profileImageUrl 표(같은 회원 상태). 없으면 이 서버만의 표.
 * @param {{ basePath?: string, log?: any[], images?: Map<number, string>, authenticate?: Function, createObjectURL?: (b: Blob) => string, revokeObjectURL?: (u: string) => void }} [options]
 */
export function createProfileImageMockServer(options = {}) {
  const basePath = new URL(options.basePath ?? '/api/v1', 'http://mock.invalid').pathname.replace(/\/+$/, '')
  const log = options.log ?? []
  const authenticate = options.authenticate ?? (async () => ({ problem: 'AUTH_UNAUTHORIZED' }))
  const createObjectURL = options.createObjectURL ?? ((blob) => URL.createObjectURL(blob))
  const revokeObjectURL = options.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url))
  /** memberId → profileImageUrl */
  const images = options.images ?? new Map()
  const failures = []

  /** 다음 M-3 요청을 실패시킨다 (예: { code: 'IMAGE_STORAGE_UNAVAILABLE' }) */
  function failNextUpload(code = 'IMAGE_STORAGE_UNAVAILABLE') {
    failures.push(code)
  }

  async function route(method, path, init, instance) {
    const isMe = path === '/members/me'
    const isImage = path === '/members/me/profile-image'
    if (!(isMe && method === 'GET') && !(isImage && (method === 'PUT' || method === 'DELETE'))) {
      return problem('RESOURCE_NOT_FOUND', instance)
    }
    const authorization = new Headers(init.headers).get('Authorization')
    if (authorization === null) return problem('AUTH_UNAUTHORIZED', instance)
    const auth = await authenticate(authorization, init.signal)
    if (!auth?.me) return problem(PROBLEMS[auth?.problem] ? auth.problem : 'AUTH_UNAUTHORIZED', instance)
    const { memberId } = auth.me

    if (isMe) return json(200, { ...auth.me, profileImageUrl: images.get(memberId) ?? auth.me.profileImageUrl ?? null })

    if (method === 'DELETE') {
      const old = images.get(memberId)
      if (old) revokeObjectURL(old)
      images.delete(memberId)
      return new Response(null, { status: 204, headers: PRIVATE })
    }
    const file = typeof FormData !== 'undefined' && init.body instanceof FormData ? init.body.get('file') : null
    if (!(file instanceof Blob) || file.size === 0) return problem('INVALID_IMAGE', instance)
    if (file.size > MOCK_IMAGE_MAX_BYTES) return problem('IMAGE_TOO_LARGE', instance)
    const type = sniffImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
    if (!type) return problem('INVALID_IMAGE', instance)
    const failure = failures.shift()
    if (failure) return problem(failure, instance)
    const old = images.get(memberId)
    if (old) revokeObjectURL(old)
    const url = createObjectURL(new Blob([file], { type }))
    images.set(memberId, url)
    return json(200, { profileImageUrl: url })
  }

  async function mockFetch(input, init = {}) {
    const method = (init.method ?? 'GET').toUpperCase()
    const url = new URL(String(input), 'http://mock.invalid')
    const entry = { method, path: url.pathname, status: 'pending' }
    log.push(entry)
    if (!url.pathname.startsWith(basePath + '/')) {
      entry.status = 404
      return problem('RESOURCE_NOT_FOUND', url.pathname)
    }
    const response = await route(method, url.pathname.slice(basePath.length), init, url.pathname)
    entry.status = response.status
    return response
  }

  return { marker: MOCK_PROFILE_MARKER, basePath, fetch: mockFetch, log, failNextUpload, images }
}
