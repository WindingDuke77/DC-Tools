// The form-to-save step on the save shipped with the site.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { NO_EDITS, applyEdits } from './applyEdits.js'
import { describe, openSave } from './saveModel.js'

const base = new Uint8Array(fs.readFileSync(new URL('../../../public/base.save', import.meta.url)))
const { wallUids } = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))

test('an untouched form gives back the same bytes and reports no change', () => {
  const out = applyEdits(base, NO_EDITS, wallUids)
  assert.deepEqual([out.notes, out.changes], [[], []])
  assert.deepEqual(out.bytes, base)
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

test('an impossible edit is refused with a reason', () => {
  assert.throws(() => applyEdits(base, { ...NO_EDITS, technicians: { 99: true } }, wallUids), /Technician slot 99 does not exist/)
  assert.throws(() => applyEdits(new Uint8Array([1, 2, 3]), NO_EDITS, wallUids))
})
