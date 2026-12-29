// The build order, in the order it is done in game. Each step: { id, group, text }.
const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

export function buildSteps(plan) {
  const steps = []
  const add = (group, text) => steps.push({ id: `${group}-${steps.length}`, group, text })
  const { network, services, racks, customers, building } = plan

  add('Racks', `Place ${n(racks.length, 'rack')}${building.upstairs ? `: ${building.floors.map((f) => `${f.racks} on the ${f.name.toLowerCase()}`).join(', ')}` : ''}.`)
  if (building.upstairs) add('Racks', `Customer bases are all downstairs, so link the floors through the patch panels built into the east and west walls (${building.floorLinks} fibre links in all).`)
  for (const c of customers) {
    for (const app of c.apps) {
      const parts = [app.servers.n7 && `${app.servers.n7} x 7U`, app.servers.n3 && `${app.servers.n3} x 3U`].filter(Boolean).join(' + ')
      add('Servers', `${c.name}, ${app.label}: rack ${parts} and give each an IP in that app's subnet (${app.servers.count} of ${app.usableIps} usable).`)
    }
  }
  add('Network', `Put ${n(network.access, 'access switch', 'access switches')} in the server racks${plan.options.redundancy ? ', two per rack' : ''}.`)
  if (network.aggregation) add('Network', `Rack ${n(network.aggregation, 'aggregation switch', 'aggregation switches')}.`)
  if (network.core) add('Network', `Rack ${n(network.core, 'core switch', 'core switches')}.`)
  for (const row of plan.shopping.filter((r) => r.packs)) add('Network', `Fit ${row.qty} x ${row.name} (${n(row.packs, 'pack')}).`)
  for (const link of network.links) {
    const cable = link.medium === 'copper' ? 'copper' : link.medium === 'qsfp' ? 'four-lane fibre' : 'fibre'
    add('Cabling', `${link.from} to ${link.to}: ${n(link.count, `${cable} cable`)}${link.lacp ? `, in LACP groups of ${link.lacp}` : ''}.`)
  }
  if (customers.some((c) => c.apps.length > 1)) add('Cabling', 'On shared switches, allow each app\'s VLAN only on the ports that carry it.')

  if (services.routers) {
    add('Services', `Rack ${n(services.routers, 'router')}${services.routers > 1 ? ' and give them the same ASN so they share subnets and routes' : ''}.`)
    for (const name of services.subnet) add('Services', `${name}: on the router create a new subnet with an unused VLAN, route it to the customer's app VLAN, then move the requested servers into it.`)
  }
  if (services.firewalls) {
    add('Services', `Buy the DMZ wall on the east side of the starting room (${plan.dmzPrice.toLocaleString('en-GB')} coins): the Internet device is behind it.`)
    add('Services', `Rack ${n(services.firewalls, 'firewall')}${services.firewalls > 1 ? ' and give them the same cluster IP, with a cable between them' : ''}.`)
    for (const name of services.internet) add('Services', `${name}: create a subnet on the router, route it to the app's VLAN with the firewall as next hop, add a firewall rule allowing the app's TCP ports (System X 80 and 443, RISC 22 and 5432, GPU 1521, Mainframe 3270), and cable the firewall to the Internet device.`)
  }
  for (const c of customers.filter((x) => x.storage)) {
    const s = c.storage
    add('Storage', `${c.name}: rack ${n(s.boxes, 'storage box', 'storage boxes')} and ${n(s.switches, 'storage switch', 'storage switches')}${s.fabrics > 1 ? ' as two separate fabrics' : ''}.`)
    if (s.disks) add('Storage', `${c.name}: insert ${s.disks.count} x ${s.disks.disk.name} into each box.`)
    add('Storage', `${c.name}: fit an HBA card in ${n(s.hbas, 'System X or RISC server')}, cable both ports to the storage switches, and cable the switches to the boxes with fibre (${n(s.fibreCables, 'cable')}).`)
    if (s.islTrunks) add('Storage', `${c.name}: join the storage switches with ${n(s.islTrunks, 'ISL trunk')} of two ports each.`)
    add('Storage', `${c.name}: in the storage box settings assign up to ${Math.ceil(s.perServerTB)} TB to each of those servers.`)
  }
  return steps
}
