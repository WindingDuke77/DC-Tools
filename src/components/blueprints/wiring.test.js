// Wiring rules, checked against the ports read from the game and the blueprint the game itself saved.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { catalogue, fits, newDevice } from './catalogue.js'
import { HOLDERS, cableAt, connect, disconnect, holderDepth, holderIndex, moduleAt, plugOf, portDepth, portIndex, portRows, portsOf, removeDevice, reroute, setCard, setModule, sharedPlug, step, tidyRoute, whyNot, wireServers } from './wiring.js'
import { example, fromPlannerRack } from './share.js'
import { plan } from '../rack-calculator/engine/plan.js'
import { cleanBlueprint, listBlueprints } from './blueprintModel.js'
import { openSave } from '../save-editor/saveModel.js'

const game = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))
const items = catalogue(game)
const pick = (name, position) => newDevice(items.find((item) => item.name === name), position)
const rack = () => ({
  displayName: 'Test', price: 0, hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, sfps: [], cables: [],
  devices: [pick('System X server 3U', 0), pick(game.switches.access.name, 3), pick(game.switches.sfp4.name, 4), pick(game.switches.aggregation.name, 5), pick(game.storage.box.name, 6), pick(game.storage.switch.name, 9)],
})
const end = (blueprint, deviceIndex, port) => ({ deviceIndex, port: portsOf(blueprint.devices[deviceIndex])[port] })

test('every device in the catalogue has its ports, and they are where the game put them', () => {
  for (const item of items) assert.ok(portsOf(item).length >= 2, item.name)
  assert.deepEqual([portsOf(pick(game.switches.access.name, 0)).length, portsOf(pick(game.switches.core.name, 0)).length, portsOf(pick(game.patchPanels[0].name, 0)).length], [16, 32, 36])
  // The blueprint saved by the game names the same ports: both modules and both cable ends are found.
  const [saved] = listBlueprints(openSave(new Uint8Array(fs.readFileSync(new URL('../../lib/nrbf/fixtures/blueprint-sample.save', import.meta.url)))))
  for (const s of saved.sfps) assert.ok(portIndex(saved.devices[s.deviceIndex], s.portLocalPos) >= 0)
  const [cable] = saved.cables
  assert.deepEqual([portIndex(saved.devices[cable.deviceIndexA], cable.portLocalPosA), portIndex(saved.devices[cable.deviceIndexB], cable.portLocalPosB)], [0, 0])
})

test('cables join matching ports only', () => {
  let b = rack()
  b = connect(b, game, end(b, 0, 0), end(b, 1, 0))
  assert.equal(cableAt(b, 0, portsOf(b.devices[0])[0]), 0)
  assert.equal(whyNot(b, game, end(b, 0, 0), end(b, 1, 1)), 'One of those ports already has a cable')
  assert.equal(whyNot(b, game, end(b, 0, 1), end(b, 0, 1)), 'A cable needs two different ports')
  assert.throws(() => setModule(b, game, 2, portsOf(b.devices[2])[0], 3), /does not fit/)

  // An RJ45 module makes the cage a copper port; a fibre one does not take copper.
  b = setModule(b, game, 2, portsOf(b.devices[2])[0], 0)
  assert.equal(plugOf(b, game, 2, portsOf(b.devices[2])[0]), 'rj45')
  b = connect(b, game, end(b, 0, 1), end(b, 2, 0))
  b = setModule(b, game, 2, portsOf(b.devices[2])[1], 1)
  assert.equal(whyNot(b, game, end(b, 1, 5), end(b, 2, 1)), 'Copper does not plug into fibre')
  // Swapping the module under a cable for another kind takes the cable out; the same kind keeps it.
  assert.equal(setModule(b, game, 2, portsOf(b.devices[2])[0], 0).cables.length, 2)
  assert.equal(setModule(b, game, 2, portsOf(b.devices[2])[0], 1).cables.length, 1)
  assert.equal(setModule(b, game, 2, portsOf(b.devices[2])[0], null).sfps.length, 1)

  // Fibre to fibre, four-lane to four-lane and storage to storage.
  const sfp = portsOf(b.devices[3]).findIndex((p) => p.type === 'sfp'), qsfp = portsOf(b.devices[3]).findIndex((p) => p.type === 'qsfp')
  b = setModule(b, game, 3, portsOf(b.devices[3])[sfp], 2)
  b = connect(b, game, end(b, 2, 1), end(b, 3, sfp))
  b = setModule(setModule(b, game, 3, portsOf(b.devices[3])[qsfp], 3), game, 3, portsOf(b.devices[3])[qsfp + 1], 3)
  b = connect(b, game, end(b, 3, qsfp), end(b, 3, qsfp + 1))
  b = connect(b, game, end(b, 4, 0), end(b, 5, 0))
  assert.deepEqual([b.sfps.length, b.cables.length], [5, 5])
  // What the page builds passes the save model's own check unchanged.
  assert.deepEqual(cleanBlueprint(b), b)
  assert.equal(disconnect(b, 0).cables.length, 4)
})

test('removing a device takes its modules and cables and renumbers the rest', () => {
  let b = rack()
  b = connect(b, game, end(b, 0, 0), end(b, 1, 0))
  b = setModule(b, game, 2, portsOf(b.devices[2])[0], 0)
  b = connect(b, game, end(b, 1, 1), end(b, 2, 0))
  b = connect(b, game, end(b, 4, 0), end(b, 5, 0))
  const out = removeDevice(b, 0)
  assert.equal(out.devices.length, 5)
  assert.deepEqual(out.cables.map((c) => [c.deviceIndexA, c.deviceIndexB]), [[0, 1], [3, 4]])
  assert.deepEqual(out.sfps.map((s) => s.deviceIndex), [1])
  assert.ok(moduleAt(out, 1, portsOf(out.devices[1])[0]))
  assert.deepEqual(cleanBlueprint(out), out)
})

test('a device steps through its neighbours and stops at the ends of the rack', () => {
  const devices = [pick('System X server 3U', 0), pick(game.switches.access.name, 3), pick('RISC server 7U', 6)]
  const tops = (list) => list.map((d) => d.positionIndex)
  // Down past the 1U switch: the two trade places.
  assert.deepEqual(tops(step(devices, 0, 1, 47)), [1, 0, 6])
  // The switch moves into the gap, then swaps with the 7U server below it.
  const gap = step(devices, 1, 1, 47)
  assert.deepEqual(tops(gap), [0, 4, 6])
  const past = step(step(gap, 1, 1, 47), 1, 1, 47)
  assert.deepEqual(tops(past), [0, 12, 5])
  assert.equal(step(devices, 0, -1, 47), devices)
  assert.equal(step([pick('RISC server 7U', 40)], 0, 1, 47)[0].positionIndex, 40)
  // Nothing ever overlaps or leaves the rack on the way.
  let list = devices
  for (let n = 0; n < 60; n++) {
    list = step(list, n % 3, n % 5 < 3 ? 1 : -1, 47)
    list.forEach((d, i) => assert.ok(fits(list, d.positionIndex, d.sizeInU, i), `step ${n}`))
  }
})

test('servers are cabled to the nearest switch with a free port, once', () => {
  const devices = [pick(game.switches.access.name, 0), ...Array.from({ length: 5 }, (_, i) => pick('System X server 3U', 1 + i * 3)), pick(game.switches.sfp4.name, 16)]
  let b = { displayName: 'Auto', price: 0, hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, sfps: [], cables: [], devices }
  // The 4 x SFP switch has no module, so only the 16-port switch can take copper.
  const first = wireServers(b, game)
  assert.deepEqual([first.run, first.left, first.blueprint.cables.length], [5, 0, 5])
  assert.ok(first.blueprint.cables.every((c) => c.deviceIndexB === 0))
  assert.deepEqual(wireServers(first.blueprint, game).run, 0)
  // With no switch at all, every server is left over.
  b = { ...b, devices: devices.slice(1, 4) }
  assert.deepEqual([wireServers(b, game).run, wireServers(b, game).left], [0, 3])
})

test('the first customer\'s planner rack becomes a wired blueprint: one switch, eight servers, eight cables', () => {
  const [rack] = plan(game, { customers: [{ id: 0 }] }).racks
  const b = fromPlannerRack(game, rack, 'Bermuda rack')
  assert.deepEqual([b.devices.length, b.devices[0].kind, b.cables.length, b.sfps.length], [9, 1, 8, 0])
  assert.deepEqual(cleanBlueprint({ ...b, price: 0 }), { ...b, price: 0 })
})

test('the example rack is the one proven in the game: 8 devices, 6 modules, 7 cables', () => {
  const b = example(game)
  assert.deepEqual([b.devices.length, b.sfps.length, b.cables.length], [8, 6, 7])
  assert.deepEqual(cleanBlueprint({ ...b, price: 0 }), { ...b, price: 0 })
})

test('cables route through the rack\'s holders the way the game stores it', () => {
  // 22 holders a side, in two columns at 11 heights, spread between positions 3 and 39.
  assert.deepEqual([HOLDERS.length, HOLDERS.filter((h) => h.side === 'left' && h.column === 0).length], [44, 11])
  const depths = HOLDERS.filter((h) => h.side === 'left' && h.column === 0).map((h) => Math.round(holderDepth(h)))
  assert.deepEqual([depths[0], depths.at(-1)], [3, 38])
  // The blueprint routed in the game passes the left rail's inner holders: the lowest, then the fifth from the top.
  const [routed] = listBlueprints(openSave(new Uint8Array(fs.readFileSync(new URL('../../lib/nrbf/fixtures/blueprint-routed.save', import.meta.url)))))
  assert.deepEqual(routed.cables[0].waypointRackLocalPos.map((p) => { const h = HOLDERS[holderIndex(p)]; return [h.side, h.column, h.level] }), [['left', 0, 10], ['left', 0, 4]])

  // A server at the top to a switch far below goes out to the rail and back; neighbours need no holder.
  const devices = [pick('System X server 3U', 0), pick(game.switches.access.name, 3), pick(game.switches.access.name, 30)]
  let b = { displayName: 'Route', price: 0, hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, sfps: [], cables: [], devices }
  assert.deepEqual(tidyRoute(b, end(b, 0, 0), end(b, 1, 0)), [])
  b = connect(b, game, end(b, 0, 0), end(b, 2, 0))
  const levels = b.cables[0].waypointRackLocalPos.map((p) => HOLDERS[holderIndex(p)]).map((h) => [h.side, h.level])
  assert.deepEqual(levels, [['left', 0], ['left', 8]])
  assert.deepEqual(reroute(b, 0, 'straight').cables[0].waypointRackLocalPos, [])
  assert.ok(reroute(b, 0, 'right').cables[0].waypointRackLocalPos.every((p) => HOLDERS[holderIndex(p)].side === 'right'))
  assert.deepEqual(cleanBlueprint(b), b)
})

test('a cable fits the module an empty cage needs', () => {
  let b = rack()
  const sfp = portsOf(b.devices[3]).findIndex((port) => port.type === 'sfp'), qsfp = portsOf(b.devices[3]).findIndex((port) => port.type === 'qsfp')
  // Copper into an empty cage: an RJ45 module. Cage to cage: fibre at both ends. QSFP cages take their own module.
  assert.equal(sharedPlug(b, game, end(b, 0, 1), end(b, 2, 0)), 'rj45')
  b = connect(b, game, end(b, 0, 1), end(b, 2, 0))
  assert.equal(moduleAt(b, 2, portsOf(b.devices[2])[0]).sfpType, game.modules.sfpRj45.itemId)
  b = connect(b, game, end(b, 2, 1), end(b, 3, sfp))
  assert.deepEqual([moduleAt(b, 2, portsOf(b.devices[2])[1]).sfpType, moduleAt(b, 3, portsOf(b.devices[3])[sfp]).sfpType], [game.modules.sfpFiber10.itemId, game.modules.sfpFiber10.itemId])
  b = connect(b, game, end(b, 3, qsfp), end(b, 3, qsfp + 1))
  assert.deepEqual([b.sfps.length, b.cables.length], [5, 3])
  // A cage that already holds a module keeps it, and decides what the other end gets.
  b = setModule(b, game, 2, portsOf(b.devices[2])[2], game.modules.sfpFiber25.itemId)
  b = connect(b, game, end(b, 2, 2), end(b, 3, sfp + 1))
  assert.equal(moduleAt(b, 2, portsOf(b.devices[2])[2]).sfpType, game.modules.sfpFiber25.itemId)
  assert.equal(whyNot(b, game, end(b, 2, 3), end(b, 3, qsfp + 2)), 'An SFP port does not plug into a QSFP port')
  assert.equal(whyNot(b, game, end(b, 0, 0), end(b, 3, qsfp + 2)), 'Copper does not plug into a QSFP port')
})

test('no device draws more than two rows of ports to a position', () => {
  // The SFP and QSFP cages of one switch sit a few millimetres apart in height, and still count as one row.
  for (const item of items) {
    const device = newDevice(item, 0)
    assert.ok(portRows(device) <= 2 * device.sizeInU, item.name)
    for (const port of portsOf(device)) assert.ok(portDepth(device, port) > 0 && portDepth(device, port) < device.sizeInU, item.name)
  }
})

test('an HBA card adds two storage ports, and a cable that goes takes its modules', () => {
  // On every server that takes a card, its ports sit on the same row as the server's own.
  for (const item of items.filter((i) => i.hba)) {
    const device = { ...newDevice(item, 0), hasHBA: true }
    assert.deepEqual(portsOf(device).map((p) => p.type), ['rj45', 'rj45', 'san', 'san'], item.name)
    assert.equal(portRows(device), portRows(newDevice(item, 0)), item.name)
  }
  let b = setCard(rack(), 0, true)
  b = connect(b, game, end(b, 0, 2), end(b, 5, 0))
  b = connect(b, game, end(b, 2, 1), end(b, 3, portsOf(b.devices[3]).findIndex((p) => p.type === 'sfp')))
  assert.deepEqual([b.cables.length, b.sfps.length], [2, 2])
  assert.deepEqual(cleanBlueprint(b), b)
  assert.equal(whyNot(b, game, end(b, 0, 3), end(b, 1, 0)), 'Storage fibre does not plug into copper')
  assert.deepEqual([disconnect(b, 1).cables.length, disconnect(b, 1).sfps.length], [1, 0])
  // Taking the card out takes the cable in its port, and leaves the other.
  b = setCard(b, 0, false)
  assert.deepEqual([b.devices[0].hasHBA, b.cables.length, portsOf(b.devices[0]).length], [false, 1, 2])
})
