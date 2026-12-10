<script setup>
import { RouterLink } from 'vue-router'

/**
 * 홈 히어로: 출처 표시·h1·보조 문장·풍경 그림·바로가기 2개.
 * 767px 이하(시안 v2 B1, SCRUM-98)는 그림 없이 초록 바탕, 768px 이상(SCRUM-120 시안 HH-B)은 아침 하늘의 풍경이다.
 * 바탕 그라데이션은 CSS가 화면 폭 전체와 헤더 뒤까지 그린다(base.css .home-hero::before). 그림은 장식이다.
 * 출처 표시는 실제 계약(KAMIS 소매가)의 데이터를 보여 줄 때만 보인다(showSource). 숨길 때도 자리는 남긴다.
 */
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  showSource: { type: Boolean, default: false },
})
</script>

<template>
  <header class="home-hero">
    <!-- 시안 HH-B의 1440×520 그림(SCRUM-120)을 두 장으로 나눈다. 해·구름은 비율을 지켜 키우고 줄이며(해가 찌그러지지 않는다),
         산·언덕·흙·아래 곡선은 화면 폭에 맞춰 가로로만 늘린다. 뒤에서 앞 순서. 색은 base.css의 변수다. -->
    <div class="home-hero__art" aria-hidden="true">
      <svg class="home-hero__sky" viewBox="660 72 675 312" focusable="false">
        <g class="art-sun">
          <circle class="art-halo" cx="1045" cy="228" r="156" />
          <circle class="art-disc" cx="1045" cy="228" r="106" />
        </g>
        <rect class="art-cloud art-cloud--left" x="760" y="152" width="190" height="14" rx="7" />
        <rect class="art-cloud art-cloud--right" x="1155" y="172" width="180" height="14" rx="7" />
        <rect class="art-cloud art-cloud--low" x="660" y="206" width="130" height="10" rx="5" />
      </svg>
      <svg class="home-hero__land" viewBox="0 225 1440 295" preserveAspectRatio="none" focusable="false">
        <path class="art-ridge-far" d="M360 475L640 315L830 385L1045 225L1255 348L1380 282L1470 475H360Z" />
        <path class="art-ridge" d="M-20 492L220 432L490 462L785 288L985 390L1185 268L1465 492H-20Z" />
        <path class="art-hill" d="M-20 508C280 438 560 458 840 426C1080 398 1280 416 1460 508H-20Z" />
        <path class="art-soil" d="M60 516C380 466 690 478 960 454C1160 436 1320 452 1450 516H60Z" />
        <path class="art-ground" d="M-10 522V496C380 468 1060 468 1450 496V522H-10Z" />
      </svg>
    </div>
    <p class="home-hero__source" :class="{ 'is-hidden': !showSource }">출처: KAMIS 일별 소매가격 · 단위: 원(KRW)</p>
    <h1 id="page-title" class="page-title">{{ title }}</h1>
    <p v-if="description" class="page-description">{{ description }}</p>
    <div class="home-hero__stage">
      <RouterLink to="/prices" class="home-hero__link home-hero__link--prices">
        <span>소매가격</span> <span class="home-hero__go">보러가기 →</span>
      </RouterLink>
      <RouterLink to="/board" class="home-hero__link home-hero__link--board">
        <span>이웃 게시판</span> <span class="home-hero__go">보러가기 →</span>
      </RouterLink>
    </div>
  </header>
</template>
