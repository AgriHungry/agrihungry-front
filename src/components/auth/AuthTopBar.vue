<script setup>
/**
 * 인증 화면의 위 줄 (시안 v2 A1~A5, SCRUM-101). 모양·고정은 게시판의 위 줄(.post-topbar)을 함께 쓴다.
 * 프로필 화면(D2·D4~D6, SCRUM-103)도 같은 줄을 쓴다.
 * "← 뒤로"는 767px 이하에만 있고, 어디로 갈지는 화면이 정한다. 제목(h1)은 화면이 슬롯으로 넣는다.
 */
const emit = defineEmits(['back'])
</script>

<template>
  <div class="post-topbar auth-topbar">
    <p class="board-back only-narrow">
      <button type="button" class="auth-back" @click="emit('back')">← 뒤로</button>
    </p>
    <slot />
  </div>
</template>
