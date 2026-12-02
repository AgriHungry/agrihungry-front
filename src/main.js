import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './styles/base.css'

import { authSession } from './auth/appSession'

createApp(App).use(router).mount('#app')

// 첫 로딩: 공통 재발급 함수로 refresh 쿠키의 세션을 복원한다 (쿠키가 없으면 비로그인).
authSession.initialize()
