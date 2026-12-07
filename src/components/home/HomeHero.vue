<script setup>
import { RouterLink } from 'vue-router'

/**
 * 홈 히어로(시안 v2 B1, SCRUM-98): 출처 표시·h1·보조 문장·일러스트·바로가기 2개.
 * 바탕 그라데이션은 CSS가 화면 폭 전체와 헤더 뒤까지 그린다(base.css .home-hero::before). 일러스트는 장식이다.
 * 767px 이하에서는 일러스트를 CSS로 숨긴다.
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
    <p class="home-hero__source" :class="{ 'is-hidden': !showSource }">출처: KAMIS 일별 소매가격 · 단위: 원(KRW)</p>
    <h1 id="page-title" class="page-title">{{ title }}</h1>
    <p v-if="description" class="page-description">{{ description }}</p>
    <div class="home-hero__stage">
      <RouterLink to="/prices" class="home-hero__link home-hero__link--prices">
        <span>소매가격</span> <span class="home-hero__go">보러가기 →</span>
      </RouterLink>
      <!-- 시안 v2 PC B1의 580×294 도형(SCRUM-102). 아래에서 위 순서. 변수에 없는 색은 fill 속성으로 둔다. 선이 상자 밖으로 반 굵기 나가는 것은 CSS overflow로 보인다. -->
      <svg class="home-hero__art" viewBox="0 0 580 294" aria-hidden="true" focusable="false">
        <path class="art-sky" fill="#1f4a37" d="M0 294 L0 123 C0 16 130 0 290 0 C450 0 580 16 580 123 L580 294 Z" />
        <circle class="art-sun" cx="290" cy="84" r="38" />
        <rect class="art-cloud art-cloud--left" x="75" y="74" width="110" height="8" rx="4" />
        <rect class="art-cloud art-cloud--right" x="390" y="62" width="120" height="8" rx="4" />
        <path class="art-ridge" fill="#2b5b45" transform="translate(2 116)" d="M0 176 L103 46 L183 90 L288 0 L393 88 L473 40 L576 176 Z" />
        <path class="art-hill" transform="translate(2 215)" d="M0 77.04 C108 -14.95 208 -12.95 288 23.04 C368 -12.95 468 -14.95 576 77.04 Z" />
        <path class="art-soil" fill="#c67c4e" transform="translate(35 243.15)" d="M0 48.85 C100 -11.14 185 -9.14 255 18.85 C325 -9.14 410 -11.14 510 48.85 Z" />
        <path class="art-page" transform="translate(10 262.5)" d="M0 31.5 C140 -10.5 420 -10.5 560 31.5 Z" />
        <!-- 윤곽선은 책장(아래 끝 y=294)에 가려지지 않게 맨 위에 그린다. -->
        <path class="art-frame" d="M0 294 L0 123 C0 16 130 0 290 0 C450 0 580 16 580 123 L580 294 Z" />
      </svg>
      <RouterLink to="/board" class="home-hero__link home-hero__link--board">
        <span>이웃 게시판</span> <span class="home-hero__go">보러가기 →</span>
      </RouterLink>
    </div>
  </header>
</template>
