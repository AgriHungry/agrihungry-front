import { loadPriceSource } from '@/features/prices/priceSource'

/**
 * 작물 추가의 지역·품목 선택에 쓸 가격 소스 (SCRUM-119). 가격 화면과 같은 소스(I-0·I-1·I-2)를 한 번만 고른다.
 * - 개발 mock: 가격 mock 표본(지켜보기 mock과 같은 지역·품목 코드)
 * - VITE_PRICE_API=live: 실제 가격 API
 * - 그 외: null. 화면은 "가격 정보가 연결되지 않아 작물을 고를 수 없어요"를 보인다(그룹 만들기·고치기·삭제는 된다).
 * 지역·품목 목록 자체는 가격 기준 데이터 저장소(priceCatalog)가 받아 둔 값을 나눠 쓴다.
 */
let promise = null
export function loadWatchCatalogSource() {
  if (!promise) promise = loadPriceSource().catch(() => null)
  return promise
}
