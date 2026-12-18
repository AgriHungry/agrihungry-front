<script setup>
/**
 * 홈 머리 (v5.1, SCRUM-128 · 수정 시안 SCRUM-156): 초록 그라데이션 바탕에 h1·한 줄 설명(출처 줄은 홈 머리에서 뺐다. 출처는 가격 카드 아래에 남는다). 768px 이상에서는 오른쪽에 바로가기(slot)를 둔다.
 * 바탕은 CSS가 화면 폭 전체로 그리고, 아래의 가격 카드가 바탕에 걸쳐 겹친다(base.css .home-head).
 */
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
})
</script>

<template>
  <header class="home-head">
    <div class="home-head__text">
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
    </div>
    <slot />
  </header>
</template>
