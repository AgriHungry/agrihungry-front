/** 구독 API. client는 앱과 같은 createHttpClient(+ 인증 interceptor) 결과다. */
import { assertCustomerKey, assertPayments, assertPlan, assertSubscription } from './subscriptionContract.js'

/** 시작 요청은 서버에서 90초쯤 걸릴 수 있다. 결제사를 부르는 쓰기 요청 모두에 같은 제한을 둔다. */
export const SUBSCRIPTION_TIMEOUT_MS = 100_000

export function createSubscriptionApi(client, { timeoutMs = SUBSCRIPTION_TIMEOUT_MS } = {}) {
  /** 쓰기 요청의 제한. 넘기면 공통 클라이언트가 ApiError(kind 'network', cause TimeoutError)를 던진다. 읽기는 기본값을 따른다. */
  const write = { timeoutMs }
  const change = async (method, path, body) => assertSubscription(await client[method](`/subscription${path}`, body, write))

  return {
    plan: async () => assertPlan(await client.get('/subscription/plan')),
    mine: async () => assertSubscription(await client.get('/subscription')),
    payments: async () => assertPayments(await client.get('/subscription/payments')),
    billingAuth: async () => assertCustomerKey(await client.post('/subscription/billing-auth', undefined, write)),
    start: ({ authKey, termsVersion }) => change('post', '', { authKey, termsVersion }),
    changeCard: ({ authKey }) => change('put', '/payment-method', { authKey }),
    cancel: () => change('post', '/cancel'),
    resume: () => change('post', '/resume'),
    refund: () => change('post', '/refund'),
  }
}
