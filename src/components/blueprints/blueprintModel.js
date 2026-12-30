// Rack blueprints in a Data Center save: reading them as plain data, which is also the form they are shared in,
// and adding, renaming and removing them. The game calls a blueprint a rack configuration and saves it as a
// RackTemplate in SaveData.rackTemplates: one rack of 47 positions with its devices, SFPs and cables.
//
// A blueprint is
//   { templateId?, displayName, price, hasCustomColor, rackColor: { r, g, b, a },
//     devices: [{ kind, prefabID, positionIndex, sizeInU, label, hasHBA, hbaPrefabID, diskSlots }],
//     sfps: [{ deviceIndex, portLocalPos: { x, y, z }, sfpType }],
//     cables: [{ deviceIndexA, portLocalPosA, deviceIndexB, portLocalPosB, color: { r, g, b, a }, waypointRackLocalPos: [{ x, y, z }] }] }
// positionIndex counts rack positions from the top, and a device of sizeInU N takes positionIndex to
// positionIndex + N - 1. label and diskSlots are null when unused; a storage box has 16 diskSlots, each a disk
// prefab id or -1. Device indexes in sfps and cables are places in devices.
//
// Edits return { edit, text, count } as saveModel's do; addBlueprint adds templateId, the id the blueprint got.
import { read, root, classOf, has, get, setString, listItems, plain, create, setListItems, drop } from '../../lib/nrbf/nrbf.js'
import donorSave from './donor.js'

export const KINDS = { server: 0, switch: 1, patchPanel: 2, router: 3, firewall: 4, storageBox: 5, storageSwitch: 6 }
export const RACK_POSITIONS = 47

const MAX_NAME = 60, MAX_PRICE = 100_000_000, MAX_SFPS = 400, MAX_CABLES = 400, MAX_WAYPOINTS = 64
const DISK_SLOTS = 16, MAX_DISK_ID = 100
const INT32 = [-2147483648, 2147483647]

const changed = (edit, text, count) => ({ edit, text, count })

// ---- Untrusted input ----

const refuse = (why) => { throw new Error(why) }
const whole = (value, [low, high], what) => (Number.isInteger(value) && value >= low && value <= high ? value : refuse(`${what} must be a whole number from ${low} to ${high}`))
// The save stores these as float32, so a number too large for one is refused as well.
const decimal = (value, what) => (typeof value === 'number' && Number.isFinite(Math.fround(value)) ? value : refuse(`${what} must be a number`))
const flag = (value, what) => (typeof value === 'boolean' ? value : refuse(`${what} must be true or false`))
const group = (value, what) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : refuse(`${what} is missing`))
const list = (value, most, what) => (Array.isArray(value) && value.length <= most ? value : refuse(`${what} must be a list of at most ${most}`))
const parts = (value, names, what, each) => Object.fromEntries(names.map((name) => [name, each(decimal(group(value, what)[name], `${what} ${name}`))]))
const point = (value, what) => parts(value, ['x', 'y', 'z'], what, (number) => number)
const colour = (value, what) => parts(value, ['r', 'g', 'b', 'a'], what, (number) => (number < 0 ? 0 : number > 1 ? 1 : number))

function nameOf(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  return name.length >= 1 && name.length <= MAX_NAME ? name : refuse(`A blueprint name must be 1 to ${MAX_NAME} characters long`)
}

// Untrusted input (a share link, an uploaded file) -> a blueprint in the shape above, or an Error whose message
// says what is wrong. Fields this shape does not have are dropped, as is a templateId that is not the game's kind.
export function cleanBlueprint(raw) {
  group(raw, 'The blueprint')
  const taken = new Array(RACK_POSITIONS).fill(0)
  const devices = list(raw.devices, RACK_POSITIONS, 'The devices').map((item, k) => {
    const what = `Device ${k + 1}`
    group(item, what)
    const device = {
      kind: Object.values(KINDS).includes(item.kind) ? item.kind : refuse(`${what} is of a kind the game does not have`),
      prefabID: whole(item.prefabID, INT32, `${what} prefabID`),
      positionIndex: whole(item.positionIndex, [0, RACK_POSITIONS - 1], `${what} positionIndex`),
      sizeInU: whole(item.sizeInU, [1, RACK_POSITIONS], `${what} sizeInU`),
      label: item.label === null || item.label === undefined ? null
        : typeof item.label === 'string' && item.label.length <= MAX_NAME ? item.label : refuse(`${what} label must be text of at most ${MAX_NAME} characters`),
      hasHBA: flag(item.hasHBA, `${what} hasHBA`),
      hbaPrefabID: whole(item.hbaPrefabID, INT32, `${what} hbaPrefabID`),
      diskSlots: item.diskSlots === null || item.diskSlots === undefined ? null
        : Array.isArray(item.diskSlots) && item.diskSlots.length === DISK_SLOTS ? item.diskSlots.map((slot) => whole(slot, [-1, MAX_DISK_ID], `${what} disk slot`))
          : refuse(`${what} must have ${DISK_SLOTS} disk slots or none`),
    }
    if (device.positionIndex + device.sizeInU > RACK_POSITIONS) refuse(`${what} does not fit in the rack`)
    for (let at = device.positionIndex; at < device.positionIndex + device.sizeInU; at++) {
      if (taken[at]) refuse(`${what} overlaps device ${taken[at]}`)
      taken[at] = k + 1
    }
    return device
  })
  const deviceIndex = (value, what) => (Number.isInteger(value) && value >= 0 && value < devices.length ? value : refuse(`${what} points at a device the blueprint does not have`))
  const blueprint = {
    displayName: nameOf(raw.displayName),
    price: whole(raw.price, [0, MAX_PRICE], 'The price'),
    hasCustomColor: flag(raw.hasCustomColor, 'hasCustomColor'),
    rackColor: colour(raw.rackColor, 'The rack colour'),
    devices,
    sfps: list(raw.sfps, MAX_SFPS, 'The SFPs').map((item, k) => {
      const what = `SFP ${k + 1}`
      group(item, what)
      return { deviceIndex: deviceIndex(item.deviceIndex, what), portLocalPos: point(item.portLocalPos, `${what} port position`), sfpType: whole(item.sfpType, INT32, `${what} sfpType`) }
    }),
    cables: list(raw.cables, MAX_CABLES, 'The cables').map((item, k) => {
      const what = `Cable ${k + 1}`
      group(item, what)
      return {
        deviceIndexA: deviceIndex(item.deviceIndexA, `${what} end A`),
        portLocalPosA: point(item.portLocalPosA, `${what} port position A`),
        deviceIndexB: deviceIndex(item.deviceIndexB, `${what} end B`),
        portLocalPosB: point(item.portLocalPosB, `${what} port position B`),
        color: colour(item.color, `${what} colour`),
        waypointRackLocalPos: list(item.waypointRackLocalPos, MAX_WAYPOINTS, `${what} waypoints`).map((waypoint, n) => point(waypoint, `${what} waypoint ${n + 1}`)),
      }
    }),
  }
  return typeof raw.templateId === 'string' && /^[0-9a-f]{32}$/.test(raw.templateId) ? { templateId: raw.templateId, ...blueprint } : blueprint
}

// ---- In a save ----

// The game's own save with two blueprints in it, which is where the blueprint classes are taken from.
let donor
const donorModel = () => (donor ??= read(Uint8Array.from(atob(donorSave), (char) => char.charCodeAt(0))))

// A List may hold nulls, which are not blueprints.
const templatesIn = (model, templateList) => listItems(model, templateList).filter((item) => classOf(item) === 'RackTemplate')

// The save's List of blueprints, for an edit.
function templateList(model) {
  const save = root(model)
  if (!has(save, 'rackTemplates')) throw new Error('This save comes from a game version before rack blueprints: it has no SaveData.rackTemplates')
  const found = get(model, save, 'rackTemplates')
  if (found === null) throw new Error('SaveData.rackTemplates is empty in this save')
  return found
}

function templateWith(model, templates, templateId) {
  const template = templates.find((candidate) => get(model, candidate, 'templateId') === templateId)
  return template ?? refuse(`This save has no blueprint with the id "${templateId}"`)
}

// Every blueprint in an opened save, in list order, templateId included. [] when the save has none, which
// includes a save from before the game had blueprints.
export function listBlueprints(model) {
  const save = root(model), found = has(save, 'rackTemplates') ? get(model, save, 'rackTemplates') : null
  return found === null ? [] : templatesIn(model, found).map((template) => plain(model, template))
}

// Appends one blueprint, checked by cleanBlueprint first. It keeps its templateId unless it has none or the save
// already holds that id; then it gets a new one, as the game makes them: 32 hexadecimal characters.
export function addBlueprint(model, blueprint) {
  const found = templateList(model), templates = templatesIn(model, found), clean = cleanBlueprint(blueprint)
  const taken = templates.some((template) => get(model, template, 'templateId') === clean.templateId)
  const templateId = clean.templateId && !taken ? clean.templateId
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const template = create(model, donorModel(), 'RackTemplate', { ...clean, templateId })
  setListItems(model, found, [...templates, template])
  return { ...changed('addBlueprint', `Added blueprint "${clean.displayName}"`, 1), templateId }
}

export function removeBlueprint(model, templateId) {
  const found = templateList(model), templates = templatesIn(model, found), template = templateWith(model, templates, templateId)
  const name = get(model, template, 'displayName')
  setListItems(model, found, templates.filter((other) => other !== template))
  drop(model, template)
  return changed('removeBlueprint', `Removed blueprint "${name}"`, 1)
}

export function renameBlueprint(model, templateId, displayName) {
  const template = templateWith(model, templatesIn(model, templateList(model)), templateId)
  const from = get(model, template, 'displayName'), to = nameOf(displayName)
  if (from !== to) setString(model, template, 'displayName', to)
  return changed('renameBlueprint', `Blueprint renamed from "${from}" to "${to}"`, from === to ? 0 : 1)
}
