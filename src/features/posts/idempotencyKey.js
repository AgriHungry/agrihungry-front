import { isSaveOutcomeUnknown } from '../../api/ApiError.js'

/**
 * 새 글·새 댓글 요청의 Idempotency-Key (SCRUM-176). 서버는 같은 회원이 같은 키로 다시 보내면 새로 만들지 않고
 * 처음 만든 글·댓글을 돌려준다(본문은 비교하지 않는다). 키는 화면 메모리에만 둔다(저장소에 넣지 않는다).
 * UUID v4 형식(서버 계약: 1~64자 [A-Za-z0-9_-]). randomUUID는 보안 컨텍스트에서만 있어 없으면 getRandomValues로 만든다.
 */
export function createIdempotencyKey(cryptoApi = globalThis.crypto) {
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 키를 언제 다시 쓰는지 정하는 곳. 같은 키는 직전 요청의 결과를 모르고(isSaveOutcomeUnknown) 이번 본문이 직전 본문과
 * 똑같을 때만 다시 쓴다. 서버가 응답했거나(성공·4xx 거절) 본문이 다르면 새 키다. 같은 키로 다른 내용을 보내면
 * 처음 것이 돌아와 새로 쓴 내용이 저장되지 않기 때문이다.
 * 돌려주는 send(body, request)는 request(key)를 실행해 그 결과를 그대로 돌려주거나 던진다. 작성 한 곳마다 하나 만든다.
 */
export function createKeyedSend(makeKey = createIdempotencyKey) {
  let unanswered = null // 결과를 모르는 직전 요청 { key, sent }
  return async function send(body, request) {
    const sent = JSON.stringify(body)
    const key = unanswered?.sent === sent ? unanswered.key : makeKey()
    unanswered = null
    try {
      return await request(key)
    } catch (error) {
      if (isSaveOutcomeUnknown(error)) unanswered = { key, sent }
      throw error
    }
  }
}

/** 키가 있을 때만 붙이는 요청 헤더 */
export function idempotencyHeaders(key) {
  return key ? { 'Idempotency-Key': key } : undefined
}
