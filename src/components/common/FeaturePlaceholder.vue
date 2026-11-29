<script setup>
/** 기능 구현 전 임시 화면. 상세 디자인/기능은 후속 Task에서 대체한다. */
defineProps({
  group: { type: String, required: true },
  title: { type: String, required: true },
  description: { type: String, default: '' },
})
</script>

<template>
  <section class="page" aria-labelledby="page-title">
    <p class="page-eyebrow">기능군 {{ group }}</p>
    <h1 id="page-title" class="page-title">{{ title }}</h1>
    <p v-if="description" class="page-description">{{ description }}</p>
    <p class="notice" role="note">임시 화면입니다. 실제 기능은 후속 작업에서 연결됩니다.</p>
    <slot />
  </section>
</template>
