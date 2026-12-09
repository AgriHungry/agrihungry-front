<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  formatPeriod,
  myBadge,
  statusBadge,
} from '@/features/challenges/challengeContract'
import ChallengeProgress from './ChallengeProgress.vue'

/**
 * 챌린지 카드 (시안 CH-M2·CH-M3). 카드 전체가 누르는 영역이고 링크는 제목 하나다(게시판 카드와 같은 방식).
 * 삭제된 챌린지(deleted)는 상세로 갈 수 없으므로 링크 없이 "삭제된 챌린지"로 표시한다(내 챌린지 목록에만 나온다).
 * 상태·내 참여는 색만이 아니라 글자로도 보인다.
 */
const props = defineProps({
  challenge: { type: Object, required: true },
})
const c = computed(() => props.challenge)
const status = computed(() => statusBadge(c.value))
const mine = computed(() => myBadge(c.value))
const period = computed(() => formatPeriod(c.value.startDate, c.value.endDate))
const showProgress = computed(() => c.value.my !== null)
const progressTone = computed(() => {
  const s = c.value.my?.status
  return s === 'COMPLETED' ? 'done' : s === 'FAILED' || s === 'QUIT' ? 'muted' : 'default'
})
</script>

<template>
  <li
    class="ch-card"
    :class="[`ch-card--${mine ? mine.key : c.status.toLowerCase()}`, { 'ch-card--linked': !c.deleted }]"
    :data-challenge-id="c.challengeId"
  >
    <div v-if="!c.deleted" class="ch-card__cover" :class="{ 'ch-card__cover--empty': !c.imageUrl }">
      <img v-if="c.imageUrl" :src="c.imageUrl" alt="" loading="lazy" class="ch-card__img" />
      <span v-else class="ch-card__placeholder">대표 이미지 없음</span>
    </div>
    <p class="ch-card__badges">
      <span class="ch-badge ch-badge--type">영농 인증</span>
      <span v-if="mine" class="ch-badge" :class="`ch-badge--my-${mine.key}`" data-testid="my-badge">{{ mine.label }}</span>
      <span v-if="!c.deleted" class="ch-badge" :class="`ch-badge--${status.key}`" data-testid="status-badge">{{ status.label }}</span>
      <span v-else class="ch-badge ch-badge--ended">종료</span>
    </p>
    <h3 class="ch-card__title">
      <RouterLink v-if="!c.deleted" class="ch-card__link" :to="{ name: 'challenge-detail', params: { challengeId: c.challengeId } }">{{ c.title }}</RouterLink>
      <template v-else>{{ c.title }}</template>
    </h3>
    <p v-if="c.deleted" class="ch-card__meta">관리자가 삭제해서 상세는 볼 수 없어요. 내 인증 기록은 남아 있어요.</p>
    <p v-else class="ch-card__meta">{{ period }} · 목표 {{ c.goalCount }}회 · 참여자 {{ c.participantCount }}명</p>
    <ChallengeProgress
      v-if="showProgress"
      :goal="c.goalCount"
      :count="c.my.checkinCount"
      :label="`내 달성도 · ${mine?.label ?? ''}`"
      :tone="progressTone"
    />
  </li>
</template>
