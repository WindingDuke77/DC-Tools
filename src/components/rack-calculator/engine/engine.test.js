// Cases worked out by hand from the game's rules and prices (src/data/game.json).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { plan } from './plan.js'
import { serverMix, ipsForIops } from './servers.js'
import { disksFor, planStorage } from './storage.js'
import { requestsFor } from './services.js'
import { planBuilding, repeatedRacks } from './building.js'

const game = JSON.parse(fs.readFileSync(new URL('../../../data/game.json', import.meta.url), 'utf8'))
const row = (p, key) => p.shopping.find((r) => r.key === key)

test('server mix: cheapest within the IP limit, and the other strategies', () => {
  const system = game.servers.system
  assert.deepEqual(serverMix(system, 40000, 13), { n3: 8, n7: 0, count: 8, cost: 3200, iops: 40000, sizeU: 24, overIps: false })
  // 60 x 3U would be cheapest for 300,000 IOPS but only 29 IPs exist: 7U servers have to take over.
  const tight = serverMix(system, 300000, 29)
  assert.ok(tight.count <= 29 && tight.iops >= 300000 && tight.n7 > 0)
  assert.equal(serverMix(system, 300000, 125, 'fewest').count, 25)
  assert.deepEqual([serverMix(system, 60000, 61, '7u').n7, serverMix(system, 60000, 61, '7u').n3], [5, 0])
  assert.equal(serverMix(system, 100000, 13, '3u').overIps, true)
  assert.deepEqual([40000, 140000, 280000, 300000, 640000].map(ipsForIops), [13, 29, 61, 125, 253])
})

test('the first customer needs eight servers, one rack and one switch, nothing more', () => {
  const p = plan(game, { customers: [{ id: 0 }] })
  assert.equal(p.customers[0].name, 'Bermuda Triangle Backup')
  assert.deepEqual([p.totals.servers, p.totals.racks, p.network.access, p.network.aggregation, p.network.core], [8, 1, 1, 0, 0])
  assert.equal(p.network.mode, 'direct')
  assert.equal(p.totals.gbit, 2)
  // 8 x 400 servers + 1,250 rack + 250 switch. The base's own copper module takes the cable: nothing to unlock.
  assert.deepEqual([p.totals.cost, p.totals.unlockXp, row(p, 'SFP_RJ45')], [3200 + 1250 + 250, 0, undefined])
  // Three access switches into a 4-port base: two cages are fitted, the third needs a module from a pack of five.
  const three = plan(game, { customers: [{ id: 5 }] })
  assert.deepEqual([three.network.access, row(three, 'SFP_RJ45').qty, row(three, 'SFP_RJ45').packs, row(three, 'SFP_RJ45').buy], [3, 1, 1, 5])
  assert.deepEqual(p.warnings, [])
  assert.ok(p.steps.length > 4 && p.steps.every((s) => s.text.endsWith('.')))
  // Upkeep: servers last 4 hours, the switch 4 hours; racks and modules do not wear out.
  assert.equal(p.totals.upkeepPerHour, 8 * 400 / 4 + 250 / 4)
})

test('redundancy doubles access switches and links', () => {
  const p = plan(game, { customers: [{ id: 0 }], options: { redundancy: true } })
  assert.equal(p.network.access, 2)
  assert.equal(p.network.links[0].count, 16)
  assert.equal(p.racks[0].usedU, 8 * 3 + 2)
})

test('a large customer gets aggregation, and a core only when needed', () => {
  const big = game.customers.find((c) => c.basePorts === 32)
  const p = plan(game, { customers: [{ id: big.id }] })
  assert.ok(p.network.aggregation >= 1 && p.network.access === p.racks.filter((r) => r.servers.length).length)
  assert.ok(p.totals.iops >= p.totals.iopsNeeded)
  const toBase = p.network.links.filter((l) => l.to === `${big.name} base`)
  assert.ok(toBase.reduce((s, l) => s + l.count * l.gbit, 0) >= p.totals.gbit)
  for (const rack of p.racks) assert.ok(rack.usedU <= game.rack.sizeU && rack.servers.length <= 15)
  if (p.network.core) assert.ok(p.network.aggregation > 1 || toBase.reduce((s, l) => s + l.count, 0) > 4)
})

test('two customers share the upper layers; service requests add one router and one firewall', () => {
  const [a, b] = [game.customers[9], game.customers[20]]
  const p = plan(game, { customers: [{ id: a.id, subnetRequest: true }, { id: b.id, internetRequest: true }], options: { autoRequests: false } })
  assert.equal(p.customers.length, 2)
  assert.deepEqual([p.services.routers, p.services.firewalls], [1, 1])
  assert.ok(p.network.links.some((l) => l.to === 'Internet device'))
  assert.equal(row(p, game.switches.router.key).qty, 1)
  assert.equal(p.totals.reputation, Math.max(a.reputation, b.reputation))
  assert.ok(p.steps.some((s) => s.group === 'Services' && s.text.includes('TCP ports')))
  // Every server rack label is one of the two customers: racks are not shared unless asked.
  assert.ok(p.racks.filter((r) => r.servers.length).every((r) => [a.name, b.name].includes(r.label)))
  const mixed = plan(game, { customers: [{ id: a.id }, { id: b.id }], options: { mixRacks: true } })
  assert.ok(mixed.totals.racks <= p.totals.racks)
})

test('service requests follow the sign-up order, as seen in a save with all 34 customers', () => {
  const ask = (n, apps) => requestsFor(game.serviceRequests, game.storage.hba.serverTypes, n, apps)
  assert.deepEqual(ask(2, { system: 80000 }), { subnetRequest: false, internetRequest: false, storageTB: 0 })
  assert.deepEqual(ask(3, { system: 80000 }), { subnetRequest: true, internetRequest: false, storageTB: 0 })
  assert.deepEqual(ask(5, { system: 80000 }), { subnetRequest: false, internetRequest: true, storageTB: 0 })
  // In that save the 10th customer signed (System X 250,000, RISC 350,000) was asked for 500 TB and 700 TB.
  assert.deepEqual(ask(10, { system: 250000, risc: 350000, mainframe: 640000, gpu: 350000 }), { subnetRequest: false, internetRequest: true, storageTB: 1200 })
  // The 26th (System X 40,000) got both network requests and the 256 TB minimum.
  assert.deepEqual(ask(26, { system: 40000 }), { subnetRequest: true, internetRequest: true, storageTB: 256 })

  const three = plan(game, { customers: [{ id: 0 }, { id: 1 }, { id: 2 }] })
  assert.deepEqual(three.customers.map((c) => c.subnetRequest), [false, false, true])
  assert.equal(three.services.routers, 1)
  assert.equal(plan(game, { customers: [{ id: 0 }, { id: 1 }, { id: 2 }], options: { autoRequests: false } }).services.routers, 0)
  // A typed figure replaces the game's own, and 0 means no storage.
  const tenth = (storageTB) => plan(game, { customers: [...Array.from({ length: 9 }, (_, id) => ({ id })), { id: 9, storageTB }] }).customers[9].storage
  assert.ok(tenth('').tb >= 256)
  assert.equal(tenth('300').tb, 300)
  assert.equal(tenth('0'), null)
})

test('ports add up: core trunks are counted, and a small redundant build needs no core', () => {
  // Eleven large customers once needed 65 QSFP ports on two core switches (64).
  const big = plan(game, { customers: Array.from({ length: 11 }, (_, i) => ({ id: 21 + i, internetRequest: i === 0 })), options: { autoRequests: false } })
  const at = (name) => big.network.links.filter((l) => l.from === name || l.to === name).reduce((s, l) => s + l.count * (l.from === l.to ? 2 : 1), 0)
  assert.ok(at('Core switches') <= big.network.core * game.switches.core.qsfp)

  const small = plan(game, { customers: [{ id: 5 }], options: { redundancy: true } })
  assert.deepEqual([small.network.aggregation, small.network.core], [2, 0])
  assert.ok(small.network.links.some((l) => l.from === 'Aggregation switches' && l.to === 'Aggregation switches' && l.count === 2))

  // Two firewalls sharing a cluster IP get a link of their own.
  const pair = plan(game, { customers: [{ id: 18, internetRequest: true }], options: { redundancy: true, autoRequests: false } })
  assert.ok(pair.network.links.some((l) => l.from === 'Firewalls' && l.to === 'Firewalls'))
  // A custom 4-port base has the same two fitted modules as the game's own.
  const own = (c) => plan(game, { customers: [c] }).totals.cost
  assert.equal(own({ name: 'Mine', basePorts: 4, apps: { system: 40000 } }), own({ id: 0 }))
  // Each storage fabric reaches the box, and the per-server figure covers the request.
  const s = planStorage(game.storage, 20, 4, true)
  assert.ok(s.fibreCables >= s.hbas * 2 + 2)
  assert.ok(Math.ceil(planStorage(game.storage, 260, 40).perServerTB) * planStorage(game.storage, 260, 40).hbas >= 260)
})

test('storage follows the tutorial: full box of the largest disks gives 268.8 TB, 256 TB by bandwidth', () => {
  const s = game.storage
  const full = disksFor(s, 268.8)
  assert.deepEqual([full.disk.gb, full.count], [7680, 16])
  assert.ok(Math.abs(full.effectiveTB - 268.8) < 1e-9)
  assert.equal(disksFor(s, 300), null)
  assert.equal(disksFor(s, 1).count, 6) // fewer than six disks give no protection
  const p = planStorage(s, 320, 40)
  assert.deepEqual([p.boxes, p.hbas], [2, 10]) // 256 TB per box, 32 TB per HBA
  assert.ok(p.switches >= 2 && p.islTrunks === p.switches - 1)
  assert.match(planStorage(s, 320, 4).warnings[0], /needs 10 servers with an HBA card/)
  assert.equal(planStorage(s, 64, 10, true).fabrics, 2)
  assert.equal(planStorage(s, 0, 10), null)
})

test('custom requirements and an empty plan', () => {
  assert.equal(plan(game, { customers: [] }), null)
  assert.equal(plan(game, { customers: [{ name: 'Mine', apps: { gpu: 0 } }] }), null)
  const p = plan(game, { customers: [{ name: 'Mine', basePorts: 20, apps: { gpu: 120000, risc: 50000 }, storageTB: 64 }], options: { coins: 1000 } })
  assert.deepEqual(p.customers[0].apps.map((a) => a.type), ['gpu', 'risc'])
  assert.ok(p.totals.shortfall > 0)
  assert.equal(p.customers[0].storage.hbas, 2)
  assert.ok(row(p, game.storage.hba.key).qty === 2 && row(p, game.storage.box.key).qty === 1)
})

test('the building: floors, the DMZ wall and repeated racks', () => {
  const b = game.building
  assert.deepEqual(planBuilding(b, 10).floors.map((f) => f.racks), [10, 0])
  // 600 racks: 512 downstairs, 88 up; 1,100 do not fit two floors of 512.
  assert.deepEqual([planBuilding(b, 600).upstairs, planBuilding(b, 600).overflow, planBuilding(b, 1100).overflow], [88, 0, 76])
  // Two walls from a new game: 1,000 then 1,020.
  const two = planBuilding({ ...b, floors: [{ name: 'Ground floor', walls: 2, rackMounts: 2 }] }, 2)
  assert.deepEqual([two.walls, two.wallCost], [2, 2020])
  assert.equal(planBuilding(b, 1).floorLinks, 120)

  const same = { accessU: 1, devices: [], servers: [{ type: 'system', size: '3u' }, { type: 'risc', size: '7u' }] }
  const other = { accessU: 1, devices: [{ kind: 'core' }], servers: [] }
  assert.deepEqual(repeatedRacks([other, same, { ...same, servers: [...same.servers].reverse() }]), [{ first: 1, count: 2 }])

  const net = plan(game, { customers: [{ id: 18, internetRequest: true }], options: { autoRequests: false } })
  assert.equal(row(net, 'dmzWall').total, b.dmz.price)
  assert.ok(net.steps.some((s) => s.text.includes('DMZ wall')))
  assert.equal(row(plan(game, { customers: [{ id: 0 }] }), 'dmzWall'), undefined)
})
