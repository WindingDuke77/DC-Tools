// Where the racks stand and what the building itself costs. `building` is game.building: floors with their rack
// places and walls, the DMZ, the wall price, the patch panels between the floors and the Designer Room.

// Racks fill the ground floor first. The wall figures are an estimate from a new game: a floor's walls are spread
// evenly over its rack places, and each wall bought raises the price of the next.
export function planBuilding(building, racks) {
  let left = racks, walls = 0
  const floors = building.floors.map((floor) => {
    const here = Math.min(left, floor.rackMounts)
    left -= here
    walls += Math.ceil(here * floor.walls / floor.rackMounts)
    return { name: floor.name, racks: here, rackMounts: floor.rackMounts }
  })
  let wallCost = 0
  for (let n = 0; n < walls; n++) wallCost += building.wallPrice * building.wallPriceGrowth ** n
  return {
    floors, walls, wallCost: Math.round(wallCost),
    // Racks beyond every floor: the plan does not fit the building.
    overflow: left,
    upstairs: floors.slice(1).reduce((sum, floor) => sum + floor.racks, 0),
    floorLinks: building.floorPatchPanels.count * building.floorPatchPanels.linksEach,
  }
}

// Racks with the same contents, whoever they serve: candidates for one saved configuration from the Designer Room.
// Returns [{ first, count }] for every layout used more than once, most used first.
export function repeatedRacks(racks) {
  const groups = new Map()
  racks.forEach((rack, index) => {
    const key = JSON.stringify([rack.accessU, rack.devices.map((d) => d.kind).sort(), rack.servers.map((s) => `${s.type} ${s.size}`).sort()])
    const group = groups.get(key) ?? { first: index, count: 0 }
    group.count++
    groups.set(key, group)
  })
  return [...groups.values()].filter((g) => g.count > 1).sort((a, b) => b.count - a.count)
}
