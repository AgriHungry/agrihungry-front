<script setup>
/** AI 화면의 선 아이콘(장식). 이모지를 쓰지 않는다. */
defineProps({ name: { type: String, required: true } })
const PATHS = {
  sprout: 'M12 20v-8M12 12C12 8 9 6 4 6c0 4 3 6 8 6zM12 12c0-4 3-6 8-6 0 4-3 6-8 6z',
  chat: 'M4 5h16v11H9l-5 4zM8 10.5h.01M12 10.5h.01M16 10.5h.01',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10.5a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z',
  chart: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  warning: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  check: 'M4 4h16v16H4zM8 12l3 3 5-6',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  next: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
}
</script>

<template>
  <svg class="ai-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
    <path :d="PATHS[name]" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
</template>
