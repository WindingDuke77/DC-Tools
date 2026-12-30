import { useState } from 'react'
import { SERVER_LABELS } from '../engine/plan.js'
import { DEVICE_COLOURS, FOCUS, PANEL, QUIET, SERVER_COLOURS, coins } from '../ui.js'
import { encode, fromPlannerRack } from '../../blueprints/share.js'

const DEVICE_NAMES = { access: 'Access switch', aggregation: 'Aggregation switch', core: 'Core switch', router: 'Router', firewall: 'Firewall', storageBox: 'Storage box', storageSwitch: 'Storage switch' }

// What sits in a rack, top to bottom, as { sizeU, colour, label }.
function slots(rack, accessUnitU) {
  const access = Array.from({ length: rack.accessU / accessUnitU }, () => ({ sizeU: accessUnitU, colour: DEVICE_COLOURS.access, label: DEVICE_NAMES.access }))
  const devices = rack.devices.map((d) => ({ sizeU: d.sizeU, colour: DEVICE_COLOURS[d.kind], label: DEVICE_NAMES[d.kind] }))
  const servers = rack.servers.map((s) => ({ sizeU: s.sizeU, colour: SERVER_COLOURS[s.type], label: `${SERVER_LABELS[s.type]} ${s.size.toUpperCase()}${s.customer ? `, ${s.customer}` : ''}` }))
  return [...access, ...devices, ...servers]
}

function RackDrawing({ rack, rackU, accessUnitU }) {
  const unit = 5, width = 56
  const all = slots(rack, accessUnitU)
  const tops = all.map((_, i) => all.slice(0, i).reduce((u, slot) => u + slot.sizeU, 0))
  return (
    <svg width={width} height={rackU * unit} role="img" aria-label={`${rack.usedU} of ${rackU}U used`} className="rounded border border-gray-700 bg-gray-950">
      {all.map((slot, i) => (
        <rect key={i} x={0} y={tops[i] * unit} width={width} height={slot.sizeU * unit} fill={slot.colour} opacity={0.75} stroke="#111827" strokeWidth={1} />
      ))}
    </svg>
  )
}

export default function RacksTab({ result, game }) {
  const [open, setOpen] = useState(0)
  const rackU = game.rack.sizeU, accessUnitU = game.switches.access.sizeU
  const rack = result.racks[Math.min(open, result.racks.length - 1)]
  const used = result.racks.reduce((s, r) => s + r.usedU, 0)
  const counts = new Map()
  for (const slot of slots(rack, accessUnitU)) counts.set(slot.label, { ...slot, count: (counts.get(slot.label)?.count ?? 0) + 1 })

  return (
    <div className="space-y-4">
      <section className={`${PANEL} p-4`}>
        <p className="text-sm text-gray-300 mb-3 tabular-nums">{result.racks.length} racks, {used}U used, {result.racks.length * rackU - used}U free. Select a rack to see what goes in it.</p>
        {result.repeated.length > 0 && (
          <p className="text-sm text-gray-300 mb-3 tabular-nums">
            {result.repeated.slice(0, 3).map((g) => `${g.count} racks have the same contents as rack ${g.first + 1}`).join('; ')}.
            {' '}Build one of each in the Designer Room ({game.building.designerRoom.xpToUnlock.toLocaleString('en-GB')} XP to unlock, and building in there is free), save it as a configuration and buy the others from the shop ready-made.
            {` A configuration costs ${game.building.designerRoom.configurationPriceFactor} times its devices and the rack comes with it, so it is the cheaper way for a rack holding under ${coins(game.rack.price / (game.building.designerRoom.configurationPriceFactor - 1))} coins of devices.`}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {result.racks.map((r, i) => (
            <button key={i} onClick={() => setOpen(i)} aria-pressed={i === open}
              className={`flex flex-col items-center gap-1 p-2 rounded-lg ${FOCUS} ${i === open ? 'bg-gray-800 ring-2 ring-indigo-500' : 'hover:bg-gray-800/60'}`}>
              <RackDrawing rack={r} rackU={rackU} accessUnitU={accessUnitU} />
              <span className="text-xs text-gray-300 tabular-nums">Rack {i + 1}</span>
            </button>
          ))}
        </div>
      </section>
      <section className={`${PANEL} p-4`}>
        <h3 className="text-base font-semibold text-gray-100">Rack {Math.min(open, result.racks.length - 1) + 1}: {rack.label}</h3>
        <p className="text-sm text-gray-400 mb-3 tabular-nums">{rack.usedU} of {rackU}U used</p>
        <a href={`#/tools/blueprints?b=${encodeURIComponent(encode(game, fromPlannerRack(game, rack, `${rack.label} rack`)))}`} className={`${QUIET} inline-block mb-3`}>Open as a blueprint</a>
        <ul className="space-y-1.5">
          {[...counts.values()].map((slot) => (
            <li key={slot.label} className="flex items-center gap-2.5 text-sm text-gray-200">
              <span aria-hidden="true" className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: slot.colour }} />
              <span className="tabular-nums">{slot.count} x</span> {slot.label} <span className="text-gray-400">({slot.sizeU}U each)</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
