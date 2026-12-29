// The calculator's input as plain data, and how it is kept: in the browser, in saved plans and in share links.
// No React here, so the conversions can be tested on their own.
import { DEFAULT_OPTIONS } from './engine/plan.js'

export const EMPTY_PLAN = { customers: [], options: { ...DEFAULT_OPTIONS }, done: [] }
const TYPES = ['system', 'risc', 'mainframe', 'gpu']
const LEGACY_BASE = { small: 4, medium: 20, large: 32 }

let nextUid = 1
export const withUid = (customer) => ({ uid: nextUid++, storageTB: '', subnetRequest: false, internetRequest: false, ...customer })

// Anything read from storage or a link is untrusted: keep only the fields and value kinds the planner knows.
export function cleanPlan(raw, game) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.customers)) return null
  const amount = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(Number(v), 100_000_000) : 0)
  const customers = raw.customers.slice(0, 60).map((c) => {
    const shared = { storageTB: amount(c?.storageTB) || (c?.storageTB === '0' || c?.storageTB === 0 ? '0' : ''), subnetRequest: c?.subnetRequest === true, internetRequest: c?.internetRequest === true }
    if (Number.isInteger(c?.id) && game.customers.some((g) => g.id === c.id)) return withUid({ id: c.id, ...shared })
    if (!c?.apps || typeof c.apps !== 'object') return null
    return withUid({
      name: typeof c.name === 'string' ? c.name.slice(0, 40) : 'Custom',
      basePorts: [4, 20, 32].includes(c.basePorts) ? c.basePorts : 4,
      apps: Object.fromEntries(TYPES.map((t) => [t, amount(c.apps[t])])),
      ...shared,
    })
  }).filter(Boolean)
  const options = { ...DEFAULT_OPTIONS }
  // autoRequests is off for plans saved before it existed, so they keep the requests their owner ticked.
  for (const key of ['redundancy', 'networkRack', 'mixRacks', 'dualFabric', 'autoRequests']) options[key] = raw.options?.[key] === true
  if (['cheapest', 'fewest', '3u', '7u'].includes(raw.options?.strategy)) options.strategy = raw.options.strategy
  options.coins = amount(raw.options?.coins)
  const done = Array.isArray(raw.done) ? raw.done.filter((s) => typeof s === 'string').slice(0, 500) : []
  return { customers, options, done }
}

// A setup saved by the old calculator: one set of IOPS inputs, a gateway size and a redundancy switch.
export function fromLegacy(config, game) {
  if (!config || typeof config !== 'object' || !config.iopsInputs) return null
  const apps = Object.fromEntries(TYPES.map((t) => [t, parseInt(config.iopsInputs[t]) || 0]))
  const fits = (c) => TYPES.every((t) => (c.apps[t]?.iops ?? 0) === apps[t])
  // The old site misspelt some names, so fall back on the one customer with exactly these requirements.
  const alike = game.customers.filter(fits)
  const known = game.customers.find((c) => c.name === config.customerName) ?? (alike.length === 1 ? alike[0] : null)
  const sameAsKnown = known && fits(known)
  return cleanPlan({
    customers: [sameAsKnown ? { id: known.id } : { name: config.customerName || 'Custom', basePorts: LEGACY_BASE[config.gatewayType] ?? 4, apps }],
    options: { redundancy: config.redundancyEnabled === true || config.fallbackEnabled === true, networkRack: config.dedicatedNetworkRack === true, mixRacks: config.mixedRacks === true, autoRequests: true },
  }, game)
}

// What a share link or a saved plan carries: the input without the ids used only on screen.
export const portable = (plan) => ({
  customers: plan.customers.map((c) => Object.fromEntries(Object.entries(c).filter(([key]) => key !== 'uid'))),
  options: plan.options,
})

// The sender's coins stay out of the link: the budget is theirs, not the reader's.
export const encode = (plan) => btoa(unescape(encodeURIComponent(JSON.stringify({ ...portable(plan), options: { ...plan.options, coins: 0 } }))))
export function decode(text) {
  try { return JSON.parse(decodeURIComponent(escape(atob(text)))) } catch { return null }
}
