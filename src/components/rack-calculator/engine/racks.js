// Packs devices into racks by height. A server rack keeps room at the top for its access switches and holds no
// more servers than those switches have ports for.

// groups: [{ label, servers: [{ sizeU, ... }] }]. Each group starts on a fresh rack.
export function packServers(groups, { rackU, accessU, serversPerRack }) {
  const racks = []
  for (const group of groups) {
    const own = []
    for (const server of [...group.servers].sort((a, b) => b.sizeU - a.sizeU)) {
      let rack = own.find((r) => r.usedU + server.sizeU <= rackU && r.servers.length < serversPerRack)
      if (!rack) {
        rack = { label: group.label, servers: [], devices: [], usedU: accessU, accessU }
        own.push(rack)
      }
      rack.servers.push(server)
      rack.usedU += server.sizeU
    }
    racks.push(...own)
  }
  return racks
}

// Puts the remaining devices (aggregation, core, router, firewall, storage) into free space, or into racks of
// their own when `networkRack` is set. devices: [{ kind, name, sizeU }].
export function placeDevices(racks, devices, { rackU, networkRack }) {
  const extra = []
  for (const device of [...devices].sort((a, b) => b.sizeU - a.sizeU)) {
    const pool = networkRack ? extra : [...racks, ...extra]
    let rack = pool.find((r) => r.usedU + device.sizeU <= rackU)
    if (!rack) {
      rack = { label: 'Network', servers: [], devices: [], usedU: 0, accessU: 0 }
      extra.push(rack)
    }
    rack.devices.push(device)
    rack.usedU += device.sizeU
  }
  return [...extra, ...racks]
}
