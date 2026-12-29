import { useState } from 'react'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import usePlanState from './usePlanState.js'
import PlanInputs from './PlanInputs.jsx'
import PlanTab from './tabs/PlanTab.jsx'
import NetworkTab from './tabs/NetworkTab.jsx'
import StorageTab from './tabs/StorageTab.jsx'
import RacksTab from './tabs/RacksTab.jsx'
import ShoppingTab from './tabs/ShoppingTab.jsx'
import StepsTab from './tabs/StepsTab.jsx'
import { FOCUS, PANEL, QUIET, coins } from './ui.js'

const TABS = ['Plan', 'Network', 'Storage', 'Racks', 'Shopping', 'Steps']

function Stat({ label, value, detail }) {
  return (
    <div className={`${PANEL} px-4 py-3`}>
      <p className="text-xs text-gray-400">{label}</p>
      <p className="text-xl font-bold text-gray-100 tabular-nums whitespace-nowrap">{value}</p>
      {detail && <p className="text-xs text-gray-400 tabular-nums">{detail}</p>}
    </div>
  )
}

function Summary({ result }) {
  const t = result.totals
  const { network } = result
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <Stat label="Cost" value={coins(t.cost)} detail={t.shortfall > 0 ? `${coins(t.shortfall)} over budget` : null} />
        <Stat label="Servers" value={t.servers.toLocaleString('en-GB')} detail={`${t.iops.toLocaleString('en-GB')} IOPS`} />
        <Stat label="Racks" value={t.racks} detail={result.building.upstairs ? `${result.building.upstairs} on the second floor` : `of ${result.building.floors[0].rackMounts} places downstairs`} />
        <Stat label="Switches" value={t.switches} detail={[`${network.access} access`, network.aggregation && `${network.aggregation} aggregation`, network.core && `${network.core} core`].filter(Boolean).join(', ')} />
        <Stat label="Traffic" value={`${t.gbit.toFixed(1)} Gbit/s`} />
        <Stat label="Upkeep" value={`${coins(t.upkeepPerHour)} / h`} detail="Replacing worn-out devices" />
      </div>
      <p className="text-sm text-gray-300 mt-3 tabular-nums">
        To build this you need {t.unlockXp.toLocaleString('en-GB')} XP to unlock every item
        {t.reputation > 0 && ` and ${t.reputation.toLocaleString('en-GB')} reputation to sign every customer`}.
        {` Floor space is extra: about ${result.building.walls} walls to open, about ${coins(result.building.wallCost)} coins from a new game.`}
      </p>
      {result.warnings.length > 0 && (
        <ul className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 space-y-1">
          {result.warnings.map((w, i) => <li key={i} className="text-sm text-amber-200">Problem: {w}.</li>)}
        </ul>
      )}
    </>
  )
}

function Welcome({ state }) {
  return (
    <div className={`${PANEL} p-6 sm:p-8`}>
      <h2 className="text-xl font-semibold text-gray-100 mb-2">Pick who you are building for</h2>
      <p className="text-base text-gray-300 max-w-2xl">
        Add one customer for a single build, or several to plan a whole data centre with shared network layers.
        You get the servers each app needs, the switches and cabling, storage, a rack layout, a shopping list and the build steps.
      </p>
      <div className="flex flex-wrap gap-2 mt-5">
        {state.game.customers.slice(0, 4).map((c) => (
          <button key={c.id} onClick={() => state.addCustomer(c.id)} className={QUIET}>{c.name}</button>
        ))}
      </div>
    </div>
  )
}

export default function RackCalculator() {
  const state = usePlanState()
  const [tab, setTab] = useState('Plan')
  // On a phone the inputs sit above the results, so they start folded once there is a plan to show.
  const [inputsOpen, setInputsOpen] = useState(() => state.input.customers.length === 0 || window.matchMedia('(min-width: 1024px)').matches)
  const { result, game, input } = state

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="flex-1 w-full max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
          <div>
            <a href="#/" className={`text-sm text-gray-400 hover:text-gray-200 rounded ${FOCUS}`}>&larr; Back to tools</a>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">Rack and network planner</h1>
            <p className="text-sm text-gray-400 mt-1">Numbers read from Data Center 1.2 (build {game.source.buildId}).</p>
          </div>
          <button onClick={() => setInputsOpen((v) => !v)} aria-expanded={inputsOpen} className={`${QUIET} lg:hidden`}>
            {inputsOpen ? 'Hide inputs' : `Inputs (${input.customers.length})`}
          </button>
        </div>

        <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)] items-start">
          <aside className={`${inputsOpen ? '' : 'hidden'} lg:block lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:overflow-y-auto lg:pr-1`}>
            <PlanInputs state={state} />
          </aside>

          <div className="min-w-0">
            {!result ? <Welcome state={state} /> : (
              <>
                <Summary result={result} />
                <div role="tablist" aria-label="Plan sections" className="flex flex-wrap gap-1 mt-6 mb-4 border-b border-gray-800">
                  {TABS.map((name) => (
                    <button key={name} role="tab" aria-selected={tab === name} onClick={() => setTab(name)}
                      className={`whitespace-nowrap px-4 py-2.5 text-sm font-medium rounded-t-lg border-b-2 -mb-px transition-colors ${FOCUS} ${tab === name ? 'border-indigo-400 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'}`}>
                      {name}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" aria-label={tab}>
                  {tab === 'Plan' && <PlanTab result={result} />}
                  {tab === 'Network' && <NetworkTab result={result} game={game} />}
                  {tab === 'Storage' && <StorageTab result={result} game={game} />}
                  {tab === 'Racks' && <RacksTab result={result} game={game} />}
                  {tab === 'Shopping' && <ShoppingTab result={result} />}
                  {tab === 'Steps' && <StepsTab result={result} done={input.done} onToggle={state.toggleDone} onClear={state.clearDone} />}
                </div>
              </>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
