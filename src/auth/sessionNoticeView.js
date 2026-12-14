const REAUTH_TEXT = {
  reused: '보안을 위해 로그인이 종료되었습니다. 다시 로그인해 주세요.',
  unauthorized: '로그인이 종료되었습니다. 다시 로그인해 주세요.',
  'locks-unavailable': '이 브라우저에서는 로그인 유지를 지원하지 않습니다. 다시 로그인해 주세요.',
  'storage-unavailable': '이 브라우저 설정에서는 로그인 유지를 지원하지 않습니다. 다시 로그인해 주세요.',
  'session-held': '이 탭의 이전 로그인을 종료했습니다. 다시 로그인해 주세요.',
  'uncertain-elsewhere': '로그인 상태를 확인하지 못해 보안을 위해 로그인 유지를 멈췄습니다. 다시 로그인해 주세요.',
  'password-changed': '비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해 주세요.',
  'password-uncertain':
    '비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 다시 시도하지 않습니다. 새 비밀번호로 로그인해 확인하고, 안 되면 기존 비밀번호로 로그인해 주세요.',
}

/** 회원 탈퇴 완료 안내 (이 탭). 홈으로 이동한 뒤 세션 안내 영역(role=status)이 한 번 알린다 */
export const WITHDRAWN_DONE_TEXT = '탈퇴가 완료되었습니다. 이용해 주셔서 감사합니다.'

const LOGOUT_FAILED_TEXT = {
  uncertain: '로그아웃 처리 여부를 확인하지 못했습니다. 다시 시도해 주세요.',
  unverifiable: '로그인 상태를 확인할 수 없어 로그아웃 요청을 보내지 않았습니다. 서버의 로그인 세션은 아직 유지됩니다.',
}

/**
 * 로그인 여부를 확인하지 못했다는 안내(첫 확인 실패)인지. 로그인한 적 없는 방문자에게는 띠를 보이지 않는다 (SCRUM-135):
 * 첫 방문의 재발급이 한 번이라도 불명확하게 끝나면 재발급 표식이 남아 로그인하기 전까지 매번 이 안내가 뜨기 때문이다.
 * 상태·재발급 규칙은 바꾸지 않는다. 로그인이 필요한 화면의 '확인하지 못함 + 다시 시도'(LoginUnconfirmedState)는 그대로다.
 */
export function isStartupCheckNotice(notice) {
  return notice?.kind === 'startup-unknown' || (notice?.kind === 'refresh-unavailable' && notice.session === 'unconfirmed')
}

/**
 * 세션 안내 문구 (재발급 일시 장애, 재로그인 필요, 로그아웃 실패, 다른 탭 종료, 비밀번호 변경 결과).
 * SessionNotice.vue가 쓴다. 서버 원문은 표시하지 않는다.
 * @param {{ kind: string, cause?: string, retry?: string, session?: string } | null} notice getState().notice
 * @returns {{ tone: string, text: string, retry?: string, login?: boolean, clearLocal?: boolean } | null}
 */
export function describeSessionNotice(notice) {
  if (!notice) return null
  switch (notice.kind) {
    case 'refresh-unavailable':
      // 토큰이 없는 탭(첫 로딩·복원 대기)은 인증된 것이 아니므로 '유지'를 말하지 않는다. 서버 세션이 남았는지도 단정하지 않는다.
      if (notice.session === 'unconfirmed') {
        return {
          tone: 'warn',
          text: '서버 문제로 로그인 상태를 확인하지 못했습니다. 확인될 때까지 로그인하지 않은 상태로 표시됩니다. 로그인해 두었다면 잠시 후 다시 시도해 주세요.',
          retry: '다시 시도',
        }
      }
      // 토큰을 가진 탭: 이 탭의 로그인은 그대로 두었다(서버가 거절하면 그때 종료된다).
      return {
        tone: 'warn',
        text: '로그인 상태를 일시적으로 확인할 수 없습니다. 이 탭의 로그인은 그대로 두었습니다. 잠시 후 다시 시도해 주세요.',
        retry: '다시 시도',
      }
    case 'reauth-required':
      return {
        tone: 'error',
        text: REAUTH_TEXT[notice.cause] ?? '로그인 상태를 확인하지 못했습니다. 다시 로그인해 주세요.',
        login: true,
      }
    case 'logout-failed':
      return {
        tone: 'error',
        text:
          LOGOUT_FAILED_TEXT[notice.cause] ??
          '로그아웃하지 못했습니다. 서버의 로그인 세션은 아직 유지됩니다. 잠시 후 다시 시도해 주세요.',
        retry: '로그아웃 다시 시도',
        clearLocal: true,
      }
    case 'password-outcome-unknown':
      return {
        tone: 'error',
        text: '비밀번호 변경 결과를 확인할 수 없습니다. 자동으로 다시 시도하지 않습니다. 로그아웃한 뒤 새 비밀번호로 로그인해 확인해 주세요.',
        retry: '로그아웃',
      }
    case 'ended-elsewhere':
      return {
        tone: 'info',
        text:
          notice.cause === 'password-changed'
            ? '다른 탭에서 비밀번호를 변경해 이 탭도 로그아웃되었습니다. 새 비밀번호로 로그인해 주세요.'
            : notice.cause === 'withdrawn'
              ? '다른 탭에서 회원 탈퇴를 완료해 이 탭도 로그아웃되었습니다.'
              : '다른 탭에서 로그인이 종료되어 이 탭도 로그아웃되었습니다.',
        login: true,
      }
    case 'replaced-elsewhere':
      return {
        tone: 'info',
        text:
          notice.cause === 'logout-not-sent'
            ? '다른 탭에서 새로 로그인하여 이 탭의 이전 로그인을 종료했습니다. 새 로그인에 영향을 주지 않도록 로그아웃 요청은 보내지 않았으며, 이전 로그인의 서버 세션은 만료될 때까지 남아 있을 수 있습니다.'
            : '다른 탭에서 새로 로그인하여 이 탭의 이전 로그인을 종료했습니다.',
        login: true,
      }
    case 'startup-unknown':
      return { tone: 'warn', text: '로그인 상태를 확인하지 못했습니다. 필요하면 다시 로그인해 주세요.', login: true }
    case 'withdrawn':
      return { tone: 'info', text: WITHDRAWN_DONE_TEXT }
    case 'logged-out':
      return { tone: 'info', text: '로그아웃했습니다.' }
    case 'local-cleared':
      return {
        tone: 'info',
        text: '이 탭의 로그인 정보만 지웠습니다. 서버의 로그인 세션은 만료될 때까지 남아 있을 수 있습니다.',
        login: true,
      }
    default:
      return null
  }
}
