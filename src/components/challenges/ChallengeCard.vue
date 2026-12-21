<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import UiIcon from '@/components/common/UiIcon.vue'
import { formatPeriodShort, myBadge, statusBadge, todayKst } from '@/features/challenges/challengeContract'
import ChallengeProgress from './ChallengeProgress.vue'

/**
 * 챌린지 카드 (v5.1, SCRUM-133). 767px 이하는 왼쪽 72px 사진 + 글, 768px 이상은 위에 사진을 둔 세로 카드다(challenge.css).
 * 카드 전체가 누르는 영역이고 링크는 제목 하나다(게시판 카드와 같은 방식).
 * 삭제된 챌린지(deleted)는 상세로 갈 수 없으므로 링크 없이 "삭제된 챌린지"로 표시한다(내 챌린지 목록에만 나온다).
 * 상태·내 참여는 색만이 아니라 글자로도 보인다.
 */
const props = defineProps({
  challenge: { type: Object, required: true },
  today: { type: String, default: () => todayKst() },
  /** 상세 주소에 넘길 목록 query (상세의 "챌린지 목록"이 보던 탭·페이지로 돌아간다) */
  query: { type: Object, default: () => ({}) },
})
const c = computed(() => props.challenge)
const status = computed(() => statusBadge(c.value))
const mine = computed(() => myBadge(c.value))
const period = computed(() => formatPeriodShort(c.value.startDate, c.value.endDate, props.today))
const showProgress = computed(() => c.value.my !== null)
const hint = computed(() => {
  if (c.value.my !== null || c.value.deleted) return ''
  if (c.value.status === 'ONGOING') return '참여하면 하루 한 번 인증할 수 있어요'
  return c.value.status === 'UPCOMING' ? '시작 전에도 미리 참여할 수 있어요' : ''
})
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
    <div class="ch-card__cover">
      <img v-if="c.imageUrl && !c.deleted" :src="c.imageUrl" alt="" loading="lazy" class="ch-card__img" />
      <template v-else>
        <UiIcon name="image" />
        <span class="visually-hidden">대표 이미지 없음</span>
      </template>
    </div>
    <div class="ch-card__body">
      <p class="ch-card__badges">
        <span v-if="!c.deleted" class="ch-badge" :class="`ch-badge--${status.key}`" data-testid="status-badge">{{ status.key === 'upcoming' ? '예정' : status.label }}</span>
        <span v-else class="ch-badge ch-badge--ended">종료</span>
        <span class="ch-badge ch-badge--type">영농 인증</span>
        <span v-if="mine" class="ch-badge" :class="`ch-badge--my-${mine.key}`" data-testid="my-badge">{{ mine.label }}</span>
      </p>
      <h3 class="ch-card__title">
        <RouterLink v-if="!c.deleted" class="ch-card__link" :to="{ name: 'challenge-detail', params: { challengeId: c.challengeId }, query }">{{ c.title }}</RouterLink>
        <template v-else>{{ c.title }}</template>
      </h3>
      <p v-if="c.deleted" class="ch-card__meta">관리자가 삭제해서 상세는 볼 수 없어요. 내 인증 기록은 남아 있어요.</p>
      <template v-else>
        <p class="ch-card__meta">{{ period }}<span class="only-narrow">, </span><span class="only-wide"> · </span>목표 {{ c.goalCount }}회</p>
        <p class="ch-card__people">참여자 {{ c.participantCount }}명</p>
      </template>
    </div>
    <ChallengeProgress
      v-if="showProgress"
      variant="summary"
      :goal="c.goalCount"
      :count="c.my.checkinCount"
      :label="`내 달성도 · ${mine?.label ?? ''}`"
      :tone="progressTone"
    />
    <p v-else-if="hint" class="ch-card__hint">{{ hint }}</p>
  </li>
</template>
