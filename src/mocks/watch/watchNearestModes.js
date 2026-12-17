/**
 * 개발 mock: 출하일에 예측값이 없을 때 쓰는 가까운 날짜 예측(SCRUM-152)의 응답 모드. 가격 mock 서버의 I-4 시나리오에 대응한다.
 * - sparse: 기준일의 1·7·14·28일 뒤 점(운영 모양). 서버 prediction.baseDate와 같은 기준일
 * - stale: 기준일이 14일 전인 배치(서버 prediction.baseDate와 달라 응답의 기준일을 쓴다)
 * - none: 예측이 없는 응답(available:false) → 기존 상태 문구
 * - unavailable: 503 PRICE_API_UNAVAILABLE → 기존 상태 문구
 * - error: 500 → 기존 상태 문구
 */
export const WATCH_NEAREST_MODES = Object.freeze([
  { id: 'sparse', label: '1·7·14·28일 뒤 예측', scenario: 'prediction-range' },
  { id: 'stale', label: '기준일이 다른(14일 전) 예측', scenario: 'prediction-sparse' },
  { id: 'none', label: '예측 없음(available:false)', scenario: 'normal' },
  { id: 'unavailable', label: '예측 API 503', scenario: 'prediction-unavailable' },
  { id: 'error', label: '예측 API 500', scenario: 'prediction-error' },
])
