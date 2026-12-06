import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
// 웹 글꼴 Pretendard(OFL): 저장소와 함께 배포하며 글자 조각(unicode-range)별로 필요한 것만 받는다. 라이선스: public/licenses/Pretendard-OFL.txt
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './styles/base.css'

import { authSession } from './auth/appSession'
import { browserSessionStorage, startAppSession } from './auth/socialLogin'

createApp(App).use(router).mount('#app')

// 첫 로딩: 공통 재발급 함수로 refresh 쿠키의 세션을 복원한다 (쿠키가 없으면 비로그인).
// 소셜 로그인 콜백 주소로 들어온 경우는 콜백 화면이 시작한다 (SCRUM-28).
// 콜백 화면이 시작하지 못하면(지연 로딩 실패·다른 화면으로 이동) 첫 내비게이션 뒤에 대신 복원한다.
startAppSession(router.resolve(router.options.history.location).name, {
  session: authSession,
  storage: browserSessionStorage(),
  router,
})
