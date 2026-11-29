<script setup>
import { computed } from 'vue'
import { formatRequest } from '@/mocks/api/devApi'

const props = defineProps({
  log: { type: Array, required: true },
  limit: { type: Number, default: 8 },
})
const recent = computed(() =>
  props.log
    .map((entry, index) => ({ index: index + 1, text: formatRequest(entry), status: entry.status }))
    .slice(-props.limit)
    .reverse(),
)
</script>

<template>
  <section class="request-log" aria-labelledby="request-log-title">
    <h2 id="request-log-title" class="section-title">
      요청 기록 <span class="muted">(전체 {{ log.length }}건, 최근 {{ limit }}건)</span>
    </h2>
    <p v-if="log.length === 0" class="muted">아직 요청이 없습니다.</p>
    <ol v-else class="log-list" data-testid="request-log">
      <li v-for="item in recent" :key="item.index">
        <code>#{{ item.index }} {{ item.text }}</code> → <strong>{{ item.status }}</strong>
      </li>
    </ol>
  </section>
</template>
