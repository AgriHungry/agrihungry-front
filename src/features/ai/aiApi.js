/**
 * AI-1·AI-2·AI-3 호출. client는 앱과 같은 createHttpClient(+ 인증 interceptor) 결과다.
 * 서버의 시간 예산(요청당 최대 45초)보다 긴 FE 제한을 둔다. 제한을 넘기면 ApiError(kind 'network', cause TimeoutError).
 */
import { assertChatResponse, assertCoachingResponse, assertUsage } from './aiContract.js'

export const AI_TIMEOUT_MS = 60_000

export function createAiApi(client, { timeoutMs = AI_TIMEOUT_MS } = {}) {
  /** 제한 시간과 호출자 취소는 공통 클라이언트가 지킨다. 기본값(일반 20초·파일 300초) 대신 AI 값을 넘긴다. */
  const options = (signal) => ({ signal, timeoutMs })

  const coaching = async (fields, signal) => {
    const form = new FormData()
    for (const [name, value] of Object.entries(fields)) if (value !== null && value !== undefined) form.append(name, value)
    return assertCoachingResponse(await client.post('/ai/crop-coaching', form, options(signal)))
  }

  return {
    chat: async (messages, { signal } = {}) => assertChatResponse(await client.post('/ai/chat', { messages }, options(signal))),
    /** AI-2 사진 단계 */
    coachPhoto: (image, { regionCode = null, signal } = {}) => coaching({ image, regionCode }, signal),
    /** AI-2 확인 단계 (사진을 다시 보내지 않는다) */
    confirmCrop: ({ confirmToken, crop, regionCode = null }, { signal } = {}) => coaching({ confirmToken, crop, regionCode }, signal),
    usage: async ({ signal } = {}) => assertUsage(await client.get('/ai/usage', options(signal))),
  }
}
