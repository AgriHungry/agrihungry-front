import { createPostApi } from './postApi.js'

/**
 * 실제 BE 게시글 소스 (SCRUM-31, SCRUM-19 완료 뒤 연결).
 * client는 앱 기본 클라이언트(apiClient: VITE_API_BASE_URL + 인증 interceptor) 또는 테스트용 createHttpClient() 결과.
 * 개발 서버에서는 AGRIHUNGRY_DEV_API_PROXY_TARGET 프록시(SCRUM-76)로 로컬 BE에 붙는다. mock 데이터를 섞지 않는다.
 *
 * - P-1·P-2·P-4·P-5·P-6 응답은 postApi가 BE PostResponses 형식으로 검사한다(어긋나면 kind 'parse' 오류 화면).
 * - 품목 카탈로그(I-1 GET /items, SCRUM-41)는 선택 의존이다. 배포되지 않았거나 실패하면 품목 필터만 끄고
 *   목록·상세·작성(품목 없이)·수정(기존 품목 유지)은 그대로 쓴다. 게시글의 item 이름은 P-1·P-2 응답(BE 설정 카탈로그)에서 온다.
 *
 * @param {{ client: { get: Function, post: Function, patch: Function, delete: Function } }} options
 */
export function createLivePostSource({ client }) {
  if (!client || typeof client.get !== 'function') throw new TypeError('createLivePostSource: client required')
  return { kind: 'live', api: createPostApi(client), log: [], notice: null }
}
