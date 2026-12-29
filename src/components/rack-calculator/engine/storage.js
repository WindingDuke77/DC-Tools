// SAN plan for one customer's storage request, by the rules in the game's storage tutorial: a box carries
// 1 TB per Gbit/s of its ports, six or more disks give protection (two disks' worth reserved for parity), and
// data reduction multiplies what is left.

// Cheapest set of equal disks giving one box `tb` of effective space, or null if no size can.
export function disksFor(storage, tb) {
  let best = null
  for (const disk of storage.disks) {
    const each = (disk.gb / 1000) * storage.dataReductionRatio
    // The small subtraction keeps an exact fit (14 disks' worth) from rounding up through float error.
    const count = Math.max(storage.minDisksForRaid, Math.ceil(tb / each - 1e-9) + storage.parityDisks)
    if (count > storage.box.slots) continue
    const cost = count * disk.price
    if (!best || cost < best.cost) best = { disk, count, cost, effectiveTB: (count - storage.parityDisks) * each }
  }
  return best
}

// servers: how many servers of the customer can take an HBA card (System X and RISC only).
export function planStorage(storage, tb, servers, dualFabric = false) {
  if (!tb) return null
  const boxTB = storage.box.ports * storage.box.portGbit / storage.gbitPerTB
  const serverTB = storage.hba.ports * storage.hba.portGbit / storage.gbitPerTB
  const boxes = Math.ceil(tb / boxTB)
  const perBox = tb / boxes
  const disks = disksFor(storage, perBox)
  const hbas = Math.ceil(tb / serverTB)
  const fabrics = dualFabric ? 2 : 1
  // Every fabric needs its own cable to each box.
  const boxLinks = Math.max(fabrics, Math.min(storage.box.ports, Math.ceil(perBox * storage.gbitPerTB / storage.box.portGbit))) * boxes
  const hbaLinks = hbas * storage.hba.ports
  // Each extra switch joins the others through a two-port ISL trunk, which costs two ports at each end.
  let switches = Math.ceil((boxLinks + hbaLinks) / storage.switch.ports)
  while ((switches - 1) * 4 + boxLinks + hbaLinks > switches * storage.switch.ports) switches++
  // Two separate fabrics: each HBA port goes to a different one, so the switches split evenly and never join.
  if (dualFabric) switches = Math.max(2, switches + (switches % 2))
  const warnings = []
  if (!disks) warnings.push(`No disk size fits ${Math.round(perBox)} TB in one storage box`)
  if (hbas > servers) warnings.push(`${tb} TB needs ${hbas} servers with an HBA card, but only ${servers} System X or RISC servers are planned`)
  return {
    tb, boxes, disks, hbas, switches, fabrics,
    islTrunks: switches - fabrics,
    fibreCables: boxLinks + hbaLinks + (switches - fabrics) * 2,
    perServerTB: Math.min(serverTB, tb / hbas), warnings,
  }
}
