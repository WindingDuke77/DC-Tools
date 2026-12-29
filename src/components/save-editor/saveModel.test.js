// Run with: node --test src/lib/nrbf src/components/save-editor
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { root, has, get, values, objectsByClass } from '../../lib/nrbf/nrbf.js'
import {
  openSave, saveBytes, describe, verify, setCoins, setXp, setReputation, setWallPrice, setUnlock, unlockAll, lockAll,
  setWall, openAllWalls, closeAllWalls, setCommandCentre, repairAll, resetWear, powerOnAll,
  resetCustomerTimers, resolveServiceRequests, clearTutorials, setSaveName, fullTimer,
} from './saveModel.js'

const baseSave = new Uint8Array(fs.readFileSync(new URL('../../lib/nrbf/fixtures/base-pre-1.2.save', import.meta.url)))
const { wallUids } = JSON.parse(fs.readFileSync(new URL('../../data/game.json', import.meta.url), 'utf8'))
// The game's own saves, when this machine has them. They are only ever read.
const savesDir = process.env.DATACENTER_SAVES ?? path.join(os.homedir(), 'AppData', 'LocalLow', 'Waseku', 'Data Center', 'saves')
const noSaves = !fs.existsSync(savesDir) && 'no saves folder on this machine'

// Applies edits to a copy of a save and returns what verify() finds changed, with the edits' own reports.
function edited(bytes, ...edits) {
  const model = openSave(bytes)
  const reports = edits.map((edit) => edit(model))
  const output = saveBytes(model)
  return { changes: verify(bytes, output), reports, output, model }
}
const paths = (changes) => changes.map((change) => change.path)
const unchanged = (bytes, output) => assert.equal(Buffer.compare(output, bytes), 0, 'the save should be byte for byte as it was')

test('describe reports what base.save holds', () => {
  const about = describe(openSave(baseSave))
  assert.equal(about.version, 7)
  assert.equal(about.knownVersion, true)
  assert.equal(about.saveName, 'Base')
  assert.deepEqual([about.coins, about.xp, about.reputation, about.wallPrice], [20000, 0, 0, 1000])
  assert.equal(about.unlocks.length, 29)
  assert.ok(about.unlocks.every((unlock) => unlock.unlocked === false))
  assert.deepEqual({ ...about.walls, states: about.walls.states.length }, { total: 306, open: 0, states: 306, hasIdList: false })
  assert.deepEqual(about.technicians, new Array(7).fill(false))
  assert.deepEqual(about.commandCentre, { level: 0, autoRepairMode: -1, autoClearWarnings: false })
  assert.deepEqual(about.devices, [])
  assert.equal(about.repairJobs, 0)
  assert.deepEqual(about.customers, [])
  assert.equal(about.serviceRequests, null)
  assert.deepEqual(about.objectives, { tutorial: [0, 2, 4, 6], app: 0 })
})

test('player numbers are stored as exact float32 and nothing else changes', () => {
  const { changes, reports } = edited(baseSave, (m) => setCoins(m, 123456.789), (m) => setXp(m, 5000), (m) => setReputation(m, 0.1))
  assert.deepEqual(changes, [
    { path: 'playerData.coins', from: 20000, to: Math.fround(123456.789) },
    { path: 'playerData.xp', from: 0, to: 5000 },
    { path: 'playerData.reputation', from: 0, to: Math.fround(0.1) },
  ])
  assert.deepEqual(reports.map((report) => [report.edit, report.count]), [['setCoins', 1], ['setXp', 1], ['setReputation', 1]])
  assert.match(reports[0].text, /^Money: 20000 to 123456\.7/)
})

test('numbers that are not finite float32 values are refused and leave the save alone', () => {
  const model = openSave(baseSave)
  for (const bad of [NaN, Infinity, -Infinity, 1e39, '5', null, undefined]) {
    for (const edit of [setCoins, setXp, setReputation, setWallPrice]) assert.throws(() => edit(model, bad), /finite number/)
  }
  unchanged(baseSave, saveBytes(model))
})

test('wall price', () => {
  const { changes } = edited(baseSave, (m) => setWallPrice(m, 2500.5))
  assert.deepEqual(changes, [{ path: 'wallPrice', from: 1000, to: 2500.5 }])
})

test('shop unlocks: one key, all, and back', () => {
  const key = describe(openSave(baseSave)).unlocks[3].key
  assert.deepEqual(edited(baseSave, (m) => setUnlock(m, key, true)).changes, [{ path: `shopItemUnlockStates.${key}`, from: false, to: true }])
  const all = edited(baseSave, unlockAll)
  assert.equal(all.changes.length, 29)
  assert.ok(all.changes.every((change) => change.path.startsWith('shopItemUnlockStates.') && change.from === false && change.to === true))
  assert.equal(all.reports[0].count, 29)
  unchanged(baseSave, edited(baseSave, unlockAll, lockAll).output)
  assert.throws(() => setUnlock(openSave(baseSave), 'no-such-key', true), /no shop unlock "no-such-key"/)
  assert.throws(() => setUnlock(openSave(baseSave), key, 1), /true or false/)
})

test('walls on a save that has only the flags', () => {
  assert.deepEqual(edited(baseSave, (m) => setWall(m, 5, true)).changes, [{ path: 'isWallOpened[5]', from: 0, to: 1 }])
  const all = edited(baseSave, (m) => openAllWalls(m))
  assert.equal(all.changes.length, 306)
  assert.ok(all.changes.every((change) => /^isWallOpened\[\d+\]$/.test(change.path) && change.to === 1))
  assert.match(all.reports[0].text, /306 of 306 now open/)
  unchanged(baseSave, edited(baseSave, (m) => openAllWalls(m), (m) => closeAllWalls(m)).output)
  assert.throws(() => setWall(openSave(baseSave), 306, true), /Wall 306 does not exist/)
  assert.throws(() => setWall(openSave(baseSave), 1.5, true), /does not exist/)
})

test('command centre', () => {
  const { changes, reports } = edited(baseSave, (m) => setCommandCentre(m, { level: 3, autoRepairMode: 2, autoClearWarnings: true }))
  assert.deepEqual(changes, [
    { path: 'commandCenterLevel', from: 0, to: 3 },
    { path: 'commandCenterAutoRepairMode', from: -1, to: 2 },
    { path: 'commandCenterAutoClearWarnings', from: false, to: true },
  ])
  assert.equal(reports[0].count, 3)
  assert.deepEqual(edited(baseSave, (m) => setCommandCentre(m, { level: 1 })).changes, [{ path: 'commandCenterLevel', from: 0, to: 1 }])
  assert.throws(() => setCommandCentre(openSave(baseSave), { levle: 1 }), /Unknown command centre setting "levle"/)
})

test('device and customer edits change nothing on a save with no devices or customers', () => {
  const wear = { server: { timeToBrake: 40000, eolTime: 20000 }, switch: { timeToBrake: 40000 } }
  const { output, reports } = edited(baseSave, repairAll, (m) => resetWear(m, wear), powerOnAll, resetCustomerTimers)
  unchanged(baseSave, output)
  assert.deepEqual(reports.map((report) => report.count), [0, 0, 0, 0])
})

// base.save with hand-made devices in it: { className: [[isBroken, timeToBrake], ...] }. They hang off a member
// that no edit reads, as a plain array.
function withDevices(classes) {
  const model = openSave(baseSave), save = root(model)
  const items = Object.entries(classes).flatMap(([name, devices]) => {
    const meta = { name, sys: false, lib: save.meta.lib, members: [{ name: 'isBroken', kind: 0, detail: 1 }, { name: 'timeToBrake', kind: 0, detail: 8 }] }
    return devices.map((vals) => ({ t: 'obj', id: ++model.lastId, meta, vals }))
  })
  save.vals[save.meta.members.findIndex((member) => member.name === 'modItemData')] = { t: 'oarr', id: ++model.lastId, n: items.length, strings: false, items }
  return saveBytes(model)
}
const devicesOf = (model, name) => objectsByClass(model).get(name).map((device) => [get(model, device, 'isBroken'), get(model, device, 'timeToBrake')])

test('repair gives a device the highest timer among the working ones of its class, and leaves a class with none broken', () => {
  const bytes = withDevices({ SwitchSaveData: [[true, 0], [false, 300], [false, 900], [true, 0]], ServerSaveData: [[true, 0]] })
  const { changes, reports, model } = edited(bytes, repairAll)
  assert.deepEqual(devicesOf(model, 'SwitchSaveData'), [[false, 900], [false, 300], [false, 900], [false, 900]])
  assert.deepEqual(devicesOf(model, 'ServerSaveData'), [[true, 0]])
  assert.deepEqual([reports[0].count, reports[0].left], [2, 1])
  assert.match(reports[0].text, /^Repaired 2 devices; 1 left broken/)
  assert.equal(changes.length, 4)
  assert.ok(paths(changes).every((changedPath) => /^modItemData\[[03]\]\.(isBroken|timeToBrake)$/.test(changedPath)))
})

test('verify answers the same on every call for one original, and tells originals apart', () => {
  const { output } = edited(baseSave, (m) => setCoins(m, 5))
  const expected = [{ path: 'playerData.coins', from: 20000, to: 5 }]
  assert.deepEqual(verify(baseSave, output), expected)
  assert.deepEqual(verify(baseSave, output), expected)
  assert.deepEqual(verify(output, baseSave), [{ path: 'playerData.coins', from: 5, to: 20000 }])
})

test('an edit on a save without the member it needs names that member', () => {
  assert.throws(() => resolveServiceRequests(openSave(baseSave)), /SaveData has no member "serviceRequestsData"/)
})

test('tutorials: only objectives below 1000 are cleared', () => {
  const { changes, reports, model } = edited(baseSave, clearTutorials)
  assert.deepEqual(changes, [0, 2, 4, 6].map((id, k) => ({ path: `playerData.activeObjectives[${k}]`, from: id, to: undefined })))
  assert.equal(reports[0].count, 4)
  assert.deepEqual(describe(model).objectives, { tutorial: [], app: 0 })
})

test('save name, with text outside ASCII and a different length', () => {
  const name = 'Renamed ✓ and rather longer than before'
  const { changes, output } = edited(baseSave, (m) => setSaveName(m, name))
  assert.deepEqual(changes, [{ path: 'nameOfSave', from: 'Base', to: name }])
  assert.equal(describe(openSave(output)).saveName, name)
  assert.throws(() => setSaveName(openSave(baseSave), '  '), /cannot be empty/)
})

test('verify refuses a file that is not a save', () => {
  assert.throws(() => verify(baseSave, baseSave.subarray(0, 5000)), /Not a readable save/)
  assert.deepEqual(verify(baseSave, baseSave), [])
})

// ---- The game's own saves ----

const realSaves = () => fs.readdirSync(savesDir).filter((file) => file.toLowerCase().endsWith('.save')).map((file) => {
  const full = path.join(savesDir, file)
  return { file, modified: fs.statSync(full).mtimeMs, bytes: new Uint8Array(fs.readFileSync(full)) }
})

test('real saves: every edit changes only what it names', { skip: noSaves }, () => {
  const allow = (changes, pattern, file, edit) => {
    const stray = paths(changes).filter((changedPath) => !pattern.test(changedPath))
    assert.deepEqual(stray, [], `${edit} on ${file} changed other values`)
  }
  // One save per layout, the newest: the game has changed what a save holds several times, also within a version.
  const perLayout = new Map()
  for (const save of realSaves().sort((x, y) => x.modified - y.modified)) perLayout.set(root(openSave(save.bytes)).meta.members.map((member) => member.name).join(), save)
  for (const { file, bytes } of perLayout.values()) {
    const about = describe(openSave(bytes))
    const ids = about.walls.hasIdList ? wallUids : undefined
    const brokenBefore = about.devices.reduce((sum, device) => sum + (device.broken ?? 0), 0)

    const repaired = edited(bytes, repairAll)
    allow(repaired.changes, /\.(isBroken|timeToBrake)$/, file, 'repairAll')
    assert.equal(repaired.reports[0].count + repaired.reports[0].left, brokenBefore)
    // The repair queue is not touched: most of its jobs are for worn devices, not broken ones.
    assert.equal(describe(repaired.model).repairJobs, about.repairJobs)
    // No working device is left with an expired break timer.
    const expired = [...objectsByClass(repaired.model).values()].flat().filter((device) => has(device, 'timeToBrake') && !get(repaired.model, device, 'isBroken') && get(repaired.model, device, 'timeToBrake') <= 0)
    assert.equal(expired.length, 0, `${file} has repaired devices with no time left`)

    const powered = edited(bytes, powerOnAll)
    allow(powered.changes, /\.isOn$/, file, 'powerOnAll')
    assert.equal(powered.changes.length, powered.reports[0].count)
    // What is still off afterwards is loose (no rack position) or broken.
    const stillOff = [...objectsByClass(powered.model).values()].flat().filter((device) => has(device, 'isOn') && !get(powered.model, device, 'isOn'))
    assert.ok(stillOff.every((device) => get(powered.model, device, 'rackPositionUID') < 0 || get(powered.model, device, 'isBroken')))

    const worn = edited(bytes, (m) => resetWear(m, { server: { timeToBrake: 44444 }, switch: { eolTime: 22222 } }))
    allow(worn.changes, /^networkData\.servers\[\d+\]\.timeToBrake$|^networkData\.switches\[\d+\]\.eolTime$/, file, 'resetWear')

    const timers = edited(bytes, resetCustomerTimers)
    allow(timers.changes, /^networkData\.customerBases\[\d+\]\.appsTimeBelowRequirements\[\d+\]$/, file, 'resetCustomerTimers')
    for (const customer of describe(timers.model).customers) assert.deepEqual(customer.timers, customer.timers.map((_, slot) => fullTimer(customer.appTypes[slot] ?? 0)))

    if (about.serviceRequests) {
      const resolved = edited(bytes, resolveServiceRequests)
      allow(resolved.changes, /^serviceRequestsData\.requests\[\d+\]\.(state|rewardGranted)$/, file, 'resolveServiceRequests')
      assert.ok(describe(resolved.model).serviceRequests.every((request) => request.resolved && request.rewardGranted))
    } else assert.throws(() => resolveServiceRequests(openSave(bytes)), /serviceRequestsData/)

    const tutorials = edited(bytes, clearTutorials)
    allow(tutorials.changes, /^playerData\.activeObjectives\[\d+\]$/, file, 'clearTutorials')
    assert.equal(describe(tutorials.model).objectives.app, about.objectives.app)
    assert.deepEqual(describe(tutorials.model).objectives.tutorial, [])

    const named = edited(bytes, (m) => setSaveName(m, 'Edited'), (m) => setCoins(m, 1234.5))
    assert.deepEqual(paths(named.changes).sort(), about.saveName === 'Edited' ? ['playerData.coins'] : ['nameOfSave', 'playerData.coins'])

    const walls = edited(bytes, (m) => openAllWalls(m, ids), unlockAll)
    allow(walls.changes, /^isWallOpened\[\d+\]$|^openedWallUIDs\[\d+\]$|^shopItemUnlockStates\./, file, 'openAllWalls and unlockAll')
    const after = describe(walls.model)
    assert.equal(after.walls.open, after.walls.total)
    assert.ok(after.unlocks.every((unlock) => unlock.unlocked))
  }
})

test('newest current-build save: both wall lists stay consistent and designer-room-unlock is covered', { skip: noSaves }, (t) => {
  // A save with some walls open and some closed, so both directions can be tried; a brand new game has none open.
  const mixed = ({ walls }) => walls.hasIdList && walls.states.includes(true) && walls.states.includes(false)
  const current = realSaves().filter((save) => mixed(describe(openSave(save.bytes)))).sort((a, b) => b.modified - a.modified)[0]
  if (!current) return t.skip('no save from the current game build with walls both open and closed')
  const { bytes } = current
  const before = describe(openSave(bytes))
  assert.equal(before.walls.total, wallUids.length, 'the wall list in src/data/game.json is for another game build')
  // Writes the model out, reads it back, and checks the id list against the flags: the ids of the open walls, in wall order.
  const reread = (model) => {
    const again = openSave(saveBytes(model)), about = describe(again)
    const ids = values(get(again, root(again), 'openedWallUIDs'))
    assert.deepEqual(ids, wallUids.filter((_, index) => about.walls.states[index]), 'openedWallUIDs does not match isWallOpened')
    return { about, ids }
  }

  // The game itself saves the two lists this way.
  reread(openSave(bytes))

  const closedIndex = before.walls.states.indexOf(false), openIndex = before.walls.states.indexOf(true)
  const one = edited(bytes, (m) => setWall(m, closedIndex, true, wallUids))
  assert.deepEqual(one.changes.filter((change) => change.path.startsWith('isWallOpened')), [{ path: `isWallOpened[${closedIndex}]`, from: 0, to: 1 }])
  assert.ok(one.changes.every((change) => /^(isWallOpened|openedWallUIDs)\[\d+\]$/.test(change.path)))
  assert.equal(reread(one.model).about.walls.open, before.walls.open + 1)

  const closedOne = openSave(bytes)
  setWall(closedOne, openIndex, false, wallUids)
  assert.equal(reread(closedOne).about.walls.open, before.walls.open - 1)

  const opened = openSave(bytes)
  assert.equal(openAllWalls(opened, wallUids).count, before.walls.total - before.walls.open)
  assert.deepEqual(reread(opened).ids, wallUids)

  const closed = openSave(bytes)
  closeAllWalls(closed, wallUids)
  const afterClosing = reread(closed)
  assert.deepEqual([afterClosing.about.walls.open, afterClosing.ids], [0, []])

  assert.throws(() => openAllWalls(openSave(bytes)), /SaveData\.openedWallUIDs.*wall id list of 631 entries; got none/)
  assert.throws(() => openAllWalls(openSave(bytes), wallUids.slice(1)), /got 630/)

  assert.ok(before.unlocks.some((unlock) => unlock.key === 'designer-room-unlock'))
  const locked = edited(bytes, lockAll)
  assert.ok(describe(locked.model).unlocks.every((unlock) => !unlock.unlocked))
  const reopened = edited(locked.output, unlockAll)
  assert.equal(reopened.reports[0].count, before.unlocks.length)
  assert.ok(paths(reopened.changes).includes('shopItemUnlockStates.designer-room-unlock'))
  const single = edited(locked.output, (m) => setUnlock(m, 'designer-room-unlock', true))
  assert.deepEqual(single.changes, [{ path: 'shopItemUnlockStates.designer-room-unlock', from: false, to: true }])
})
