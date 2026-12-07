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
      <svg class="home-hero__art" viewBox="0 0 360 192" aria-hidden="true" focusable="false">
        <path class="art-sky" d="M4 40C94-4 266-4 356 40V186Q268 166 180 186Q92 166 4 186Z" />
        <path class="art-cloud art-cloud--left" d="M48 50H112" />
        <path class="art-cloud art-cloud--right" d="M240 43H312" />
        <circle class="art-sun" cx="180" cy="52" r="22" />
        <path class="art-ridge" d="M4 152L90 88L156 140L180 76L246 142L292 98L356 152V166H4Z" />
        <path class="art-hill" d="M4 154Q92 112 180 150Q268 112 356 154V186H4Z" />
        <path class="art-soil" d="M4 172Q92 134 180 170Q268 134 356 172V186Q268 166 180 186Q92 166 4 186Z" />
        <path class="art-page" d="M4 186Q92 148 180 182Q268 148 356 186Q268 166 180 186Q92 166 4 186Z" />
      </svg>
      <RouterLink to="/board" class="home-hero__link home-hero__link--board">
        <span>이웃 게시판</span> <span class="home-hero__go">보러가기 →</span>
      </RouterLink>
    </div>
  </header>
</template>
