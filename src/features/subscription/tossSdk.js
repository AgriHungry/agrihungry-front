/** 토스페이먼츠 SDK v2를 카드 등록을 누른 때에만 불러온다. 실패하면 태그를 지워 다시 시도할 수 있게 한다. */
export const TOSS_SDK_URL = 'https://js.tosspayments.com/v2/standard'

let pending = null
export function loadTossPayments({ document = globalThis.document, window = globalThis.window } = {}) {
  if (window.TossPayments) return Promise.resolve(window.TossPayments)
  pending ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      pending = null
      script.remove()
      reject(new Error('toss sdk load failed'))
    }
    script.src = TOSS_SDK_URL
    script.async = true
    script.onload = () => (window.TossPayments ? resolve(window.TossPayments) : fail())
    script.onerror = fail
    document.head.appendChild(script)
  })
  return pending
}
