/**
 * 새 글·새 댓글 요청의 Idempotency-Key (SCRUM-176). 서버는 같은 회원이 같은 키로 다시 보내면 새로 만들지 않고
 * 처음 만든 글·댓글을 돌려준다. 키는 "한 번의 작성"에 하나이며 화면 메모리에만 둔다(저장소에 넣지 않는다).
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

/** 키가 있을 때만 붙이는 요청 헤더 */
export function idempotencyHeaders(key) {
  return key ? { 'Idempotency-Key': key } : undefined
}
