import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  formatChange,
  periodRange,
  summarizePoints,
  toChartPoints,
  toLineSegments,
} from '../src/features/prices/priceFormat.js'

describe('toChartPoints: API 내림차순 → 차트 오름차순', () => {
  const api = [
    { date: '2026-11-05', price: 4300, status: 'TRADED' },
    { date: '2026-11-04', price: null, status: 'COLLECTION_FAILED' },
    { date: '2026-11-03', price: null, status: 'CLOSED' },
    { date: '2026-11-02', price: 4100, status: 'TRADED' },
    { date: '2026-11-01', price: null, status: 'MISSING' },
  ]

  it('날짜 오름차순으로 바꾸고 값 없음은 null, 상태는 그대로 둔다 (0으로 바꾸지 않음)', () => {
    const points = toChartPoints(api)
    assert.deepEqual(
      points.map((p) => p.date),
      ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'],
    )
    assert.deepEqual(
      points.map((p) => p.price),
      [null, 4100, null, null, 4300],
    )
    assert.deepEqual(
      points.map((p) => p.status),
      ['MISSING', 'TRADED', 'CLOSED', 'COLLECTION_FAILED', 'TRADED'],
    )
  })

  it('undefined·문자열 가격도 0이 아니라 null이다', () => {
    const points = toChartPoints([
      { date: '2026-11-02', price: '4100', status: 'TRADED' },
      { date: '2026-11-01', status: 'NO_TRADE' },
    ])
    assert.deepEqual(
      points.map((p) => p.price),
      [null, null],
    )
  })

  it('값 없는 날과 응답에 빠진 날짜를 사이에 두고 선을 잇지 않는다', () => {
    const points = toChartPoints([
      { date: '2026-11-10', price: 10, status: 'TRADED' },
      { date: '2026-11-09', price: 9, status: 'TRADED' },
      // 11-08 응답 없음
      { date: '2026-11-07', price: 7, status: 'TRADED' },
      { date: '2026-11-06', price: null, status: 'NO_TRADE' },
      { date: '2026-11-05', price: 5, status: 'TRADED' },
      { date: '2026-11-04', price: 4, status: 'TRADED' },
    ])
    const segments = toLineSegments(points)
    assert.deepEqual(
      segments.map((s) => s.map((p) => p.date)),
      [['2026-11-04', '2026-11-05'], ['2026-11-07'], ['2026-11-09', '2026-11-10']],
    )
  })

  it('요약은 상태별 값 없음 개수를 구분한다', () => {
    const s = summarizePoints(toChartPoints(api))
    assert.equal(s.valuedCount, 2)
    assert.deepEqual(s.statusCounts, { MISSING: 1, CLOSED: 1, COLLECTION_FAILED: 1 })
    assert.equal(s.min.price, 4100)
    assert.equal(s.last.date, '2026-11-05')
  })
})

describe('기간·변동 표기', () => {
  it('기간은 양 끝 포함 from <= to', () => {
    assert.deepEqual(periodRange('1m', '2026-11-29'), { from: '2026-10-31', to: '2026-11-29' })
  })
  it('변동값이 null이면 비교 불가 (0원으로 표시하지 않음)', () => {
    assert.deepEqual(formatChange(null, null), { text: '비교 불가', direction: 'none' })
    assert.equal(formatChange(0, 0).direction, 'flat')
    assert.equal(formatChange(-200, -4.5).text, '−200원 (−4.5%)')
  })
})
