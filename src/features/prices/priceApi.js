/**
 * 가격·관련 글 API 호출 (API 명세 v2 I-0~I-4, P-1). 경로·쿼리 이름은 v2 기준(가안 포함)이다.
 * client는 createHttpClient()가 만든 클라이언트. W28에서는 개발 mock 서버에 연결된 클라이언트로만 사용하고,
 * 운영 API 연결과 실제 응답 검증은 SCRUM-47(실측·관련 글)·SCRUM-48(예측)에서 한다.
 *
 * @param {{ get: (path: string, options?: object) => Promise<any> }} client
 */
export function createPriceApi(client) {
  return {
    /** I-0 지원 지역 [{ regionCode, name }] */
    getRegions: ({ signal } = {}) => client.get('/price-regions', { signal }),
    /** I-1 지역 품목 카탈로그 Item[] */
    getItems: ({ region, signal }) => client.get('/items', { query: { region }, signal }),
    /** I-2 지역 최신 가격 개요 */
    getLatest: ({ region, signal }) => client.get('/prices/latest', { query: { region }, signal }),
    /** I-3 기간 가격 (from <= to, 양 끝 포함, 날짜 내림차순) */
    getSeries: ({ itemId, region, from, to, signal }) =>
      client.get('/prices', { query: { itemId, region, from, to }, signal }),
    /** I-4 예측 (available:false면 predictions:[]) */
    getPredictions: ({ itemId, region, from, to, signal }) =>
      client.get('/price-predictions', { query: { itemId, region, from, to }, signal }),
    /** P-1 게시글 목록. itemId가 있으면 품목 관련 글 */
    getPosts: ({ itemId, size = 2, signal } = {}) =>
      client.get('/posts', { query: { itemId, page: 1, size }, signal }),
  }
}
