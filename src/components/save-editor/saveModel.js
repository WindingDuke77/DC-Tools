// Named edits on a Data Center save, what the page shows about one, and the check that an edited file differs
// from the original only where intended. Members are found by name in the save itself, so a save from another
// game build either has what an edit needs or the edit throws an Error naming the missing member.
//
// Every edit returns { edit, text, count }: its name, a sentence for the page, and how many values it changed.
// repairAll adds left, the number of broken devices it could not repair.
import {
  read, write, root, classOf, has, get, set, setString, values, setValues, setPrimitiveArray, listItems, dictEntries,
  objectsByClass, plain,
} from '../../lib/nrbf/nrbf.js'

// Save versions seen so far. Version 8 already covers two layouts, so edits go by members, not by this number.
export const KNOWN_VERSIONS = [7, 8]
// PlayerData.activeObjectives mixes tutorial steps with customer app objectives; the game numbers the latter from 1000.
const FIRST_APP_OBJECTIVE = 1000
// ServiceRequest.SRState in the game: InProgress 0, Resolved 1.
const RESOLVED = 1
const INT32 = 8

export function openSave(bytes) {
  const model = read(bytes)
  if (classOf(root(model)) !== 'SaveData' || !has(root(model), 'playerData')) throw new Error('This file is not a Data Center save')
  return model
}

export { write as saveBytes }

const changed = (edit, text, count) => ({ edit, text, count })

// A member that must hold an object or array for the edit to go on.
function held(model, object, name) {
  const value = get(model, object, name)
  if (value === null) throw new Error(`${classOf(object)}.${name} is empty in this save`)
  return value
}

const player = (model) => held(model, root(model), 'playerData')

function setNumber(model, object, member, value, edit, label) {
  const from = get(model, object, member)
  set(object, member, value)
  const to = get(model, object, member)
  return changed(edit, `${label}: ${from} to ${to}`, Object.is(from, to) ? 0 : 1)
}

// Money, XP and reputation are float32 in the save: the value stored is Math.fround(value), with no other rounding.
export const setCoins = (model, value) => setNumber(model, player(model), 'coins', value, 'setCoins', 'Money')
export const setXp = (model, value) => setNumber(model, player(model), 'xp', value, 'setXp', 'XP')
export const setReputation = (model, value) => setNumber(model, player(model), 'reputation', value, 'setReputation', 'Reputation')
export const setWallPrice = (model, value) => setNumber(model, root(model), 'wallPrice', value, 'setWallPrice', 'Wall price')

// ---- Shop unlocks ----

const unlockEntries = (model) => dictEntries(model, held(model, root(model), 'shopItemUnlockStates'))

export function setUnlock(model, key, unlocked) {
  const entry = unlockEntries(model).find((candidate) => candidate.key === key)
  if (!entry) throw new Error(`This save has no shop unlock "${key}"`)
  set(entry.pair, 'value', unlocked)
  return changed('setUnlock', `${key} ${unlocked ? 'unlocked' : 'locked'}`, entry.value === unlocked ? 0 : 1)
}

function setAllUnlocks(model, unlocked, edit) {
  const entries = unlockEntries(model), turned = entries.filter((entry) => entry.value !== unlocked)
  for (const entry of turned) set(entry.pair, 'value', unlocked)
  return changed(edit, `${unlocked ? 'Unlocked' : 'Locked'} ${turned.length} of ${entries.length} shop items`, turned.length)
}

export const unlockAll = (model) => setAllUnlocks(model, true, 'unlockAll')
export const lockAll = (model) => setAllUnlocks(model, false, 'lockAll')

// ---- Walls ----
// Older saves hold one flag per wall (isWallOpened). Current saves also list the ids of the opened walls
// (openedWallUIDs), in wall order. wallUids is the id of every wall in that same order, taken from the game's
// level file; it is needed only for saves that have the id list.

function editWalls(model, wallUids, decide) {
  const save = root(model), flagArray = held(model, save, 'isWallOpened'), flags = values(flagArray)
  const paired = has(save, 'openedWallUIDs')
  if (paired && (!Array.isArray(wallUids) || wallUids.length !== flags.length)) {
    throw new Error(`This save has ${flags.length} walls and lists opened walls by id (SaveData.openedWallUIDs), so it needs a wall id list of ${flags.length} entries; got ${Array.isArray(wallUids) ? wallUids.length : 'none'}`)
  }
  const listed = paired ? get(model, save, 'openedWallUIDs') : null
  const opened = new Set(listed === null ? [] : values(listed))
  let count = 0
  flags.forEach((flag, index) => {
    const open = decide(index)
    if (open === undefined) return
    if ((flag === 1) !== open || (paired && opened.has(wallUids[index]) !== open)) count++
    flags[index] = open ? 1 : 0
    if (!paired) return
    if (open) opened.add(wallUids[index]); else opened.delete(wallUids[index])
  })
  if (paired) {
    // An id this wall list does not know stays listed, after the known ones.
    const known = new Set(wallUids)
    setPrimitiveArray(model, save, 'openedWallUIDs', INT32, [...wallUids.filter((uid) => opened.has(uid)), ...[...opened].filter((uid) => !known.has(uid))])
  }
  setValues(flagArray, flags)
  return { count, open: flags.filter((flag) => flag === 1).length, total: flags.length }
}

export function setWall(model, index, open, wallUids) {
  const total = values(held(model, root(model), 'isWallOpened')).length
  if (!Number.isInteger(index) || index < 0 || index >= total) throw new Error(`Wall ${index} does not exist; this save has walls 0 to ${total - 1}`)
  const done = editWalls(model, wallUids, (at) => (at === index ? Boolean(open) : undefined))
  return changed('setWall', `Wall ${index} ${open ? 'opened' : 'closed'}`, done.count)
}

function setAllWalls(model, open, wallUids, edit) {
  const done = editWalls(model, wallUids, () => open)
  return changed(edit, `${open ? 'Opened' : 'Closed'} ${done.count} walls; ${done.open} of ${done.total} now open`, done.count)
}

export const openAllWalls = (model, wallUids) => setAllWalls(model, true, wallUids, 'openAllWalls')
export const closeAllWalls = (model, wallUids) => setAllWalls(model, false, wallUids, 'closeAllWalls')

// One stretch of the wall list: a floor, or the DMZ wall. Walls are stored ground floor first, then the second
// floor, then the DMZ, so a save from before the second floor has no such stretch and is refused.
export function setWallRange(model, wallUids, { name, start, count }, open) {
  const total = values(held(model, root(model), 'isWallOpened')).length
  if (start + count > total) throw new Error(`This save has ${total} walls, so it has no ${name}`)
  const done = editWalls(model, wallUids, (at) => (at >= start && at < start + count ? Boolean(open) : undefined))
  return changed('setWallRange', `${open ? 'Opened' : 'Closed'} ${done.count} walls of the ${name}`, done.count)
}

// ---- Command centre ----
// Hiring technicians is not offered: a hired slot goes with an entry in SaveData.technicianData and with the
// salary in the balance sheet, and the flag alone gives a state the game does not write.

const COMMAND_CENTRE = { level: 'commandCenterLevel', autoRepairMode: 'commandCenterAutoRepairMode', autoClearWarnings: 'commandCenterAutoClearWarnings' }

// settings: any of { level, autoRepairMode, autoClearWarnings }. autoRepairMode is the game's own number, -1 for off.
export function setCommandCentre(model, settings) {
  const save = root(model), names = Object.keys(settings)
  for (const name of names) {
    if (!COMMAND_CENTRE[name]) throw new Error(`Unknown command centre setting "${name}"`)
    get(model, save, COMMAND_CENTRE[name])
  }
  const parts = []
  for (const name of names) {
    const from = get(model, save, COMMAND_CENTRE[name])
    set(save, COMMAND_CENTRE[name], settings[name])
    if (from !== settings[name]) parts.push(`${name} ${from} to ${settings[name]}`)
  }
  return changed('setCommandCentre', parts.length ? `Command centre: ${parts.join(', ')}` : 'Command centre unchanged', parts.length)
}

// ---- Devices ----

// Devices are told apart by the members they store, not by a list of classes, so that routers and firewalls
// (which extend the switch class in the game) are covered the day a save holds them.
const having = (model, member) => [...objectsByClass(model).values()].filter((objects) => has(objects[0], member)).flat()

// ServerSaveData -> server, StorageBoxSaveData -> storageBox
const kindOf = (object) => classOf(object).replace(/SaveData$/, '').replace(/^./, (first) => first.toLowerCase())

// A broken device is stored with no time left until it breaks (timeToBrake 0), and a working device is never
// stored that way, so a repaired one also gets a fresh timer: the highest among the working devices of its class
// in this save. A class with no working device to take one from stays broken, and the result counts those as left.
// The repair queue is left alone: most of its jobs are for worn devices that are not broken.
export function repairAll(model) {
  let repaired = 0, left = 0
  for (const devices of objectsByClass(model).values()) {
    if (!has(devices[0], 'isBroken')) continue
    const broken = devices.filter((device) => get(model, device, 'isBroken'))
    const timed = has(devices[0], 'timeToBrake')
    const fresh = timed ? devices.reduce((most, device) => (get(model, device, 'isBroken') ? most : Math.max(most, get(model, device, 'timeToBrake'))), 0) : 0
    if (timed && fresh <= 0) { left += broken.length; continue }
    for (const device of broken) {
      set(device, 'isBroken', false)
      if (timed) set(device, 'timeToBrake', fresh)
    }
    repaired += broken.length
  }
  const text = `Repaired ${repaired} devices${left ? `; ${left} left broken, as this save has no working device of the same kind to take a break timer from` : ''}`
  return { ...changed('repairAll', text, repaired), left }
}

// wear: { server: { timeToBrake, eolTime }, switch: { ... }, router: ..., firewall: ... }. A kind or a value that
// is left out is not touched.
export function resetWear(model, wear) {
  let count = 0
  for (const device of having(model, 'timeToBrake')) {
    const fresh = wear[kindOf(device)] ?? {}
    let touched = false
    for (const member of ['timeToBrake', 'eolTime']) {
      if (fresh[member] === undefined || get(model, device, member) === fresh[member]) continue
      set(device, member, fresh[member])
      touched = true
    }
    if (touched) count++
  }
  return changed('resetWear', `Reset wear on ${count} devices`, count)
}

// A device lying loose (rack position -1) is off in every save the game wrote, and so is a broken one: both stay off.
const canRun = (model, device) => !(has(device, 'rackPositionUID') && get(model, device, 'rackPositionUID') < 0)
  && !(has(device, 'isBroken') && get(model, device, 'isBroken'))

export function powerOnAll(model) {
  const off = having(model, 'isOn').filter((device) => !get(model, device, 'isOn'))
  const startable = off.filter((device) => canRun(model, device))
  for (const device of startable) set(device, 'isOn', true)
  return changed('powerOnAll', `Switched on ${startable.length} devices; ${off.length - startable.length} loose or broken ones left off`, startable.length)
}

// ---- Customers ----

const customerBases = (model) => listItems(model, held(model, held(model, root(model), 'networkData'), 'customerBases'))

// Each app's timer counts down from this while the app is below its requirement. Not read from the game's code:
// it is the highest value of every app type across 1,827 timers in real saves, and none was above it.
export const fullTimer = (appType) => 500 + 50 * appType

export function resetCustomerTimers(model, startFor = fullTimer) {
  let count = 0
  for (const base of customerBases(model)) {
    const array = held(model, base, 'appsTimeBelowRequirements'), types = values(held(model, base, 'appTypes'))
    const before = values(array), after = before.map((_, slot) => startFor(types[slot] ?? 0))
    setValues(array, after)
    count += after.filter((value, slot) => value !== before[slot]).length
  }
  return changed('resetCustomerTimers', `Reset ${count} customer timers`, count)
}

const serviceRequests = (model) => listItems(model, held(model, held(model, root(model), 'serviceRequestsData'), 'requests'))

// Marks every request resolved and its reward as already paid, so that the game has nothing left to settle.
// No reward is added to the player's money.
export function resolveServiceRequests(model) {
  let count = 0
  for (const request of serviceRequests(model)) {
    const state = held(model, request, 'state')
    if (get(model, state, 'value__') === RESOLVED) continue
    set(state, 'value__', RESOLVED)
    set(request, 'rewardGranted', true)
    count++
  }
  return changed('resolveServiceRequests', `Resolved ${count} service requests`, count)
}

// ---- Tutorials and save name ----

export function clearTutorials(model) {
  const list = held(model, player(model), 'activeObjectives'), array = held(model, list, '_items')
  const stored = values(array), size = get(model, list, '_size')
  const kept = stored.slice(0, size).filter((id) => id >= FIRST_APP_OBJECTIVE), cleared = size - kept.length
  if (cleared) {
    // The array keeps its length: a List stores spare capacity after its items, and what lies there is ignored.
    setValues(array, [...kept, ...stored.slice(kept.length)])
    set(list, '_size', kept.length)
  }
  return changed('clearTutorials', `Cleared ${cleared} tutorial objectives; ${kept.length} app objectives kept`, cleared)
}

export function setSaveName(model, name) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('The save name cannot be empty')
  const save = root(model), from = get(model, save, 'nameOfSave')
  if (from !== name) setString(model, save, 'nameOfSave', name)
  return changed('setSaveName', `Save name: ${from ?? '(none)'} to ${name}`, from === name ? 0 : 1)
}

// ---- What the page shows ----

export function describe(model) {
  const save = root(model), playerData = player(model)
  const optional = (object, name) => (has(object, name) ? get(model, object, name) : null)
  const version = get(model, save, 'version')
  const wallFlags = values(held(model, save, 'isWallOpened')).map((flag) => flag === 1)
  const objectives = listItems(model, held(model, playerData, 'activeObjectives'))
  const devices = [...objectsByClass(model).values()]
    .filter((objects) => has(objects[0], 'isOn') || has(objects[0], 'isBroken'))
    .map((objects) => ({
      kind: kindOf(objects[0]),
      count: objects.length,
      broken: has(objects[0], 'isBroken') ? objects.filter((device) => get(model, device, 'isBroken')).length : null,
      off: has(objects[0], 'isOn') ? objects.filter((device) => !get(model, device, 'isOn')).length : null,
    }))
  const balance = optional(save, 'balanceSheetData')
  const customerNames = new Map((balance ? listItems(model, held(model, balance, 'currentRecords')) : [])
    .map((entry) => [get(model, entry, 'customerID'), get(model, entry, 'customerName')]))
  const queue = optional(save, 'repairJobQueue')
  return {
    version,
    knownVersion: KNOWN_VERSIONS.includes(version),
    saveName: get(model, save, 'nameOfSave'),
    coins: get(model, playerData, 'coins'),
    xp: get(model, playerData, 'xp'),
    reputation: get(model, playerData, 'reputation'),
    wallPrice: get(model, save, 'wallPrice'),
    unlocks: unlockEntries(model).map(({ key, value }) => ({ key, unlocked: value })),
    walls: {
      total: wallFlags.length,
      open: wallFlags.filter(Boolean).length,
      states: wallFlags,
      // True when the save also lists opened walls by id, which makes the wall id list a must for wall edits.
      hasIdList: has(save, 'openedWallUIDs'),
    },
    technicians: values(held(model, save, 'hiredTechnicians')).map((slot) => slot === 1),
    commandCentre: has(save, 'commandCenterLevel') ? {
      level: get(model, save, 'commandCenterLevel'),
      autoRepairMode: optional(save, 'commandCenterAutoRepairMode'),
      autoClearWarnings: optional(save, 'commandCenterAutoClearWarnings'),
    } : null,
    devices,
    repairJobs: queue ? get(model, queue, '_size') : 0,
    customers: customerBases(model).map((base) => ({
      baseId: get(model, base, 'customerBaseID'),
      customerId: get(model, base, 'customerID'),
      name: customerNames.get(get(model, base, 'customerID')) ?? null,
      appTypes: values(held(model, base, 'appTypes')),
      timers: values(held(model, base, 'appsTimeBelowRequirements')),
    })),
    // null on saves from before service requests existed.
    serviceRequests: has(save, 'serviceRequestsData') ? serviceRequests(model).map((request) => ({
      number: get(model, request, 'srNumber'),
      kind: classOf(request),
      customerId: optional(request, 'targetCustomerID'),
      appId: optional(request, 'targetAppID'),
      resolved: get(model, held(model, request, 'state'), 'value__') === RESOLVED,
      rewardGranted: get(model, request, 'rewardGranted'),
      title: (get(model, request, 'shortDescription') ?? '').split('\n')[0],
    })) : null,
    objectives: {
      tutorial: objectives.filter((id) => id < FIRST_APP_OBJECTIVE),
      app: objectives.filter((id) => id >= FIRST_APP_OBJECTIVE).length,
    },
  }
}

// ---- Check before download ----

function compare(from, to, path, changes) {
  if (Object.is(from, to)) return
  const nested = (value) => value !== null && typeof value === 'object'
  if (!nested(from) || !nested(to) || Array.isArray(from) !== Array.isArray(to)) { changes.push({ path, from, to }); return }
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    compare(from[key], to[key], Array.isArray(from) ? `${path}[${key}]` : path ? `${path}.${key}` : key, changes)
  }
}

// The original's values, kept per file so that each change to the form reads the original once, not every time.
// shortcut: kept by the byte array itself, so bytes changed in place afterwards are not seen; pass a new array then.
const originals = new WeakMap()

// Parses both files and returns every value that differs as { path, from, to }, for example
// { path: 'playerData.coins', from: 20000, to: 30000 }. Throws when either file is not a readable save, which is
// the check that an edited file is still one.
export function verify(originalBytes, editedBytes) {
  if (!originals.has(originalBytes)) {
    const before = openSave(originalBytes)
    originals.set(originalBytes, plain(before, root(before)))
  }
  const after = openSave(editedBytes), changes = []
  compare(originals.get(originalBytes), plain(after, root(after)), '', changes)
  return changes
}
