/**
 * AI-1·AI-2·AI-3 호출. client는 앱과 같은 createHttpClient(+ 인증 interceptor) 결과다.
 * 서버의 시간 예산(요청당 최대 45초)보다 긴 FE 제한을 둔다. 제한을 넘기면 ApiError(kind 'network', cause TimeoutError).
 */
import { assertChatResponse, assertCoachingResponse, assertUsage } from './aiContract.js'

export const AI_TIMEOUT_MS = 60_000

export function createAiApi(client, { timeoutMs = AI_TIMEOUT_MS } = {}) {
  /** 호출자의 취소는 AbortError, 시간 초과는 TimeoutError를 이유로 끊는다. */
  async function limited(signal, send) {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    if (signal?.aborted) cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    const timer = setTimeout(() => controller.abort(new DOMException('AI request timed out', 'TimeoutError')), timeoutMs)
    try {
      return await send(controller.signal)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  const coaching = (fields, signal) => {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) if (value !== null && value !== undefined) form.append(name, value)
    return limited(signal, async (s) => assertCoachingResponse(await client.post('/ai/crop-coaching', form, { signal: s })))
  }

  return {
    chat: (messages, { signal } = {}) =>
      limited(signal, async (s) => assertChatResponse(await client.post('/ai/chat', { messages }, { signal: s }))),
    /** AI-2 사진 단계 */
    coachPhoto: (image, { regionCode = null, signal } = {}) => coaching({ image, regionCode }, signal),
    /** AI-2 확인 단계 (사진을 다시 보내지 않는다) */
    confirmCrop: ({ confirmToken, crop, regionCode = null }, { signal } = {}) => coaching({ confirmToken, crop, regionCode }, signal),
    usage: ({ signal } = {}) => limited(signal, async (s) => assertUsage(await client.get('/ai/usage', { signal: s }))),
  }
}
