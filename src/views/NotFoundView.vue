<script setup>
import { RouterLink } from 'vue-router'
</script>

<template>
  <section class="page" aria-labelledby="page-title" data-page="not-found">
    <div class="state">
      <h1 id="page-title" class="state-title">화면을 찾을 수 없어요</h1>
      <p class="state-message">주소가 바뀌었거나 지워진 화면이에요.</p>
      <div class="state-actions"><RouterLink to="/" class="button">홈으로 이동</RouterLink></div>
    </div>
  </section>
</template>
