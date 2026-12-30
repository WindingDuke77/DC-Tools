// The shared form of a blueprint, and the way from a planner rack to one.
import { catalogue, firstFree, newDevice, priceOf } from './catalogue.js'
import { connect, portsOf, setModule, wireServers } from './wiring.js'

// A blueprint as it is shared and stored: the game's own fields, with the price the game would ask.
export const complete = (game, blueprint) => ({ ...blueprint, price: priceOf(game, catalogue(game), blueprint.devices) })
export const encode = (game, blueprint) => btoa(unescape(encodeURIComponent(JSON.stringify(complete(game, blueprint)))))

// A rack from the planner as a blueprint: the access switches on top, then the other devices, then the servers,
// with every server cabled to a switch. rack: { label, accessU, devices: [{ kind }], servers: [{ type, size }] }.
export function fromPlannerRack(game, rack, displayName) {
  const items = catalogue(game), s = game.switches
  const item = (entry) => items.find((i) => i.kind === entry.kind && i.prefabID === entry.itemId)
  const kinds = { core: [1, s.core], aggregation: [1, s.aggregation], router: [3, s.router], firewall: [4, s.firewall], storageBox: [5, game.storage.box], storageSwitch: [6, game.storage.switch] }
  const wanted = [
    ...Array.from({ length: rack.accessU / s.access.sizeU }, () => ({ kind: 1, itemId: s.access.itemId })),
    ...rack.devices.map((d) => ({ kind: kinds[d.kind][0], itemId: kinds[d.kind][1].itemId })),
    ...rack.servers.map((server) => ({ kind: 0, itemId: game.servers[server.type][server.size].itemId })),
  ]
  const devices = []
  for (const entry of wanted) devices.push(newDevice(item(entry), firstFree(devices, item(entry).sizeU)))
  const blueprint = { displayName: displayName.slice(0, 60), hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices, sfps: [], cables: [] }
  return wireServers(blueprint, game).blueprint
}

// A rack to try the page with: one of each kind of device and of cable. This exact rack was added to a save,
// bought and placed in the game, and every module and cable came out on the port it has here.
export function example(game) {
  const items = catalogue(game), s = game.switches
  const names = ['System X server 3U', s.access.name, s.sfp4.name, s.aggregation.name, s.core.name, game.patchPanels[1].name, game.storage.box.name, game.storage.switch.name]
  const devices = []
  for (const name of names) { const item = items.find((i) => i.name === name); devices.push(newDevice(item, firstFree(devices, item.sizeU))) }
  devices[0].label = 'Web server'
  devices[6].diskSlots[0] = devices[6].diskSlots[1] = game.storage.disks[0].itemId
  let b = { displayName: 'Example rack', hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices, sfps: [], cables: [] }
  const port = (device, type, nth = 0) => portsOf(b.devices[device]).filter((p) => p.type === type)[nth]
  const fit = (device, type, nth, module) => { b = setModule(b, game, device, port(device, type, nth), module) }
  const cable = (a, c, colour) => { b = connect(b, game, { deviceIndex: a[0], port: port(...a) }, { deviceIndex: c[0], port: port(...c) }, colour) }
  cable([0, 'rj45', 0], [1, 'rj45', 0]) // server to switch
  fit(2, 'sfp', 0, game.modules.sfpRj45.itemId); cable([2, 'sfp', 0], [1, 'rj45', 1]) // copper module to switch
  fit(2, 'sfp', 1, game.modules.sfpFiber10.itemId); fit(3, 'sfp', 0, game.modules.sfpFiber10.itemId); cable([2, 'sfp', 1], [3, 'sfp', 0]) // fibre
  fit(3, 'qsfp', 0, game.modules.qsfpFiber40.itemId); fit(4, 'qsfp', 0, game.modules.qsfpFiber40.itemId); cable([3, 'qsfp', 0], [4, 'qsfp', 0]) // four-lane fibre
  fit(2, 'sfp', 2, game.modules.sfpFiber25.itemId); cable([2, 'sfp', 2], [5, 'fibre', 0]) // module to patch panel
  cable([0, 'rj45', 1], [5, 'rj45', 0]) // server to patch panel
  cable([6, 'san', 0], [7, 'san', 0], { r: 1, g: 0, b: 1, a: 1 }) // storage, in a colour of its own
  return b
}
