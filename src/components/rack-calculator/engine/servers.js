// Server mix for one app: enough IOPS, within the usable IPs of the app's subnet.

// Subnet size the game gives an app, by its requirement. Used only where the data file has no value for an app.
export function ipsForIops(iops) {
  const units = iops / 10000
  return units <= 5 ? 13 : units <= 14 ? 29 : units <= 28 ? 61 : units <= 60 ? 125 : 253
}

// models: { '3u': { price, iops, sizeU }, '7u': { ... } }. strategy: cheapest | fewest | 3u | 7u.
export function serverMix(models, iops, usableIps, strategy = 'cheapest') {
  const small = models['3u'], large = models['7u']
  const mixes = []
  for (let n7 = 0; n7 <= Math.ceil(iops / large.iops); n7++) {
    const n3 = Math.max(0, Math.ceil((iops - n7 * large.iops) / small.iops))
    mixes.push({ n3, n7, count: n3 + n7, cost: n3 * small.price + n7 * large.price, iops: n3 * small.iops + n7 * large.iops, sizeU: n3 * small.sizeU + n7 * large.sizeU })
  }
  const allowed = strategy === '3u' ? mixes.filter((m) => m.n7 === 0) : strategy === '7u' ? mixes.filter((m) => m.n3 === 0) : mixes
  const fits = allowed.filter((m) => m.count <= usableIps)
  const by = strategy === 'fewest' ? (m) => [m.count, m.cost] : (m) => [m.cost, m.count]
  const best = (fits.length ? fits : allowed).reduce((a, b) => {
    const [a1, a2] = by(a), [b1, b2] = by(b)
    return b1 < a1 || (b1 === a1 && b2 < a2) ? b : a
  })
  return { ...best, overIps: best.count > usableIps }
}
