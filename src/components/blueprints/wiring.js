// Modules and cables of a rack blueprint. The game stores a module as { deviceIndex, portLocalPos, sfpType } and a
// cable as two such ends with a colour, so a port is known by its device's place in the list and by its position
// on that device. The port positions come from the running game (src/data/ports.json).
import data from '../../data/ports.json' with { type: 'json' }

// What plugs into what: a cable joins two ends of the same kind.
export const PLUGS = { rj45: 'Copper', fibre: 'Fibre', qsfp: 'Four-lane fibre', san: 'Storage fibre' }
// The cable colours the shop sells for each kind, as the game stores them (0 to 1).
export const CABLE_COLOURS = {
  rj45: { r: 0.0032897270284593105, g: 0, b: 0.6698113083839417, a: 1 },
  fibre: { r: 0.1, g: 0.7, b: 0.2, a: 1 },
  qsfp: { r: 0.9, g: 0.8, b: 0.1, a: 1 },
  san: { r: 0.9, g: 0.45, b: 0.1, a: 1 },
}

// game.modules as [{ type, name, cage, plug }]: `type` is the number a blueprint stores, `cage` the port it fits.
export const modules = (game) => Object.values(game.modules).map((m) => ({ type: m.itemId, name: m.name, cage: m.slot, plug: m.slot === 'qsfp' ? 'qsfp' : m.medium === 'copper' ? 'rj45' : 'fibre' }))

// The ports of a device, in the game's own order: [{ x, y, z, type }], type one of rj45, sfp, qsfp, fibre, san.
// A server fitted with an HBA card has the card's two storage ports after its own.
export function portsOf(device) {
  const known = data.devices.find((d) => d.kind === device.kind && d.prefabID === device.prefabID)
  return device.hasHBA && known?.card ? [...known.ports, ...known.card] : known?.ports ?? []
}

const near = (a, b) => Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3 && Math.abs(a.z - b.z) < 1e-3
const at = (port) => ({ x: port.x, y: port.y, z: port.z })
const isEnd = (deviceIndex, port) => (index, position) => index === deviceIndex && near(position, port)

export const moduleAt = (blueprint, deviceIndex, port) => blueprint.sfps.find((s) => isEnd(deviceIndex, port)(s.deviceIndex, s.portLocalPos))
// The index of the cable plugged into this port, or -1.
export const cableAt = (blueprint, deviceIndex, port) => blueprint.cables.findIndex((c) => isEnd(deviceIndex, port)(c.deviceIndexA, c.portLocalPosA) || isEnd(deviceIndex, port)(c.deviceIndexB, c.portLocalPosB))
// The port of a device that a stored position names, as an index into portsOf, or -1 for one this page does not know.
export const portIndex = (device, position) => portsOf(device).findIndex((port) => near(port, position))

// What a cable would meet at this port: rj45, fibre, qsfp or san, or null for a cage with no module in it.
export function plugOf(blueprint, game, deviceIndex, port) {
  if (port.type !== 'sfp' && port.type !== 'qsfp') return port.type
  const fitted = moduleAt(blueprint, deviceIndex, port)
  return fitted ? modules(game).find((m) => m.type === fitted.sfpType)?.plug ?? null : null
}

// Fit a module in a cage, swap it, or take it out (type null). A cable in that port goes when its plug changes.
export function setModule(blueprint, game, deviceIndex, port, type) {
  const chosen = type === null ? null : modules(game).find((m) => m.type === type)
  if (type !== null && (!chosen || chosen.cage !== port.type)) throw new Error('That module does not fit this port')
  const before = plugOf(blueprint, game, deviceIndex, port)
  const sfps = blueprint.sfps.filter((s) => !isEnd(deviceIndex, port)(s.deviceIndex, s.portLocalPos))
  if (chosen) sfps.push({ deviceIndex, portLocalPos: at(port), sfpType: type })
  const cable = cableAt(blueprint, deviceIndex, port)
  const cables = cable >= 0 && (chosen?.plug ?? null) !== before ? blueprint.cables.filter((_, i) => i !== cable) : blueprint.cables
  return { ...blueprint, sfps, cables }
}

// The plugs a port can offer a cable: the one it has, or for an empty cage those of the modules that fit it.
const plugsOf = (blueprint, game, end) => {
  const plug = plugOf(blueprint, game, end.deviceIndex, end.port)
  return plug ? [plug] : modules(game).filter((m) => m.cage === end.port.type).map((m) => m.plug)
}
// The plug a cable between two ports would use, or null when they cannot be joined. An empty cage takes whatever
// the other end needs; two empty cages take fibre, the usual link between switches.
export function sharedPlug(blueprint, game, a, b) {
  const [as, bs] = [a, b].map((end) => plugsOf(blueprint, game, end))
  return ['fibre', 'qsfp', 'rj45', 'san'].find((plug) => as.includes(plug) && bs.includes(plug)) ?? null
}

// Why a cable cannot join these two ports, in words, or null when it can.
export function whyNot(blueprint, game, a, b) {
  if (a.deviceIndex === b.deviceIndex && near(a.port, b.port)) return 'A cable needs two different ports'
  if (cableAt(blueprint, a.deviceIndex, a.port) >= 0 || cableAt(blueprint, b.deviceIndex, b.port) >= 0) return 'One of those ports already has a cable'
  if (sharedPlug(blueprint, game, a, b)) return null
  const word = (end) => { const plug = plugOf(blueprint, game, end.deviceIndex, end.port); return plug ? PLUGS[plug] : end.port.type === 'qsfp' ? 'A QSFP port' : 'An SFP port' }
  return `${word(a)} does not plug into ${word(b).toLowerCase().replace('qsfp', 'QSFP').replace('sfp', 'SFP')}`
}

// The cable holders on the rack's two rails: [{ side, column, level, x, y, z }], level 0 the highest. A cable is
// routed by listing the holders it passes, which the game stores by their position on the rack.
export const HOLDERS = data.holders
export const holderIndex = (position) => HOLDERS.findIndex((holder) => near(holder, position))

// How far down the rack something is, in positions from the top (0 to 47, with fractions).
export const holderDepth = (holder) => 46.5 - (holder.y - data.rack.bottomY) / data.rack.stepY
// The rows of ports on a device, as the height of each, top first. Ports within a few millimetres of each other
// are one row: an SFP cage and the QSFP cage beside it sit at slightly different heights.
const rowsOf = (device) => portsOf(device).map((p) => p.y).sort((a, b) => b - a).filter((y, i, all) => i === 0 || all[i - 1] - y > 0.005)
export const portRows = (device) => rowsOf(device).length
export function portDepth(device, port) {
  const rows = rowsOf(device)
  return device.positionIndex + (rows.findLastIndex((y) => y >= port.y - 1e-6) + 0.5) / rows.length * device.sizeInU
}

// A tidy route for a cable between two ports: out to the rail on the side the first port is on, along it, and
// back in. Ports within a few positions of each other are joined directly: a detour to the rail would be longer.
const SHORT_RUN = 6
export function tidyRoute(blueprint, a, b, side) {
  const depth = (end) => portDepth(blueprint.devices[end.deviceIndex], end.port)
  if (!side && Math.abs(depth(a) - depth(b)) < SHORT_RUN) return []
  const rail = HOLDERS.filter((holder) => holder.side === (side ?? (a.port.x >= 0 ? 'left' : 'right')) && holder.column === 0)
  const nearest = (end) => rail.reduce((best, holder) => (Math.abs(holderDepth(holder) - depth(end)) < Math.abs(holderDepth(best) - depth(end)) ? holder : best))
  const [first, last] = [nearest(a), nearest(b)]
  return first === last ? [at(first)] : [at(first), at(last)]
}

// The two ends of a stored cable as { deviceIndex, port }, with port undefined for one this page does not know.
export const endsOf = (blueprint, cable) => [[cable.deviceIndexA, cable.portLocalPosA], [cable.deviceIndexB, cable.portLocalPosB]]
  .map(([deviceIndex, position]) => ({ deviceIndex, port: blueprint.devices[deviceIndex] && portsOf(blueprint.devices[deviceIndex])[portIndex(blueprint.devices[deviceIndex], position)] }))

// Give a cable a new route: 'straight', 'left' or 'right' (tidy, on that rail), or a list of holders.
export function reroute(blueprint, cableIndex, route) {
  const cable = blueprint.cables[cableIndex], [a, b] = endsOf(blueprint, cable)
  const waypoints = Array.isArray(route) ? route.map(at) : route === 'straight' || !a.port || !b.port ? [] : tidyRoute(blueprint, a, b, route)
  return { ...blueprint, cables: blueprint.cables.map((c, i) => (i === cableIndex ? { ...c, waypointRackLocalPos: waypoints } : c)) }
}

// Run a cable between two ports: each end is { deviceIndex, port }. `route` is the holders it passes, in order;
// left out, the cable takes the tidy route. An empty cage at either end gets the module the cable needs.
// Throws with the reason when the ports cannot be joined.
export function connect(blueprint, game, a, b, colour, route) {
  const reason = whyNot(blueprint, game, a, b)
  if (reason) throw new Error(reason)
  const plug = sharedPlug(blueprint, game, a, b)
  for (const end of [a, b]) {
    if (!plugOf(blueprint, game, end.deviceIndex, end.port)) blueprint = setModule(blueprint, game, end.deviceIndex, end.port, modules(game).find((m) => m.cage === end.port.type && m.plug === plug).type)
  }
  const cable = { deviceIndexA: a.deviceIndex, portLocalPosA: at(a.port), deviceIndexB: b.deviceIndex, portLocalPosB: at(b.port), color: colour ?? CABLE_COLOURS[plug], waypointRackLocalPos: (route ?? tidyRoute(blueprint, a, b)).map(at) }
  return { ...blueprint, cables: [...blueprint.cables, cable] }
}

// Take a cable out. The modules in its two ports go with it: a module left behind would decide what the next
// cable to that port can be.
export function disconnect(blueprint, cableIndex) {
  const cable = blueprint.cables[cableIndex]
  if (!cable) return blueprint
  const ends = [isEnd(cable.deviceIndexA, cable.portLocalPosA), isEnd(cable.deviceIndexB, cable.portLocalPosB)]
  return { ...blueprint, cables: blueprint.cables.filter((_, i) => i !== cableIndex), sfps: blueprint.sfps.filter((s) => !ends.some((end) => end(s.deviceIndex, s.portLocalPos))) }
}

// Fit a server's HBA card or take it out. The cables in the card's ports go with it.
export function setCard(blueprint, index, fitted) {
  const device = blueprint.devices[index]
  const lost = fitted ? [] : portsOf({ ...device, hasHBA: true }).filter((port) => port.type === 'san')
  const onCard = (deviceIndex, position) => deviceIndex === index && lost.some((port) => near(port, position))
  return {
    ...blueprint,
    devices: blueprint.devices.map((d, i) => (i === index ? { ...d, hasHBA: fitted } : d)),
    cables: blueprint.cables.filter((c) => !onCard(c.deviceIndexA, c.portLocalPosA) && !onCard(c.deviceIndexB, c.portLocalPosB)),
  }
}

// Take a device out: its modules and cables go with it, and the others are renumbered to the shorter list.
export function removeDevice(blueprint, index) {
  const shift = (i) => (i > index ? i - 1 : i)
  return {
    ...blueprint,
    devices: blueprint.devices.filter((_, i) => i !== index),
    sfps: blueprint.sfps.filter((s) => s.deviceIndex !== index).map((s) => ({ ...s, deviceIndex: shift(s.deviceIndex) })),
    cables: blueprint.cables.filter((c) => c.deviceIndexA !== index && c.deviceIndexB !== index)
      .map((c) => ({ ...c, deviceIndexA: shift(c.deviceIndexA), deviceIndexB: shift(c.deviceIndexB) })),
  }
}

// Move a device one step up (-1) or down (+1). A free position is taken; a device in the way swaps places with
// it, so a device can travel through a full rack. Returns the same list when there is nowhere to go.
export function step(devices, index, direction, positions) {
  const device = devices[index]
  const edge = direction < 0 ? device.positionIndex - 1 : device.positionIndex + device.sizeInU
  if (edge < 0 || edge >= positions) return devices
  const other = devices.findIndex((d, i) => i !== index && edge >= d.positionIndex && edge < d.positionIndex + d.sizeInU)
  const moved = (i, positionIndex) => devices.map((d, n) => (n === i ? { ...d, positionIndex } : d))
  if (other < 0) return moved(index, device.positionIndex + direction)
  const neighbour = devices[other]
  // The two trade places inside the span they fill together.
  return direction < 0
    ? devices.map((d, n) => (n === index ? { ...d, positionIndex: neighbour.positionIndex } : n === other ? { ...d, positionIndex: neighbour.positionIndex + device.sizeInU } : d))
    : devices.map((d, n) => (n === other ? { ...d, positionIndex: device.positionIndex } : n === index ? { ...d, positionIndex: device.positionIndex + neighbour.sizeInU } : d))
}

// Cable every server that has no cable yet to a switch in the rack: its first copper port goes to the nearest
// switch with a copper port free. Returns { blueprint, run, left }: cables run, and servers left without one.
export function wireServers(blueprint, game) {
  let next = blueprint, run = 0, left = 0
  const free = (d) => portsOf(next.devices[d]).find((port) => plugOf(next, game, d, port) === 'rj45' && cableAt(next, d, port) < 0)
  const cabled = (d) => portsOf(next.devices[d]).some((port) => cableAt(next, d, port) >= 0)
  const indexes = (kind) => next.devices.map((device, index) => (device.kind === kind ? index : -1)).filter((index) => index >= 0)
  for (const server of indexes(0).sort((a, b) => next.devices[a].positionIndex - next.devices[b].positionIndex)) {
    if (cabled(server)) continue
    const from = free(server)
    const target = indexes(1).filter(free).sort((a, b) => Math.abs(next.devices[a].positionIndex - next.devices[server].positionIndex) - Math.abs(next.devices[b].positionIndex - next.devices[server].positionIndex))[0]
    if (!from || target === undefined) { left++; continue }
    next = connect(next, game, { deviceIndex: server, port: from }, { deviceIndex: target, port: free(target) })
    run++
  }
  return { blueprint: next, run, left }
}
