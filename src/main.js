import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
// 웹 글꼴 Pretendard(OFL): 저장소와 함께 배포하며 글자 조각(unicode-range)별로 필요한 것만 받는다. 라이선스: public/licenses/Pretendard-OFL.txt
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
// 홈 히어로 제목·부제목 글꼴 Gowun Dodum(OFL, SCRUM-161): 같은 방식으로 저장소와 함께 배포한다. 400.css는 한글 조각마다 unicode-range를 두므로
// 히어로 글자에 필요한 조각만 받고, 이 글꼴을 쓰는 글자가 없는 화면에서는 아무것도 받지 않는다. 라이선스: public/licenses/GowunDodum-OFL.txt
import '@fontsource/gowun-dodum/400.css'
import './styles/base.css'
import './styles/motion-press.css'
import './styles/motion-dialog.css'
import './styles/motion-feedback.css'

import { authSession } from './auth/appSession'
import { browserSessionStorage, startAppSession } from './auth/socialLogin'
import { connectStores } from './stores/connect'

// Pinia(SCRUM-90): 로그인 상태·내 정보·알림·가격 기준 데이터 저장소. 앱을 만들 때 한 번 등록한다.
// 라우터 가드는 컴포넌트 밖에서 세션 모듈의 getState/subscribe만 읽으므로 저장소를 쓰지 않는다(pinia 인스턴스를 넘길 곳이 없다).
const pinia = createPinia()
const app = createApp(App).use(pinia).use(router)
// 저장소 사이의 연결(세션이 끝나면 내 정보를 비움)은 마운트 전에, 한 곳에서 맺는다.
connectStores(pinia)
app.mount('#app')

// iOS Safari는 터치 듣기가 하나도 없으면 :active(누름 반응, styles/motion-press.css)를 켜지 않는다 (SCRUM-173). 아무 일도 하지 않고 스크롤을 막지 않는다.
document.addEventListener('touchstart', () => {}, { passive: true })

// 첫 로딩: 공통 재발급 함수로 refresh 쿠키의 세션을 복원한다 (쿠키가 없으면 비로그인).
// 소셜 로그인 콜백 주소로 들어온 경우는 콜백 화면이 시작한다 (SCRUM-28).
// 콜백 화면이 시작하지 못하면(지연 로딩 실패·다른 화면으로 이동) 첫 내비게이션 뒤에 대신 복원한다.
startAppSession(router.resolve(router.options.history.location).name, {
  session: authSession,
  storage: browserSessionStorage(),
  router,
})
