import test from 'node:test'
import assert from 'node:assert/strict'
import { planSan } from './san.js'

test('full box from the in-game example: 16 x 7.68 TB carries the 256 TB box limit', () => {
  assert.deepEqual(planSan(256, 7.68), { hbaCards: 8, boxes: 1, disks: 16, sanSwitches: 2 })
})
test('small request still gets 6 disks for N+2 protection', () => {
  assert.deepEqual(planSan(10, 7.68), { hbaCards: 1, boxes: 1, disks: 6, sanSwitches: 1 })
})
test('small disks limit a box by capacity, so more boxes are needed', () => {
  // 14 data disks x 0.48 TB x 2.5 = 16.8 TB per box
  assert.deepEqual(planSan(40, 0.48), { hbaCards: 2, boxes: 3, disks: 42, sanSwitches: 1 })
})
test('above one box', () => {
  assert.equal(planSan(300, 7.68).boxes, 2)
})
test('nothing requested', () => {
  assert.equal(planSan(0, 7.68), null)
  assert.equal(planSan(NaN, 7.68), null)
})
