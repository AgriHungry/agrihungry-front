/**
 * 저장소에 함께 배포하는 가입 문서 묶음의 식별 정보 (SCRUM-21, Notion D02).
 * 원문은 signupDocumentContent.js, 화면은 views/legal/LegalDocumentView.vue.
 * vite.config.js(빌드 검사)도 읽으므로 Node에서 불러올 수 있는 값만 둔다.
 *
 * effectiveDate는 실제 시행일(KST, 'YYYY-MM-DD')이다. null이면 시행 전 초안이며,
 * 이 상태에서는 이 버전을 가입 동의 버전으로 켤 수 없다(signupDocuments.js).
 * 날짜를 채워 배포한 뒤에는 이 버전의 원문을 고치지 않는다. 바꾸려면 새 버전과 새 경로를 만든다.
 */
/** 시행일이 'YYYY-MM-DD'로 적혀 있지 않으면 초안이다 */
export const isDraftBundle = ({ effectiveDate }) => !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate ?? '')

export const SIGNUP_DOCUMENT_BUNDLE = Object.freeze({
  version: 'v1',
  effectiveDate: null,
  paths: Object.freeze({ terms: '/legal/v1/terms', privacy: '/legal/v1/privacy' }),
})
