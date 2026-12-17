<script setup>
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { env } from '@/config/env'
import { loadWatchSource } from '@/features/watch/watchSource'
import { WATCH_NEAREST_MODES } from '@/mocks/watch/watchNearestModes'
import { WATCH_ACTUAL_MODES, WATCH_FAIL_CODES, WATCH_PREDICTION_MODES } from '@/mocks/watch/watchMockServer'

/**
 * 개발 전용 (SCRUM-119): 출하 지켜보기 mock의 시세 표시와 오류를 바꾼다.
 * - 가격 조회 꺼짐: 실측 UNAVAILABLE·offered null·목록 summary null·항목 추가 503 (계약 5·6·8장)
 * - 실측 상태: auto(시드·계산값) 또는 모든 항목을 한 상태로 (6종)
 * - 예측 상태: auto(시드 항목은 여러 상태, 새 항목은 DISABLED) 또는 모든 항목을 한 상태로 (5종)
 * - 가까운 날짜 예측(SCRUM-152): 예측이 NO_DATA·OUT_OF_RANGE인 항목이 받는 가격 예측 API 응답 (5종)
 * - 다음 요청 오류: 그룹·항목 없음은 실제로 지운 뒤 404, 그 밖의 코드는 그대로 응답
 * 바꾼 뒤 그룹 화면을 다시 열거나 새로 고치면(같은 탭) 반영된다.
 */
const SCOPES = [
  { id: 'write', label: '다음 쓰기 요청(만들기·고치기·지우기)' },
  { id: 'detail', label: '다음 그룹 상세 읽기(WG-3)' },
  { id: 'list', label: '다음 그룹 목록 읽기(WG-1)' },
]
const code = ref(WATCH_FAIL_CODES[0])
const scope = ref('write')
const priceApi = ref(true)
const actualMode = ref('auto')
const predictionMode = ref('auto')
const nearestMode = ref(WATCH_NEAREST_MODES[0].id)
const message = ref('')

async function server() {
  const source = await loadWatchSource()
  if (source.nearestMode) nearestMode.value = source.nearestMode()
  if (!source.server) message.value = 'mock 서버가 없습니다. VITE_USE_MOCK=true로 개발 서버를 시작하세요.'
  return source.server ?? null
}
onMounted(async () => {
  const s = await server()
  if (!s) return
  const now = s.settings()
  priceApi.value = now.priceApi
  actualMode.value = now.actualMode
  predictionMode.value = now.predictionMode
})
async function apply() {
  const s = await server()
  if (!s) return
  s.setPriceApi(priceApi.value)
  s.setActualMode(actualMode.value)
  s.setPredictionMode(predictionMode.value)
  ;(await loadWatchSource()).setNearestMode(nearestMode.value)
  message.value = `가격 조회 ${priceApi.value ? '켜짐' : '꺼짐'}, 실측 ${actualMode.value}, 예측 ${predictionMode.value}, 가까운 예측 ${nearestMode.value}로 바꿨어요.`
}
async function arm() {
  const s = await server()
  if (!s) return
  s.failNext(code.value, scope.value)
  message.value = `${code.value}를 ${SCOPES.find((x) => x.id === scope.value).label}에 걸었어요.`
}
async function reset() {
  const s = await server()
  if (!s) return
  s.reset()
  s.clearFail()
  s.setPriceApi(true)
  s.setActualMode('auto')
  s.setPredictionMode('auto')
  ;(await loadWatchSource()).setNearestMode(WATCH_NEAREST_MODES[0].id)
  nearestMode.value = WATCH_NEAREST_MODES[0].id
  priceApi.value = true
  actualMode.value = 'auto'
  predictionMode.value = 'auto'
  message.value = '시드 상태로 되돌렸어요.'
}
</script>

<template>
  <section aria-labelledby="watch-mock-title">
    <h2 id="watch-mock-title" class="section-title">출하 지켜보기 mock 상태</h2>
    <p v-if="!env.shipmentWatch" class="muted">출하 지켜보기 화면은 꺼져 있습니다. VITE_SHIPMENT_WATCH=true로 개발 서버를 다시 시작하세요.</p>
    <p class="muted">시드 그룹 3개는 일반 회원(목업농부) 계정에 있습니다. 다른 계정은 빈 목록에서 시작합니다.</p>
    <div class="toolbar">
      <label><input v-model="priceApi" type="checkbox" /> 서버 가격 조회 켜짐</label>
      <label>실측 <select v-model="actualMode" class="input"><option v-for="m in WATCH_ACTUAL_MODES" :key="m" :value="m">{{ m }}</option></select></label>
      <label>예측 <select v-model="predictionMode" class="input"><option v-for="m in WATCH_PREDICTION_MODES" :key="m" :value="m">{{ m }}</option></select></label>
      <label>가까운 날짜 예측 <select v-model="nearestMode" class="input"><option v-for="m in WATCH_NEAREST_MODES" :key="m.id" :value="m.id">{{ m.label }}</option></select></label>
      <button type="button" class="button button--secondary" @click="apply">표시 바꾸기</button>
    </div>
    <div class="toolbar">
      <label>오류 <select v-model="code" class="input"><option v-for="c in WATCH_FAIL_CODES" :key="c" :value="c">{{ c }}</option></select></label>
      <label>걸 곳 <select v-model="scope" class="input"><option v-for="s in SCOPES" :key="s.id" :value="s.id">{{ s.label }}</option></select></label>
      <button type="button" class="button button--secondary" @click="arm">다음 요청에 걸기</button>
      <button type="button" class="button button--secondary" @click="reset">시드 상태로 되돌리기</button>
    </div>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="env.shipmentWatch"><RouterLink to="/watch">출하 지켜보기 화면 열기</RouterLink></p>
  </section>
</template>
