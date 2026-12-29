// Sizes the network from port counts and bandwidth: access switches in the server racks, an aggregation layer
// when their uplinks need collecting, and a core only when one aggregation switch cannot be the hub.

const sum = (list, f) => list.reduce((total, x) => total + f(x), 0)

// Links from the hub to one customer base, by the kind of ports that base has (4 SFP, 16 SFP + 4 QSFP, 32 QSFP).
export function baseLinks(modules, customer, redundancy) {
  const least = redundancy ? 2 : 1
  const count = (key, most) => Math.min(most, Math.max(least, Math.ceil(customer.gbit / modules[key].gbit)))
  let links
  if (customer.basePorts <= 4) {
    const key = Math.max(least, Math.ceil(customer.gbit / modules.sfpRj45.gbit)) <= 4 ? 'sfpRj45' : 'sfpFiber25'
    links = [{ module: key, count: count(key, 4) }]
  } else if (customer.basePorts <= 20) {
    links = [{ module: 'qsfpFiber40', count: count('qsfpFiber40', 4) }]
    const left = customer.gbit - links[0].count * modules.qsfpFiber40.gbit
    if (left > 0) links.push({ module: 'sfpFiber25', count: Math.min(16, Math.ceil(left / modules.sfpFiber25.gbit)) })
  } else links = [{ module: 'qsfpFiber40', count: count('qsfpFiber40', customer.basePorts) }]
  const capacity = sum(links, (l) => l.count * modules[l.module].gbit)
  return { links, capacity, short: capacity < customer.gbit }
}

// customers: [{ name, gbit, basePorts }]; serverRacks: how many racks hold servers; servers: total servers.
export function planNetwork(game, { customers, serverRacks, servers, services, redundancy }) {
  const { modules, switches } = game
  const add = (tally, key, n) => { if (n) tally[key] = (tally[key] ?? 0) + n }
  const moduleCount = {}, cables = {}, links = [], warnings = []
  const totalGbit = sum(customers, (c) => c.gbit)
  const least = redundancy ? 2 : 1
  const access = serverRacks * least
  const serverCables = servers * least

  links.push({ from: 'Servers', to: 'Access switches', count: serverCables, medium: 'copper', gbit: game.serverPortGbit })
  add(cables, 'copper', serverCables)

  // One customer whose base has an SFP port for every access switch needs no layer in between.
  const only = customers.length === 1 && !services.routers ? customers[0] : null
  const baseSfp = only ? (only.basePorts <= 4 ? 4 : only.basePorts <= 20 ? 16 : 0) : 0
  if (only && access <= baseSfp) {
    links.push({ from: 'Access switches', to: `${only.name} base`, count: access, medium: 'copper', gbit: switches.access.rj45Gbit, module: 'sfpRj45', load: totalGbit })
    // Some cages of an early base already hold a copper module; only the rest need one bought.
    add(moduleCount, 'sfpRj45', Math.max(0, access - (only.baseFittedModules ?? 0)))
    add(cables, 'copper', access)
    return { mode: 'direct', access, aggregation: 0, core: 0, links, modules: moduleCount, cables, totalGbit, warnings }
  }

  const bases = customers.map((c) => ({ customer: c, ...baseLinks(modules, c, redundancy) }))
  for (const b of bases) if (b.short) warnings.push(`${b.customer.name}: the base's ports carry ${b.capacity} Gbit/s, below the ${b.customer.gbit.toFixed(1)} Gbit/s its apps need`)
  const ofSlot = (slot) => sum(bases, (b) => sum(b.links.filter((l) => modules[l.module].slot === slot), (l) => l.count))
  const serviceLinks = (services.routers + services.firewalls) * least
  const sfpDown = access + ofSlot('sfp')
  const qsfpAtHub = ofSlot('qsfp') + serviceLinks

  const forPorts = Math.ceil(sfpDown / switches.aggregation.sfp)
  let aggregation = Math.max(least, forPorts)
  // A redundant pair of aggregation switches carries a small build on its own, joined by a two-cable trunk.
  const pair = redundancy && forPorts <= 2 && qsfpAtHub <= 2 * (switches.aggregation.qsfp - 2)
  let core = 0, uplinks = 0
  if (!pair && (aggregation > 1 || qsfpAtHub > switches.aggregation.qsfp)) {
    // Each aggregation switch has four QSFP uplinks; add switches until those carry the load.
    aggregation = Math.max(aggregation, Math.ceil(totalGbit / (switches.aggregation.qsfp * modules.qsfpFiber40.gbit)))
    uplinks = Math.min(switches.aggregation.qsfp, Math.max(least, Math.ceil(totalGbit / aggregation / modules.qsfpFiber40.gbit)))
    core = Math.max(least, Math.ceil((aggregation * uplinks + qsfpAtHub) / switches.core.qsfp))
    // Each extra core switch joins the others through a two-cable trunk, which takes four more ports.
    while (aggregation * uplinks + qsfpAtHub + (core - 1) * 4 > core * switches.core.qsfp) core++
  }
  const aggName = aggregation > 1 ? 'Aggregation switches' : 'Aggregation switch'
  const hub = core ? 'Core switches' : aggName

  links.push({ from: 'Access switches', to: aggName, count: access, medium: 'copper', gbit: switches.access.rj45Gbit, module: 'sfpRj45' })
  add(moduleCount, 'sfpRj45', access)
  add(cables, 'copper', access)
  if (pair) {
    links.push({ from: aggName, to: aggName, count: 2, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40', lacp: 2 })
    add(moduleCount, 'qsfpFiber40', 4)
    add(cables, 'qsfp', 2)
  }
  if (core) {
    links.push({ from: 'Aggregation switches', to: 'Core switches', count: aggregation * uplinks, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40', load: totalGbit, lacp: uplinks > 1 ? uplinks : 0 })
    add(moduleCount, 'qsfpFiber40', aggregation * uplinks * 2)
    add(cables, 'qsfp', aggregation * uplinks)
    if (core > 1) {
      links.push({ from: 'Core switches', to: 'Core switches', count: (core - 1) * 2, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40', lacp: 2 })
      add(moduleCount, 'qsfpFiber40', (core - 1) * 4)
      add(cables, 'qsfp', (core - 1) * 2)
    }
  }
  for (const b of bases) {
    for (const l of b.links) {
      const m = modules[l.module]
      // SFP links land on aggregation; QSFP links on the hub.
      const from = m.slot === 'sfp' ? aggName : hub
      links.push({ from, to: `${b.customer.name} base`, count: l.count, medium: m.medium === 'copper' ? 'copper' : m.slot === 'qsfp' ? 'qsfp' : 'fibre', gbit: m.gbit, module: l.module, load: b.customer.gbit, lacp: l.count > 1 ? l.count : 0 })
      add(moduleCount, l.module, l.count * 2 - (l.module === 'sfpRj45' ? Math.min(l.count, b.customer.baseFittedModules ?? 0) : 0))
      add(cables, m.medium === 'copper' ? 'copper' : m.slot === 'qsfp' ? 'qsfp' : 'fibre', l.count)
    }
  }
  const service = (name, n) => {
    if (!n) return
    links.push({ from: hub, to: name, count: n * least, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40', lacp: least > 1 ? least : 0 })
    add(moduleCount, 'qsfpFiber40', n * least * 2)
    add(cables, 'qsfp', n * least)
  }
  service(services.routers > 1 ? 'Routers' : 'Router', services.routers)
  service(services.firewalls > 1 ? 'Firewalls' : 'Firewall', services.firewalls)
  if (services.firewalls) {
    links.push({ from: services.firewalls > 1 ? 'Firewalls' : 'Firewall', to: 'Internet device', count: services.firewalls, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40' })
    add(moduleCount, 'qsfpFiber40', services.firewalls * 2)
    add(cables, 'qsfp', services.firewalls)
  }
  if (services.firewalls > 1) {
    // Firewalls sharing a cluster IP need a link of their own to stay in step (in-game firewall help).
    links.push({ from: 'Firewalls', to: 'Firewalls', count: 1, medium: 'qsfp', gbit: modules.qsfpFiber40.gbit, module: 'qsfpFiber40' })
    add(moduleCount, 'qsfpFiber40', 2)
    add(cables, 'qsfp', 1)
  }
  return { mode: core ? 'core' : 'aggregated', access, aggregation, core, links, modules: moduleCount, cables, totalGbit, warnings }
}
