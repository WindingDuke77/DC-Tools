import { useState } from 'react'
import { SERVER_LABELS } from './engine/plan.js'
import { requestsFor } from './engine/services.js'
import { FOCUS, FOCUS_INSET, INPUT, LABEL, PANEL, PRIMARY, QUIET, coins, iconUrl } from './ui.js'

const TYPES = ['system', 'risc', 'mainframe', 'gpu']
const totalIops = (apps) => Object.values(apps).reduce((s, a) => s + (typeof a === 'number' ? a : a.iops), 0)
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const short = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : `${Math.round(n / 1000)}k`)

function Check({ label, hint, checked, onChange }) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer select-none py-1">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className={`mt-0.5 w-4 h-4 rounded accent-indigo-500 ${FOCUS}`} />
      <span>
        <span className="block text-sm text-gray-200">{label}</span>
        {hint && <span className="block text-xs text-gray-400">{hint}</span>}
      </span>
    </label>
  )
}

function Logo({ icon, name }) {
  const url = iconUrl(icon)
  return url
    ? <img src={url} alt="" className="w-8 h-8 rounded-full object-cover bg-gray-800 shrink-0" />
    : <span aria-hidden="true" className="w-8 h-8 rounded-full bg-gray-800 text-gray-400 text-sm font-semibold grid place-items-center shrink-0">{name.slice(0, 1)}</span>
}

function Picker({ game, taken, onPick, onCustom }) {
  const [search, setSearch] = useState('')
  const list = game.customers.filter((c) => !taken.has(c.id) && c.name.toLowerCase().includes(search.toLowerCase()))
  return (
    <div className="mt-3 border border-gray-800 rounded-lg overflow-hidden">
      <div className="p-2 border-b border-gray-800">
        <input type="search" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search customers"
          aria-label="Search customers" className={`${INPUT} w-full`} />
      </div>
      <ul className="max-h-72 overflow-y-auto divide-y divide-gray-800">
        {list.map((c) => (
          <li key={c.id}>
            <button onClick={() => onPick(c.id)} className={`w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-gray-800 ${FOCUS_INSET}`}>
              <Logo icon={c.icon} name={c.name} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-gray-100 truncate">{c.name}</span>
                <span className="block text-xs text-gray-400 tabular-nums">{short(totalIops(c.apps))} IOPS, {c.reputation.toLocaleString('en-GB')} reputation</span>
              </span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="px-3 py-4 text-sm text-gray-400">No customer matches that search.</li>}
      </ul>
      <button onClick={onCustom} className={`w-full px-3 py-2.5 text-sm text-indigo-300 hover:bg-gray-800 border-t border-gray-800 text-left ${FOCUS_INSET}`}>
        Enter my own IOPS instead
      </button>
    </div>
  )
}

function CustomerCard({ game, entry, place, auto, onPatch, onRemove, onMove }) {
  const known = entry.id === undefined ? null : game.customers.find((c) => c.id === entry.id)
  const name = known?.name ?? entry.name
  const canStore = TYPES.some((t) => game.storage.hba.serverTypes.includes(t) && (known ? known.apps[t] : entry.apps[t]))
  const asked = auto ? requestsFor(game.serviceRequests, game.storage.hba.serverTypes, place, Object.fromEntries(TYPES.map((t) => [t, known ? known.apps[t]?.iops ?? 0 : entry.apps[t] ?? 0]))) : null
  const network = asked && [asked.subnetRequest && 'a subnet request', asked.internetRequest && 'an internet access request'].filter(Boolean).join(' and ')
  const arrow = `text-gray-400 hover:text-white w-7 h-8 rounded-lg hover:bg-gray-800 leading-none disabled:opacity-30 disabled:hover:bg-transparent ${FOCUS}`
  return (
    <li className="border border-gray-800 rounded-lg p-3">
      <div className="flex items-center gap-3">
        <Logo icon={known?.icon} name={name} />
        <div className="min-w-0 flex-1">
          {known
            ? <p className="text-sm font-medium text-gray-100 truncate">{name}</p>
            : <input value={entry.name} onChange={(e) => onPatch({ name: e.target.value.slice(0, 40) })} aria-label="Name of this requirement" className={`${INPUT} w-full py-1`} />}
          <p className="text-xs text-gray-400 tabular-nums">{short(totalIops(known ? known.apps : entry.apps))} IOPS{known ? `, ${known.basePorts}-port base` : ''}</p>
        </div>
        <button onClick={onRemove} aria-label={`Remove ${name}`} className={`text-gray-400 hover:text-white w-8 h-8 rounded-lg hover:bg-gray-800 text-lg leading-none ${FOCUS}`}>&times;</button>
      </div>

      {!known && (
        <div className="grid grid-cols-2 gap-2 mt-3">
          {TYPES.map((t) => (
            <label key={t} className="text-xs text-gray-400">
              {SERVER_LABELS[t]} IOPS
              <input type="text" inputMode="numeric" value={entry.apps[t] || ''} placeholder="0"
                onChange={(e) => onPatch({ apps: { ...entry.apps, [t]: Number(e.target.value.replace(/\D/g, '').slice(0, 7)) } })}
                className={`${INPUT} w-full mt-1 tabular-nums`} />
            </label>
          ))}
          <label className="text-xs text-gray-400 col-span-2">
            Customer base
            <select value={entry.basePorts} onChange={(e) => onPatch({ basePorts: Number(e.target.value) })} className={`${INPUT} w-full mt-1`}>
              <option value={4}>4 ports (early customers)</option>
              <option value={20}>16 SFP + 4 QSFP ports</option>
              <option value={32}>32 QSFP ports</option>
            </select>
          </label>
        </div>
      )}

      <div className="mt-2 pt-2 border-t border-gray-800">
        {asked
          ? (
            <div className="flex items-start gap-1">
              <p className="min-w-0 flex-1 text-sm text-gray-200 py-1">Signed {nth(place)}: {network ? `the game sends ${network}.` : 'no network request.'}</p>
              {onMove && (
                <>
                  <button onClick={() => onMove(-1)} disabled={place === 1} aria-label={`Sign ${name} earlier`} className={arrow}>&uarr;</button>
                  <button onClick={() => onMove(1)} disabled={!onMove.canLater} aria-label={`Sign ${name} later`} className={arrow}>&darr;</button>
                </>
              )}
            </div>
          )
          : (
            <>
              <Check label="Subnet request" hint="Needs a router" checked={entry.subnetRequest} onChange={(v) => onPatch({ subnetRequest: v })} />
              <Check label="Internet access request" hint="Needs a router and a firewall" checked={entry.internetRequest} onChange={(v) => onPatch({ internetRequest: v })} />
            </>
          )}
        {(canStore || Number(entry.storageTB) > 0) && (
          <label className="flex items-center justify-between gap-3 py-1 text-sm text-gray-200">
            Storage request
            <span className="flex items-center gap-1.5">
              <input type="text" inputMode="numeric" value={entry.storageTB} placeholder={asked ? String(asked.storageTB) : '0'} aria-label={`Storage for ${name} in TB`}
                onChange={(e) => onPatch({ storageTB: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                className={`${INPUT} w-20 py-1 text-right tabular-nums`} />
              <span className="text-xs text-gray-400">TB</span>
            </span>
          </label>
        )}
        {canStore && asked?.storageTB > 0 && entry.storageTB === '' && (
          <p className="text-xs text-gray-400">The game can ask for up to {asked.storageTB.toLocaleString('en-GB')} TB here. Type the real figure once it does, or 0 for none.</p>
        )}
      </div>
    </li>
  )
}

export default function PlanInputs({ state }) {
  const { game, input, saved } = state
  const [picking, setPicking] = useState(input.customers.length === 0)
  const [name, setName] = useState('')
  const [copied, setCopied] = useState(false)
  const freeName = () => { let n = 1; while (saved.some((s) => s.name === `Plan ${n}`)) n++; return `Plan ${n}` }
  const taken = new Set(input.customers.map((c) => c.id).filter((id) => id !== undefined))
  const anyStorage = state.result?.customers.some((c) => c.storage)
  const auto = input.options.autoRequests
  const rules = game.serviceRequests

  const share = () => navigator.clipboard.writeText(state.shareUrl()).then(() => {
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }).catch(() => {})

  return (
    <div className="space-y-4">
      <section className={`${PANEL} p-4`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className={LABEL}>Customers</h2>
          <button onClick={() => setPicking((v) => !v)} aria-expanded={picking} className={picking ? QUIET : PRIMARY}>{picking ? 'Done' : 'Add customer'}</button>
        </div>
        {picking && (
          <Picker game={game} taken={taken}
            onPick={(id) => state.addCustomer(id)}
            onCustom={() => { state.addCustom(); setPicking(false) }} />
        )}
        {input.customers.length > 0 && (
          <>
            <div className="mt-3">
              <Check label="Work out service requests for me" hint="The game hands them out by the order you sign customers, so keep this list in that order"
                checked={auto} onChange={(v) => state.setOption('autoRequests', v)} />
              <p className="text-xs text-gray-400 mt-1">Each request pays {coins(rules.reward)} when done and cuts that customer's income by {rules.incomePenaltyPerOpen * 100}% while it is open.</p>
            </div>
            <ul className="space-y-2 mt-3">
              {input.customers.map((entry, index) => {
                const move = auto && input.customers.length > 1 ? Object.assign((by) => state.moveCustomer(entry.uid, by), { canLater: index < input.customers.length - 1 }) : null
                return (
                  <CustomerCard key={entry.uid} game={game} entry={entry} place={index + 1} auto={auto} onMove={move}
                    onPatch={(changes) => state.patchCustomer(entry.uid, changes)} onRemove={() => state.removeCustomer(entry.uid)} />
                )
              })}
            </ul>
          </>
        )}
      </section>

      <section className={`${PANEL} p-4`}>
        <h2 className={`${LABEL} mb-3`}>Build style</h2>
        <label className="block text-sm text-gray-200 mb-2">
          Servers
          <select value={input.options.strategy} onChange={(e) => state.setOption('strategy', e.target.value)} className={`${INPUT} w-full mt-1`}>
            <option value="cheapest">Cheapest mix</option>
            <option value="fewest">Fewest servers</option>
            <option value="3u">3U only</option>
            <option value="7u">7U only</option>
          </select>
        </label>
        <Check label="Redundancy" hint="Two access switches per rack and two links everywhere" checked={input.options.redundancy} onChange={(v) => state.setOption('redundancy', v)} />
        <Check label="Network rack" hint="Aggregation, core, router, firewall and storage in racks of their own" checked={input.options.networkRack} onChange={(v) => state.setOption('networkRack', v)} />
        <Check label="Share racks between customers" hint="Fewer racks, customers mixed in each" checked={input.options.mixRacks} onChange={(v) => state.setOption('mixRacks', v)} />
        {anyStorage && <Check label="Dual storage fabric" hint="Two separate sets of storage switches" checked={input.options.dualFabric} onChange={(v) => state.setOption('dualFabric', v)} />}
        <label className="block text-sm text-gray-200 mt-2">
          Your coins <span className="text-xs text-gray-400">(optional)</span>
          <input type="text" inputMode="numeric" value={input.options.coins || ''} placeholder="Check the plan against a budget"
            onChange={(e) => state.setOption('coins', Number(e.target.value.replace(/\D/g, '').slice(0, 12)))}
            className={`${INPUT} w-full mt-1 tabular-nums`} />
        </label>
      </section>

      <section className={`${PANEL} p-4`}>
        <h2 className={`${LABEL} mb-3`}>Save and share</h2>
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="Plan name" aria-label="Plan name" className={`${INPUT} min-w-0 flex-1`} />
          <button disabled={!input.customers.length} onClick={() => { state.save(name.trim() || freeName()); setName('') }} className={`${PRIMARY} disabled:opacity-40`}>Save</button>
        </div>
        <div className="flex flex-wrap gap-2 mt-2">
          <button disabled={!input.customers.length} onClick={share} className={`${QUIET} disabled:opacity-40`}>{copied ? 'Link copied' : 'Copy share link'}</button>
          <button disabled={!input.customers.length} onClick={state.clear} className={`${QUIET} disabled:opacity-40`}>Start over</button>
        </div>
        {saved.length > 0 && (
          <ul className="mt-3 divide-y divide-gray-800 border border-gray-800 rounded-lg max-h-56 overflow-y-auto">
            {saved.map((entry) => (
              <li key={entry.name} className="flex items-center gap-2 px-3 py-2">
                <span className="min-w-0 flex-1 text-sm text-gray-200 truncate">{entry.name}</span>
                <button onClick={() => state.loadSaved(entry)} className={`text-xs font-medium text-indigo-300 hover:text-indigo-200 px-1.5 py-1 rounded ${FOCUS}`}>Load</button>
                <button onClick={() => state.deleteSaved(entry.name)} aria-label={`Delete ${entry.name}`} className={`text-xs font-medium text-gray-400 hover:text-red-300 px-1.5 py-1 rounded ${FOCUS}`}>Delete</button>
              </li>
            ))}
          </ul>
        )}
        {input.options.coins > 0 && state.result?.totals.shortfall > 0 && (
          <p className="mt-3 text-sm text-amber-300">Over budget: this plan costs {coins(state.result.totals.shortfall)} more than you have.</p>
        )}
      </section>
    </div>
  )
}
