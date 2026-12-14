<script setup>
/**
 * 홈 머리 (v5.1, SCRUM-128): 초록 바탕에 출처 표시·h1·한 줄 설명. 768px 이상에서는 오른쪽에 바로가기(slot)를 둔다.
 * 바탕은 CSS가 화면 폭 전체로 그리고, 아래의 가격 카드가 바탕에 걸쳐 겹친다(base.css .home-head).
 * 출처 표시는 실제 계약(KAMIS 소매가)의 데이터를 보여 줄 때만 보인다(showSource). 숨길 때도 자리는 남긴다.
 */
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  showSource: { type: Boolean, default: false },
})
</script>

<template>
  <header class="home-head">
    <div class="home-head__text">
      <p class="home-head__source" :class="{ 'is-hidden': !showSource }">출처: KAMIS 일별 소매가격 · 단위: 원(KRW)</p>
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
    </div>
    <slot />
  </header>
</template>
