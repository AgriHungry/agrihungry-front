<script setup>
import { RouterLink } from 'vue-router'
import { env } from '@/config/env'

/** v5.1 PC 푸터 (SCRUM-128). 767px 이하에서는 보이지 않는다(base.css). 약관 링크는 가입 문서 경로를 그대로 쓴다. */
const { paths } = env.signupBundle
</script>

<template>
  <footer class="site-footer">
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
