// Shopping list, totals, what must be unlocked, and upkeep.

// lines: [{ item, qty }] where item is a game data entry ({ key, name?, price, unlockXp, eolHours?, packSize? }).
export function shoppingList(lines) {
  const merged = new Map()
  for (const { item, qty, name } of lines) {
    if (!qty) continue
    const row = merged.get(item.key) ?? { key: item.key, name: name ?? item.name ?? item.key, qty: 0, item }
    row.qty += qty
    merged.set(item.key, row)
  }
  return [...merged.values()].map(({ item, ...row }) => {
    const packs = item.packSize ? Math.ceil(row.qty / item.packSize) : null
    const buy = packs ? packs * item.packSize : row.qty
    return {
      ...row, packs, buy, unitPrice: item.price, total: (packs ?? row.qty) * item.price, unlockXp: item.unlockXp,
      // A device is replaced once per lifetime, so its price spread over that lifetime is what it costs to keep.
      upkeepPerHour: item.eolHours ? row.qty * item.price / item.eolHours : 0,
    }
  })
}

export function totals(rows, customers, coins) {
  const cost = rows.reduce((s, r) => s + r.total, 0)
  return {
    cost,
    upkeepPerHour: rows.reduce((s, r) => s + r.upkeepPerHour, 0),
    unlockXp: Math.max(0, ...rows.map((r) => r.unlockXp)),
    reputation: Math.max(0, ...customers.map((c) => c.reputation ?? 0)),
    shortfall: coins > 0 ? Math.max(0, cost - coins) : null,
  }
}
