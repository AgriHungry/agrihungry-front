<script setup>
import { onBeforeMount, onBeforeUnmount, onMounted, ref } from 'vue'
import { homeHero, observeHero, scrollToPrices } from '@/features/home/homeHero'

/**
 * 홈 머리 (SCRUM-161): 과수원 사진이 헤더 뒤부터 "오늘의 가격" 카드 뒤까지 깔리고, 제목·부제목은 오른쪽 정렬이다.
 * 사진은 장식이라 CSS 배경으로 그린다(base.css .home-head__photo). 768px 이상에서는 아래에 버튼 묶음(slot)과 스크롤 단서를 둔다.
 * 사진 안의 표지(sentinel)로 헤더가 사진 위에 있는지 알려 768px 이상의 헤더를 투명하게 한다(features/home/homeHero.js).
 */
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
})

const head = ref(null)
const sentinel = ref(null)
let stop = () => {}
// 그려지기 직전에 켜서 헤더가 같은 갱신에서 투명해진다(서버 렌더링에서는 부르지 않는다).
onBeforeMount(() => {
  homeHero.over = true
  homeHero.active = true
})
onMounted(() => (stop = observeHero(sentinel.value)))
onBeforeUnmount(() => {
  stop()
  homeHero.active = false
  homeHero.over = true
})

const onCue = () => scrollToPrices(head.value)
</script>

<template>
  <header ref="head" class="home-head">
    <div class="home-head__photo" aria-hidden="true">
      <span ref="sentinel" class="home-head__sentinel"></span>
    </div>
    <div class="home-head__text">
      <h1 id="page-title" class="page-title">{{ title }}</h1>
      <p v-if="description" class="page-description">{{ description }}</p>
    </div>
    <slot />
    <button type="button" class="home-head__cue" @click="onCue">오늘의 가격 보기<span aria-hidden="true"> ↓</span></button>
  </header>
</template>
