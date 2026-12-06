import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * SCRUM-90 2/2: Pinia 도입 뒤의 소스 배선 규칙 (원문 검사). 동작은 piniaStores.test.mjs·화면 SSR 테스트가 본다.
 */
const root = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n')
function walk(dir, out = []) {
  for (const name of readdirSync(join(root, dir))) {
    const rel = `${dir}/${name}`
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out)
    else out.push(rel)
  }
  return out
}
const views = walk('src').filter((f) => /\.(vue)$/.test(f))

describe('앱 진입: Pinia 등록과 저장소 연결', () => {
  const main = read('src/main.js')
  it('createPinia()를 등록하고, 마운트 전에 저장소 연결을 한 곳에서 맺는다', () => {
    assert.match(main, /import \{ createPinia \} from 'pinia'/)
    assert.match(main, /createApp\(App\)\.use\(pinia\)\.use\(router\)/)
    assert.ok(main.indexOf('connectStores(pinia)') > 0 && main.indexOf('connectStores(pinia)') < main.indexOf("app.mount('#app')"))
    assert.equal(main.match(/connectStores\(/g).length, 1)
  })
  it('저장소 정의는 HMR 경계가 아니다(acceptHMRUpdate 없음): 바뀌면 전체를 다시 로드해 구독이 쌓이지 않는다', () => {
    for (const file of walk('src/stores')) assert.doesNotMatch(read(file), /acceptHMRUpdate\(|import\.meta\.hot/, file)
  })
  it('persist 플러그인·브라우저 저장소를 저장소 코드에서 쓰지 않는다', () => {
    for (const file of walk('src/stores')) {
      const source = read(file)
      assert.doesNotMatch(source, /localStorage|sessionStorage|persist|pinia-plugin/i, file)
      assert.doesNotMatch(source, /getAccessToken|accessToken|refreshToken/, `${file}: 토큰은 저장소 코드에 나오지 않는다`)
    }
    assert.doesNotMatch(read('package.json'), /persist/i)
  })
})

describe('화면은 세션을 저장소로 본다', () => {
  it('useAuthState()는 없어졌고 어떤 화면도 쓰지 않는다', () => {
    assert.doesNotMatch(read('src/auth/appSession.js'), /useAuthState|shallowRef|readonly/)
    for (const file of walk('src')) assert.doesNotMatch(read(file), /\buseAuthState\b/, file)
  })
  it('화면·컴포넌트가 authSession으로 로그인·로그아웃·재발급 같은 동작을 직접 부르지 않는다 (저장소 action을 쓴다)', () => {
    const direct = /authSession\.(login|logout|refresh|changePassword|dismissNotice|clearLocalSession|isExternalLoginPending|getState|subscribe)\b/
    for (const file of views) {
      const source = read(file)
      if (file === 'src/views/dev/AuthMockView.vue') continue // 세션 내부를 보여 주는 개발 확인 화면
      assert.doesNotMatch(source, direct, file)
    }
  })
  it('M-1(getMe)은 화면·컴포넌트가 직접 부르지 않고 사용자 저장소가 받는다', () => {
    for (const file of views) assert.doesNotMatch(read(file), /\.getMe\(/, file)
    for (const file of ['src/components/profile/MyProfilePanel.vue', 'src/views/profile/WithdrawalView.vue', 'src/components/profile/ProfileImageSection.vue']) {
      assert.match(read(file), /useUserStore\(\)/, file)
    }
  })
  it('알림 화면·종 아이콘은 알림 저장소를 쓰고, 알림 팩토리를 모듈 수준에서 만드는 곳이 없다', () => {
    assert.match(read('src/components/notifications/NotificationBell.vue'), /useNotificationStore\(\)/)
    assert.match(read('src/views/notifications/NotificationsView.vue'), /useNotificationStore\(\)/)
    const creators = walk('src').filter((f) => /createNotificationStore\(/.test(read(f)))
    assert.deepEqual(creators.sort(), ['src/features/notifications/notificationStore.js', 'src/stores/notification.js'])
  })
  it('가격 화면은 지역·품목 목록을 가격 기준 데이터 저장소에서 받는다', () => {
    assert.match(read('src/components/price/PriceExplorer.vue'), /usePriceCatalogStore\(\)\.apiFor\(props\.source\)/)
  })
})

describe('세션 모듈과 라우터 가드는 그대로다', () => {
  it('저장소는 세션 모듈을 감싸기만 한다: session.js는 pinia를 모르고, 가드는 세션의 getState·subscribe만 읽는다', () => {
    assert.doesNotMatch(read('src/auth/session.js'), /pinia|stores\//)
    assert.doesNotMatch(read('src/auth/routeGuard.js'), /pinia|stores\//)
    assert.match(read('src/router/index.js'), /installAuthGuard\(router, \{ session: authSession,/)
  })
})

describe('사용자 저장소를 쓰는 화면: 비워진 뒤에도 불러오는 중에 머물지 않는다', () => {
  it('MyProfilePanel·WithdrawalView·ProfileImageSection이 hasAccountSession이 참이 될 때 다시 불러온다', () => {
    for (const file of ['src/components/profile/MyProfilePanel.vue', 'src/views/profile/WithdrawalView.vue', 'src/components/profile/ProfileImageSection.vue']) {
      const source = read(file)
      assert.match(source, /\(\) => auth\.hasAccountSession,\s*\(ok\) => \{\s*if \(ok/, file)
      assert.match(source, /ensureLoaded\(\)|loadMe\(\)|load\(\)/, file)
    }
  })
  it('ProfileImageSection은 저장소 값을 복사하지 않고 따른다 (currentUrl·nickname은 저장소에서 계산)', () => {
    const source = read('src/components/profile/ProfileImageSection.vue')
    assert.match(source, /const currentUrl = computed\(\(\) => myProfile\.value\?\.profileImageUrl/)
    assert.match(source, /const nickname = computed\(\(\) => myProfile\.value\?\.nickname/)
    assert.doesNotMatch(source, /currentUrl\.value = /)
  })
  it('내 프로필 화면은 새로 고침이 실패하면(401·404 제외) 예전 정보와 함께 기존 오류 안내(ApiErrorState)와 다시 시도를 보인다', () => {
    const source = read('src/components/profile/MyProfilePanel.vue')
    assert.match(source, /<ApiErrorState v-if="refreshError" :error="refreshError" @retry="user\.refresh" \/>/)
  })
})
