import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import game from '../../data/game.json'
import { plan as buildPlan } from './engine/plan.js'
import { EMPTY_PLAN, cleanPlan, decode, encode, fromLegacy, portable, withUid } from './planState.js'

const CURRENT = 'dc-tools-plan'
const SAVED = 'dc-tools-plans'
const LEGACY_SAVED = 'dc-tools-offers'

const load = (key) => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or blocked: the page still works */ } }

function initialPlan(params) {
  const shared = params.get('p') ? cleanPlan(decode(params.get('p')), game) : params.get('cfg') ? fromLegacy(decode(params.get('cfg')), game) : null
  return shared ?? cleanPlan(load(CURRENT), game) ?? EMPTY_PLAN
}

// Saved plans, with setups from the old calculator carried over the first time.
function initialSaved() {
  const saved = load(SAVED)
  if (Array.isArray(saved)) return saved.filter((s) => s && typeof s.name === 'string' && s.plan)
  const legacy = load(LEGACY_SAVED)
  if (!Array.isArray(legacy)) return []
  return legacy.map((offer) => ({ name: String(offer?.name ?? 'Setup').slice(0, 60), savedAt: offer?.savedAt, plan: fromLegacy(offer?.config, game) }))
    .filter((s) => s.plan).map((s) => ({ ...s, plan: portable(s.plan) }))
}

export default function usePlanState() {
  const [params, setParams] = useSearchParams()
  const [input, setInput] = useState(() => initialPlan(params))
  const [saved, setSaved] = useState(initialSaved)

  useEffect(() => { store(CURRENT, { ...portable(input), done: input.done }) }, [input])
  useEffect(() => { store(SAVED, saved) }, [saved])
  // A shared link is read once; left in the address it would replace the plan again on every reload.
  useEffect(() => { if (params.has('p') || params.has('cfg')) setParams({}, { replace: true }) }, [params, setParams])

  const result = useMemo(() => buildPlan(game, input), [input])

  const patch = (uid, changes) => setInput((p) => ({ ...p, customers: p.customers.map((c) => (c.uid === uid ? { ...c, ...changes } : c)) }))
  return {
    game, input, result, saved,
    addCustomer: (id) => setInput((p) => ({ ...p, customers: [...p.customers, withUid({ id })] })),
    addCustom: () => setInput((p) => {
      // Distinct names keep two custom entries apart in the build steps.
      let n = 1
      while (p.customers.some((c) => c.name === `Custom ${n}`)) n++
      return { ...p, customers: [...p.customers, withUid({ name: `Custom ${n}`, basePorts: 4, apps: { system: 0, risc: 0, mainframe: 0, gpu: 0 } })] }
    }),
    patchCustomer: patch,
    moveCustomer: (uid, by) => setInput((p) => {
      const from = p.customers.findIndex((c) => c.uid === uid)
      const to = from + by
      if (from < 0 || to < 0 || to >= p.customers.length) return p
      const customers = [...p.customers]
      customers.splice(to, 0, ...customers.splice(from, 1))
      return { ...p, customers }
    }),
    removeCustomer: (uid) => setInput((p) => ({ ...p, customers: p.customers.filter((c) => c.uid !== uid) })),
    setOption: (key, value) => setInput((p) => ({ ...p, options: { ...p.options, [key]: value } })),
    toggleDone: (text) => setInput((p) => ({ ...p, done: p.done.includes(text) ? p.done.filter((t) => t !== text) : [...p.done, text] })),
    clearDone: () => setInput((p) => ({ ...p, done: [] })),
    clear: () => { setInput(EMPTY_PLAN); setParams({}, { replace: true }) },
    save: (name) => setSaved((list) => [...list.filter((s) => s.name !== name), { name, savedAt: new Date().toISOString(), plan: portable(input) }]),
    loadSaved: (entry) => { const next = cleanPlan(entry.plan, game); if (next) setInput(next) },
    deleteSaved: (name) => setSaved((list) => list.filter((s) => s.name !== name)),
    shareUrl: () => `${window.location.origin}${window.location.pathname}#/tools/rack-calculator?p=${encodeURIComponent(encode(input))}`,
  }
}
