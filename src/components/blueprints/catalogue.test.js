// The blueprint catalogue and its rules, against the game data and the three blueprints priced in the game.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { RACK_POSITIONS, catalogue, firstFree, fits, itemOf, newDevice, priceOf, usedU } from './catalogue.js'

const game = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))
const items = catalogue(game)
const pick = (name) => items.find((item) => item.name === name)

test('every shop device for a rack is listed once, with the number the game stores for it', () => {
  assert.equal(items.length, 8 + 6 + game.patchPanels.length + 2)
  assert.equal(new Set(items.map((item) => `${item.kind}:${item.prefabID}`)).size, items.length)
  assert.deepEqual([pick('System X server 3U').prefabID, pick('System X server 3U').sizeU, pick('System X server 3U').hba], [0, 3, true])
  assert.equal(pick('GPU server 7U').hba, false)
  assert.equal(itemOf(items, { kind: 1, prefabID: 1 }).name, game.switches.sfp4.name)
})

test('devices stack from the top and never overlap or leave the rack', () => {
  const server = pick('System X server 3U'), devices = []
  devices.push(newDevice(server, firstFree(devices, 3)))
  devices.push(newDevice(server, firstFree(devices, 3)))
  assert.deepEqual(devices.map((d) => d.positionIndex), [0, 3])
  assert.equal(fits(devices, 2, 1), false)
  assert.equal(fits(devices, 6, 1), true)
  assert.equal(fits(devices, RACK_POSITIONS - 2, 3), false)
  // Moving the first server down by one is allowed past itself but not into the second.
  assert.equal(fits(devices, 1, 3, 0), false)
  assert.equal(fits(devices, 6, 3, 0), true)
  assert.equal(usedU(devices), 6)
  assert.equal(firstFree(Array.from({ length: 15 }, (_, i) => newDevice(server, i * 3)), 3), -1)
})

test('prices match the three blueprints saved in the game: 780, 1,260 and 2,700', () => {
  const at = (name, position) => newDevice(pick(name), position)
  const first = [at('System X server 3U', 0), at(game.switches.access.name, 3)]
  assert.equal(priceOf(game, items, first), 780)
  assert.equal(priceOf(game, items, [...first, at('System X server 3U', 4)]), 1260)
  const box = at(game.storage.box.name, 10)
  box.diskSlots[0] = box.diskSlots[1] = 0
  const third = [...first, at('System X server 3U', 4), at(game.switches.sfp4.name, 7), box]
  third[0].hasHBA = true
  assert.equal(priceOf(game, items, third), 2700)
})
