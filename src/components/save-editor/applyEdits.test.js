// The form-to-save step, on a save from before game 1.2 (the fixture) and on the save shipped with the site.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { NO_EDITS, applyEdits } from './applyEdits.js'
import { describe, openSave, saveBytes } from './saveModel.js'
import { root } from '../../lib/nrbf/nrbf.js'

const base = new Uint8Array(fs.readFileSync(new URL('../../lib/nrbf/fixtures/base-pre-1.2.save', import.meta.url)))
const { wallUids } = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))

test('an untouched form gives back the same bytes and reports no change', () => {
  const out = applyEdits(base, NO_EDITS, wallUids)
  assert.deepEqual([out.notes, out.changes], [[], []])
  // Nothing is written or compared for it: the bytes are the ones given.
  assert.equal(out.bytes, base)
  assert.deepEqual(applyEdits(base, { ...NO_EDITS }, wallUids).bytes, base)
})

test('edits change what was asked and nothing else', () => {
  const before = describe(openSave(base))
  const out = applyEdits(base, { ...NO_EDITS, coins: '12345.5', saveName: 'Renamed', unlockAll: 'unlock', unlocks: { [before.unlocks[0].key]: false }, walls: 'open', clearTutorials: true }, wallUids)
  const after = describe(openSave(out.bytes))
  assert.deepEqual([after.coins, after.saveName, after.xp, after.reputation, after.wallPrice], [12345.5, 'Renamed', before.xp, before.reputation, before.wallPrice])
  assert.deepEqual([after.unlocks.filter((u) => u.unlocked).length, after.unlocks[0].unlocked], [before.unlocks.length - 1, false])
  assert.deepEqual([after.walls.open, after.objectives.tutorial.length], [before.walls.total, 0])
  assert.ok(out.notes.length >= 4)
  // Every reported difference belongs to one of the edits made.
  assert.ok(out.changes.every((c) => /^(playerData\.(coins|activeObjectives)|nameOfSave|shopItemUnlockStates|isWallOpened|openedWallUIDs)/.test(c.path)), JSON.stringify(out.changes.slice(0, 5)))
})

test('a repair that could not be made is said, even when nothing changes', () => {
  // One broken device and no working one of its class to take a break timer from.
  const model = openSave(base), save = root(model)
  const meta = { name: 'SwitchSaveData', sys: false, lib: save.meta.lib, members: [{ name: 'isBroken', kind: 0, detail: 1 }, { name: 'timeToBrake', kind: 0, detail: 8 }] }
  save.vals[save.meta.members.findIndex((member) => member.name === 'modItemData')] = { t: 'obj', id: ++model.lastId, meta, vals: [true, 0] }
  const out = applyEdits(saveBytes(model), { ...NO_EDITS, repairAll: true }, wallUids)
  assert.deepEqual(out.changes, [])
  assert.equal(out.notes.length, 1)
  assert.match(out.notes[0], /^Repaired 0 devices; 1 left broken/)
})

test('an impossible edit is refused with a reason', () => {
  assert.throws(() => applyEdits(base, { ...NO_EDITS, unlocks: { 'no-such-key': true } }, wallUids), /no shop unlock "no-such-key"/)
  assert.throws(() => applyEdits(new Uint8Array([1, 2, 3]), NO_EDITS, wallUids))
})

test('walls can be opened one area at a time, and an area the save lacks is refused', () => {
  const ground = { name: 'ground floor', start: 0, count: 306 }
  const second = { name: 'second floor', start: 306, count: 324 }
  const before = describe(openSave(base))
  const out = applyEdits(base, { ...NO_EDITS, wallAreas: { 'ground floor': 'open' } }, wallUids, [ground, second])
  assert.equal(describe(openSave(out.bytes)).walls.open, Math.min(306, before.walls.total))
  assert.ok(out.changes.every((c) => /^(isWallOpened|openedWallUIDs)/.test(c.path)))
  // That save is from before the second floor.
  assert.throws(() => applyEdits(base, { ...NO_EDITS, wallAreas: { 'second floor': 'open' } }, wallUids, [ground, second]), /no second floor/)
})

test('the save shipped with the site is a new game from 1.2 and takes every area edit', () => {
  const shipped = new Uint8Array(fs.readFileSync(new URL('../../../public/base.save', import.meta.url)))
  const game = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))
  const about = describe(openSave(shipped))
  assert.deepEqual([about.coins, about.xp, about.walls.total, about.walls.open, about.walls.hasIdList, about.unlocks.length], [20000, 0, wallUids.length, 0, true, game.shopUnlocks.length + 1])
  assert.deepEqual(applyEdits(shipped, { ...NO_EDITS }, wallUids).bytes, shipped)
  const [ground, second] = game.building.floors
  const areas = [{ name: 'ground floor', start: 0, count: ground.walls }, { name: 'second floor', start: ground.walls, count: second.walls }, { name: 'DMZ', start: ground.walls + second.walls, count: 1 }]
  const out = applyEdits(shipped, { ...NO_EDITS, unlockAll: 'unlock', wallAreas: { 'second floor': 'open', DMZ: 'open' } }, wallUids, areas)
  const after = describe(openSave(out.bytes))
  assert.deepEqual([after.walls.open, after.walls.states[0], after.walls.states.at(-1), after.unlocks.every((u) => u.unlocked)], [second.walls + 1, false, true, true])
})
