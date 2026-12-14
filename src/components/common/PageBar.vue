<script setup>
import { RouterLink, useRouter } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import '@/styles/sheet.css'

/**
 * 하위 화면의 위 줄 (v5.1 topbar, SCRUM-133): 뒤로 · 제목 · 오른쪽 동작. 767px 이하에서는 헤더를 대신하는 흰 줄이고(라우트 meta.focused),
 * 768px 이상에서는 틀이 사라져(display: contents) 뒤로 링크·제목·동작이 화면의 격자에 놓인다.
 * history가 true면 뒤로 누름은 앱 안에서 온 기록이 있을 때 그 화면으로 돌아가고, 없으면 to로 간다.
 */
const props = defineProps({
  to: { type: [String, Object], required: true },
  /** 768px 이상의 뒤로 링크 글자 */
  label: { type: String, required: true },
  history: { type: Boolean, default: false },
})
const router = useRouter()

function onBack(event, navigate) {
  const plain = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  if (props.history && plain && window.history.state?.back) {
    event.preventDefault()
    router.back()
    return
  }
  navigate(event)
}
</script>

<template>
  <div class="sub-bar page-bar">
    <p class="board-back">
      <RouterLink v-slot="{ href, navigate }" :to="to" custom>
        <a :href="href" @click="onBack($event, navigate)">
          <span class="only-wide"><UiIcon name="back" :size="20" :stroke="2" />{{ label }}</span>
          <span class="only-narrow"><UiIcon name="back" :stroke="2" /><span class="visually-hidden">{{ label }}</span></span>
        </a>
      </RouterLink>
    </p>
    <slot />
  </div>
</template>
