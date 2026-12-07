/**
 * 헤더의 "글 검색" 링크(App.vue)와 게시판(BoardView.vue)의 약속 (SCRUM-98).
 * 링크는 게시판 주소에 이 hash를 붙여 이동하고, 게시판은 검색어 입력에 초점을 둔 뒤 hash를 지운다
 * (지워야 같은 링크를 다시 눌렀을 때도 초점이 옮겨진다). 이 이동에서는 App.vue가 본문 초점 이동을 건너뛴다.
 */
export const BOARD_PATH = '/board'
export const BOARD_SEARCH_HASH = '#search'
