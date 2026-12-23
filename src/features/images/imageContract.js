/**
 * 이미지 업로드 계약 (SCRUM-35 FE, BE SCRUM-32 W18 기준).
 *
 * BE 근거 (agrihungry-back-spring, docs/db/post-image.md):
 * - ImageUploadValidator: 파일 누락·빈 파일·시그니처가 JPEG·PNG·WebP가 아님 → 400 INVALID_IMAGE.
 *   app.image.max-bytes(20,000,000) 초과 → 413 IMAGE_TOO_LARGE(같은 값은 허용). 선언 Content-Type·확장자는 믿지 않는다.
 * - P-3 POST /post-images multipart `file` → 201 { imageId, url, expiresAt } (url = 업로더 전용 미리보기, Bearer 필요)
 * - P-9 DELETE /post-images/{id} → 204, 404 IMAGE_NOT_FOUND(남의 것·없음·만료), 409 IMAGE_ALREADY_ATTACHED
 * - GET /post-images/{id}/preview → 업로더 본인의 만료 전 임시 업로드 바이트만 200, 그 외 404
 * - M-3 PUT /members/me/profile-image multipart `file` → 200 { profileImageUrl }, M-4 DELETE → 204(없어도 204)
 * - 게시글당 최대 5장(P-4·P-5 imageIds), 업로드 저장소 꺼짐·실패 503 IMAGE_STORAGE_UNAVAILABLE
 *
 * FE 사전 검사는 안내용이다. 최종 판단은 서버(시그니처 판정)가 한다: 선언 형식이 비어 있으면 서버에 맡기고,
 * 비어 있지 않은데 세 형식이 아니면 미리 막는다. 크기는 바이트 단위로 같은 값까지 허용한다.
 *
 * Node 테스트에서 직접 import 하므로 vue·별칭(@/) 없이 상대 경로만 쓴다.
 */
import { ApiError, isApiError } from '../../api/ApiError.js'

export const IMAGE_MAX_BYTES = 20_000_000
/** 이미지 내려받기(Blob)의 제한 시간. 업로드 상한이 20MB라 느린 모바일망에서는 일반 20초로 모자란다(SCRUM-175). */
export const IMAGE_DOWNLOAD_TIMEOUT_MS = 300_000
export const POST_IMAGE_MAX = 5
export const IMAGE_ACCEPT_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])
/** <input type="file" accept> 값 */
export const IMAGE_ACCEPT_ATTR = IMAGE_ACCEPT_TYPES.join(',')
/** 이미지 바이트 요청의 Accept. 실패 응답(problem+json)도 받는다. */
export const IMAGE_BYTES_ACCEPT = 'image/jpeg, image/png, image/webp, application/problem+json'

export const IMAGE_MESSAGES = Object.freeze({
  tooLarge: '이미지는 한 장에 20MB(20,000,000바이트)까지 올릴 수 있습니다.',
  invalid: 'JPEG, PNG, WebP 이미지만 올릴 수 있습니다.',
  empty: '빈 파일은 올릴 수 없습니다.',
  storage: '이미지 저장소를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  notFound: '이미지를 찾을 수 없습니다. 임시 이미지는 24시간 뒤 만료됩니다. 다시 올려 주세요.',
  attached: '이미 게시글에 첨부된 이미지입니다.',
  limit: `이미지는 최대 ${POST_IMAGE_MAX}장까지 첨부할 수 있습니다.`,
  unauthorized: '로그인이 필요합니다. 다시 로그인한 뒤 올려 주세요.',
  network: '서버에 연결할 수 없습니다. 연결을 확인한 뒤 다시 시도해 주세요.',
  unknown: '이미지를 처리하지 못했습니다. 다시 시도해 주세요.',
})

/**
 * 업로드 전 안내용 검사. 통과하면 null, 아니면 화면 문구.
 * @param {{ size: number, type?: string }} file File 또는 Blob
 */
export function precheckImageFile(file) {
  if (!file || typeof file.size !== 'number') return IMAGE_MESSAGES.invalid
  if (file.size === 0) return IMAGE_MESSAGES.empty
  if (file.size > IMAGE_MAX_BYTES) return IMAGE_MESSAGES.tooLarge
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : ''
  if (type && !IMAGE_ACCEPT_TYPES.includes(type)) return IMAGE_MESSAGES.invalid
  return null
}

/**
 * 이미지 API 오류 → 화면 문구 (서버 detail 원문은 쓰지 않는다).
 * @param {unknown} error
 */
export function describeImageError(error) {
  if (!isApiError(error)) return IMAGE_MESSAGES.unknown
  if (error.kind === 'network') return IMAGE_MESSAGES.network
  switch (error.code) {
    case 'IMAGE_TOO_LARGE':
      return IMAGE_MESSAGES.tooLarge
    case 'INVALID_IMAGE':
      return IMAGE_MESSAGES.invalid
    case 'IMAGE_STORAGE_UNAVAILABLE':
      return IMAGE_MESSAGES.storage
    case 'IMAGE_NOT_FOUND':
      return IMAGE_MESSAGES.notFound
    case 'IMAGE_ALREADY_ATTACHED':
      return IMAGE_MESSAGES.attached
    case 'AUTH_UNAUTHORIZED':
      return IMAGE_MESSAGES.unauthorized
    default:
  }
  if (error.status === 413) return IMAGE_MESSAGES.tooLarge // 프록시 등 problem 없는 413
  if (error.status === 401) return IMAGE_MESSAGES.unauthorized
  if (error.status === 503) return IMAGE_MESSAGES.storage
  return IMAGE_MESSAGES.unknown
}

/** multipart 본문. 필드 이름은 BE @RequestPart(name = "file"). Content-Type·boundary는 fetch가 정한다. */
export function imageFormData(file) {
  const form = new FormData()
  form.append('file', file)
  return form
}

function invalid(message) {
  return new ApiError({ kind: 'parse', status: 200, cause: new TypeError(message) })
}

const isPositiveId = (v) => Number.isSafeInteger(v) && v > 0
const isDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** P-3 응답 (BE PostResponses.UploadedImage) */
export function assertUploadedImage(raw) {
  if (
    raw === null ||
    typeof raw !== 'object' ||
    !isPositiveId(raw.imageId) ||
    typeof raw.url !== 'string' ||
    !isDateTime(raw.expiresAt)
  ) {
    throw invalid('UploadedImage 형식이 올바르지 않습니다.')
  }
  return raw
}

/** M-3 응답 (BE ProfileResponses.ProfileImage). 성공이면 항상 공개 URL이다. */
export function assertProfileImage(raw) {
  if (raw === null || typeof raw !== 'object' || typeof raw.profileImageUrl !== 'string' || !raw.profileImageUrl) {
    throw invalid('ProfileImage 형식이 올바르지 않습니다.')
  }
  return raw
}

/** M-1 응답 중 이 화면이 쓰는 필드 */
export function assertMyProfileImageFields(raw) {
  if (
    raw === null ||
    typeof raw !== 'object' ||
    !isPositiveId(raw.memberId) ||
    typeof raw.nickname !== 'string' ||
    !(raw.profileImageUrl === null || typeof raw.profileImageUrl === 'string')
  ) {
    throw invalid('MyProfile 형식이 올바르지 않습니다.')
  }
  return raw
}

/**
 * 미리보기 바이트 검사: 비어 있지 않고 형식(대소문자 무시, 매개변수 제외)이 JPEG·PNG·WebP인 Blob만 받는다.
 * 프록시 없는 개발 서버의 SPA fallback HTML(200)이나 빈 본문을 이미지로 표시하지 않는다.
 */
export function assertImageBlob(blob) {
  const type = blob instanceof Blob ? blob.type.split(';')[0].trim().toLowerCase() : ''
  if (!(blob instanceof Blob) || blob.size === 0 || !IMAGE_ACCEPT_TYPES.includes(type)) {
    throw invalid('미리보기 응답이 JPEG·PNG·WebP 이미지가 아닙니다.')
  }
  return blob
}

const idPath = (imageId) => {
  if (!isPositiveId(imageId)) throw new TypeError('imageId는 양의 정수여야 합니다.')
  return `/post-images/${imageId}`
}

/**
 * 게시글 이미지 API (P-3·P-9·미리보기). client는 앱과 같은 createHttpClient(+ 인증 interceptor) 결과.
 *
 * 미리보기는 응답 url(설정한 API origin의 절대 주소)을 직접 부르지 않고 imageId로 같은 클라이언트 경로를 만든다.
 * Bearer를 붙이는 대상이 VITE_API_BASE_URL로 고정되고, 만료 시 공통 재발급·1회 재전송도 그대로 적용된다.
 */
export function createPostImageApi(client) {
  return {
    /** P-3 → { imageId, url, expiresAt } */
    async upload(file, { signal } = {}) {
      return assertUploadedImage(await client.post('/post-images', imageFormData(file), { signal }))
    },
    /** P-9 → 204 */
    async cancel(imageId, { signal } = {}) {
      await client.delete(idPath(imageId), { signal })
    },
    /** 업로더 본인 미리보기 → Blob */
    async preview(imageId, { signal } = {}) {
      const blob = await client.get(`${idPath(imageId)}/preview`, {
        signal,
        responseType: 'blob',
        timeoutMs: IMAGE_DOWNLOAD_TIMEOUT_MS,
        headers: { Accept: IMAGE_BYTES_ACCEPT },
      })
      return assertImageBlob(blob)
    },
  }
}

/** 프로필 이미지 API (M-1 일부·M-3·M-4). */
export function createProfileImageApi(client) {
  return {
    async getMe({ signal } = {}) {
      return assertMyProfileImageFields(await client.get('/members/me', { signal }))
    },
    /** M-3 → { profileImageUrl } */
    async replace(file, { signal } = {}) {
      return assertProfileImage(await client.put('/members/me/profile-image', imageFormData(file), { signal }))
    },
    /** M-4 → 204 */
    async remove({ signal } = {}) {
      await client.delete('/members/me/profile-image', { signal })
    },
  }
}
