// The shared form of a blueprint, and the way from a planner rack to one.
import { catalogue, firstFree, newDevice, priceOf } from './catalogue.js'
import { wireServers } from './wiring.js'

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
