// Turns a list of customers and a few choices into a full build plan. Pure data in, pure data out.
import { ipsForIops, serverMix } from './servers.js'
import { packServers, placeDevices } from './racks.js'
import { planServices, requestsFor } from './services.js'
import { planStorage } from './storage.js'
import { planNetwork } from './network.js'
import { shoppingList, totals } from './cost.js'
import { buildSteps } from './steps.js'
import { planBuilding, repeatedRacks } from './building.js'

export const SERVER_LABELS = { system: 'System X', risc: 'RISC', mainframe: 'Mainframe', gpu: 'GPU' }
export const DEFAULT_OPTIONS = { strategy: 'cheapest', redundancy: false, networkRack: false, mixRacks: false, dualFabric: false, autoRequests: true, coins: 0 }

// input.customers: [{ id } | { name, basePorts, apps: { system: iops, ... } }], each with optional storageTB,
// subnetRequest, internetRequest. With options.autoRequests the requests come from each customer's place in the list
// (the order they are signed) and a typed storageTB overrides the game's figure. Returns null when nothing is asked for.
export function plan(game, input) {
  const options = { ...DEFAULT_OPTIONS, ...input.options }
  const warnings = []
  const customers = input.customers.map((entry, index) => {
    const known = entry.id === undefined ? null : game.customers.find((c) => c.id === entry.id)
    const apps = Object.entries(known ? known.apps : entry.apps ?? {})
      .map(([type, app]) => (typeof app === 'number' ? { type, iops: app } : { type, ...app }))
      .filter((app) => app.iops > 0 && game.servers[app.type])
      .map((app) => {
        const usableIps = app.usableIps ?? ipsForIops(app.iops)
        const servers = serverMix(game.servers[app.type], app.iops, usableIps, options.strategy)
        return { type: app.type, label: SERVER_LABELS[app.type], iops: app.iops, usableIps, servers, gbit: servers.iops / game.iopsPerGbit }
      })
    const name = known?.name ?? entry.name ?? 'Custom'
    for (const app of apps) if (app.servers.overIps) warnings.push(`${name}, ${app.label}: ${app.servers.count} servers do not fit the ${app.usableIps} usable IPs of its subnet`)
    const hbaServers = apps.filter((a) => game.storage.hba.serverTypes.includes(a.type)).reduce((s, a) => s + a.servers.count, 0)
    const auto = options.autoRequests ? requestsFor(game.serviceRequests, game.storage.hba.serverTypes, index + 1, Object.fromEntries(apps.map((a) => [a.type, a.iops]))) : null
    const typedTB = entry.storageTB === '' || entry.storageTB == null ? null : Number(entry.storageTB) || 0
    const storage = planStorage(game.storage, typedTB ?? auto?.storageTB ?? 0, hbaServers, options.dualFabric)
    if (storage && apps.length) warnings.push(...storage.warnings.map((w) => `${name}: ${w}`))
    return {
      id: known?.id ?? null, name, icon: known?.icon ?? null, reputation: known?.reputation ?? 0, finePerHour: known?.finePerHour ?? 0,
      basePorts: known?.basePorts ?? entry.basePorts ?? 4, baseFittedModules: known?.baseFittedModules ?? game.customers.find((c) => c.basePorts === (entry.basePorts ?? 4))?.baseFittedModules ?? 0, apps, storage,
      gbit: apps.reduce((s, a) => s + a.gbit, 0),
      subnetRequest: auto ? auto.subnetRequest : Boolean(entry.subnetRequest), internetRequest: auto ? auto.internetRequest : Boolean(entry.internetRequest),
    }
  }).filter((c) => c.apps.length)
  if (!customers.length) return null

  const least = options.redundancy ? 2 : 1
  const perRack = game.switches.access.rj45 - 1 // one port of each access switch is its uplink
  const asServers = (c) => c.apps.flatMap((app) => [['7u', app.servers.n7], ['3u', app.servers.n3]].flatMap(([size, count]) =>
    Array.from({ length: count }, () => ({ kind: 'server', customer: c.name, type: app.type, size, sizeU: game.servers[app.type][size].sizeU }))))
  const groups = options.mixRacks
    ? [{ label: 'Servers', servers: customers.flatMap(asServers) }]
    : customers.map((c) => ({ label: c.name, servers: asServers(c) }))
  const serverRacks = packServers(groups, { rackU: game.rack.sizeU, accessU: least * game.switches.access.sizeU, serversPerRack: perRack })
  const servers = serverRacks.reduce((s, r) => s + r.servers.length, 0)

  const services = planServices(customers, options.redundancy)
  const network = planNetwork(game, { customers, serverRacks: serverRacks.length, servers, services, redundancy: options.redundancy })
  warnings.push(...network.warnings)

  const device = (kind, item, count) => Array.from({ length: count }, () => ({ kind, name: item.name, sizeU: item.sizeU }))
  const storages = customers.filter((c) => c.storage).map((c) => c.storage)
  const racks = placeDevices(serverRacks, [
    ...device('core', game.switches.core, network.core),
    ...device('aggregation', game.switches.aggregation, network.aggregation),
    ...device('router', game.switches.router, services.routers),
    ...device('firewall', game.switches.firewall, services.firewalls),
    ...storages.flatMap((s) => [...device('storageBox', game.storage.box, s.boxes), ...device('storageSwitch', game.storage.switch, s.switches)]),
  ], { rackU: game.rack.sizeU, networkRack: options.networkRack })

  const shopping = shoppingList([
    ...customers.flatMap((c) => c.apps.flatMap((app) => ['7u', '3u'].map((size) => ({
      item: game.servers[app.type][size], qty: app.servers[size === '7u' ? 'n7' : 'n3'], name: `${app.label} server ${size.toUpperCase()}`,
    })))),
    { item: game.rack, qty: racks.length },
    { item: game.switches.access, qty: network.access },
    { item: game.switches.aggregation, qty: network.aggregation },
    { item: game.switches.core, qty: network.core },
    { item: game.switches.router, qty: services.routers },
    { item: game.switches.firewall, qty: services.firewalls },
    // The Internet device stands in the DMZ, behind a wall with a price of its own.
    { item: { key: 'dmzWall', name: 'DMZ wall, to reach the Internet device', price: game.building.dmz.price, unlockXp: 0 }, qty: services.internet.length ? 1 : 0 },
    ...Object.entries(network.modules).map(([key, qty]) => ({ item: game.modules[key], qty })),
    ...storages.flatMap((s) => [
      { item: game.storage.box, qty: s.boxes },
      { item: game.storage.switch, qty: s.switches },
      { item: game.storage.hba, qty: s.hbas },
      ...(s.disks ? [{ item: s.disks.disk, qty: s.disks.count * s.boxes }] : []),
    ]),
  ])

  const building = planBuilding(game.building, racks.length)
  if (building.overflow) warnings.push(`${racks.length} racks do not fit: the building has ${racks.length - building.overflow} rack places on its ${game.building.floors.length} floors`)

  const result = {
    options, customers, racks, network, services, shopping, warnings, building, repeated: repeatedRacks(racks), dmzPrice: game.building.dmz.price,
    cables: { ...network.cables, fibre: (network.cables.fibre ?? 0) + storages.reduce((s, x) => s + x.fibreCables, 0) },
    totals: {
      ...totals(shopping, customers, Number(options.coins) || 0),
      servers, racks: racks.length, switches: network.access + network.aggregation + network.core,
      iops: customers.reduce((s, c) => s + c.apps.reduce((t, a) => t + a.servers.iops, 0), 0),
      iopsNeeded: customers.reduce((s, c) => s + c.apps.reduce((t, a) => t + a.iops, 0), 0),
      gbit: network.totalGbit,
      finePerHour: customers.reduce((s, c) => s + c.finePerHour, 0),
    },
  }
  result.steps = buildSteps(result)
  return result
}
