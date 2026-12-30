// What a rack blueprint can hold, taken from the game data, with the rules for placing and pricing devices.
// A blueprint device is { kind, prefabID, positionIndex, sizeInU, label, hasHBA, hbaPrefabID, diskSlots }:
// positions count from the top of the rack, and a device fills positionIndex to positionIndex + sizeInU - 1.
import { SERVER_LABELS } from '../rack-calculator/engine/plan.js'
import { DEVICE_COLOURS, SERVER_COLOURS } from '../rack-calculator/ui.js'

export const RACK_POSITIONS = 47
export const DISK_SLOTS = 16
const STORAGE_BOX = 5

// Every device the shop sells for a rack, as { kind, prefabID, name, sizeU, price, colour, group, hba?, disks? }.
export function catalogue(game) {
  const servers = Object.entries(game.servers).flatMap(([type, sizes]) => Object.entries(sizes).map(([size, item]) => ({
    kind: 0, prefabID: item.itemId, name: `${SERVER_LABELS[type]} server ${size.toUpperCase()}`, sizeU: item.sizeU, price: item.price,
    colour: SERVER_COLOURS[type], group: 'Servers', hba: game.storage.hba.serverTypes.includes(type),
  })))
  const s = game.switches
  const one = (kind, item, colour, group, extra = {}) => ({ kind, prefabID: item.itemId, name: item.name, sizeU: item.sizeU, price: item.price, colour, group, ...extra })
  return [
    ...servers,
    one(1, s.access, DEVICE_COLOURS.access, 'Network'), one(1, s.sfp4, DEVICE_COLOURS.access, 'Network'),
    one(1, s.aggregation, DEVICE_COLOURS.aggregation, 'Network'), one(1, s.core, DEVICE_COLOURS.core, 'Network'),
    one(3, s.router, DEVICE_COLOURS.router, 'Network'), one(4, s.firewall, DEVICE_COLOURS.firewall, 'Network'),
    ...game.patchPanels.map((panel) => one(2, panel, '#9ca3af', 'Network')),
    one(STORAGE_BOX, game.storage.box, DEVICE_COLOURS.storageBox, 'Storage', { disks: true }),
    one(6, game.storage.switch, DEVICE_COLOURS.storageSwitch, 'Storage'),
  ]
}

export const itemOf = (items, device) => items.find((item) => item.kind === device.kind && item.prefabID === device.prefabID)

const taken = (devices, skip) => {
  const used = new Set()
  devices.forEach((device, index) => { if (index !== skip) for (let u = 0; u < device.sizeInU; u++) used.add(device.positionIndex + u) })
  return used
}

// Whether a device of this size can stand with its top at `position`, ignoring the device at index `skip`.
export function fits(devices, position, sizeU, skip = -1) {
  if (!Number.isInteger(position) || position < 0 || position + sizeU > RACK_POSITIONS) return false
  const used = taken(devices, skip)
  for (let u = 0; u < sizeU; u++) if (used.has(position + u)) return false
  return true
}

// The highest free spot for a device of this size, or -1 when the rack has no room.
export function firstFree(devices, sizeU) {
  for (let position = 0; position + sizeU <= RACK_POSITIONS; position++) if (fits(devices, position, sizeU)) return position
  return -1
}

export const newDevice = (item, positionIndex) => ({
  kind: item.kind, prefabID: item.prefabID, positionIndex, sizeInU: item.sizeU, label: null, hasHBA: false, hbaPrefabID: 0,
  diskSlots: item.disks ? Array(DISK_SLOTS).fill(-1) : null,
})

// What the game asks for the blueprint in its shop. Measured in the game on three blueprints: servers, switches
// and disks are charged at the factor times their shop price; the storage box, the HBA card, modules and cables
// are not. Kinds that were not measured (router, firewall, patch panel, storage switch) are charged like switches.
export function priceOf(game, items, devices) {
  let sum = 0
  for (const device of devices) {
    if (device.kind !== STORAGE_BOX) sum += itemOf(items, device)?.price ?? 0
    for (const disk of device.diskSlots ?? []) if (disk >= 0) sum += game.storage.disks.find((d) => d.itemId === disk)?.price ?? 0
  }
  return Math.round(sum * game.building.designerRoom.configurationPriceFactor)
}

export const usedU = (devices) => devices.reduce((sum, device) => sum + device.sizeInU, 0)
