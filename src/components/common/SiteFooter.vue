<script setup>
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { env } from '@/config/env'

/**
 * v5.1 사이트 하단 (SCRUM-128). 약관 링크는 가입 문서 경로를 그대로 쓴다.
 * 가격 출처 표기는 카드 안이 아니라 여기 한 곳에 둔다(SCRUM-159).
 * 768px 이상은 모든 화면에서 로고·출처·약관 링크를 보이고, 767px 이하는 가격이 보이는 홈(/)·가격(/prices)에서만 출처 한 줄을 보인다(base.css).
 * 출처 문구는 낭독기에서 화면당 한 번만 읽히도록 DOM에 한 번만 둔다.
 */
const { paths } = env.signupBundle
const route = useRoute()
const PRICE_PATHS = ['/', '/prices']
// 첫 화면으로 가기 전(matched가 비어 있음)에는 주소창 경로로 판단한다(App.vue의 머리와 같은 방식)
const showsPrice = computed(() => {
  const raw = route.matched.length > 0 || typeof window === 'undefined' ? route.path : window.location.pathname
  return PRICE_PATHS.includes(raw.length > 1 ? raw.replace(/\/+$/, '') : raw)
})
</script>

<template>
  <footer class="site-footer" :class="{ 'site-footer--price': showsPrice }">
    <div class="container site-footer__inner">
      <p class="site-footer__brand"><span class="brand-mark" aria-hidden="true"></span><span class="site-footer__name">Agrimate</span></p>
      <p class="site-footer__source">출처: KAMIS 일별 소매가격 · 단위: 원(KRW)</p>
      <ul class="site-footer__links">
        <li><RouterLink :to="paths.terms">이용약관</RouterLink></li>
        <li><RouterLink :to="paths.privacy">개인정보처리방침</RouterLink></li>
      </ul>
    </div>
  </footer>
</template>
