import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import game from '../../data/game.json'
import { FOCUS, FOCUS_INSET, INPUT, LABEL, PANEL, PRIMARY, QUIET, coins } from '../rack-calculator/ui.js'
import { openSave, saveBytes, verify } from '../save-editor/saveModel.js'
import { addBlueprint, cleanBlueprint, listBlueprints, removeBlueprint } from './blueprintModel.js'
import { DISK_SLOTS, RACK_POSITIONS, catalogue, firstFree, fits, itemOf, newDevice, priceOf, usedU } from './catalogue.js'
import { HOLDERS, PLUGS, cableAt, connect, disconnect, endsOf, holderDepth, holderIndex, moduleAt, modules, plugOf, portDepth, portRows, portsOf, removeDevice, reroute, setCard, setModule, step, whyNot, wireServers } from './wiring.js'
import * as shared from './share.js'

const ITEMS = catalogue(game)
const MODULES = modules(game)
const GROUPS = [...new Set(ITEMS.map((item) => item.group))]
const EMPTY = { displayName: 'My rack', hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices: [], sfps: [], cables: [] }
const STORED = 'dc-tools-blueprint'
const MAX_FILE_BYTES = 64 * 1024 * 1024

const complete = (blueprint) => shared.complete(game, blueprint)
const encode = (blueprint) => shared.encode(game, blueprint)
// Anything from a link, a file or the browser's storage is untrusted: it goes through the model's own check.
// The page keeps a blueprint without its price and save id: the price is worked out, and a save gives its own id.
const bare = (blueprint) => Object.fromEntries(Object.entries(blueprint).filter(([key]) => key !== 'price' && key !== 'templateId'))
const fromText = (json) => bare(cleanBlueprint(JSON.parse(json)))
const decode = (text) => { try { return fromText(decodeURIComponent(escape(atob(text)))) } catch { return null } }
const stored = () => { try { return fromText(localStorage.getItem(STORED)) } catch { return null } }

function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

// ---- The rack drawing ----
// The drawing stretches to whatever height it is given, so a whole rack fits the screen. Down it everything is
// measured in rack positions from the top; across it, in percent of its width: a rail of cable holders on each
// side, and the devices between them with their ports on the right-hand part.
const BAY = [9, 91] // where devices sit
const FACE = [BAY[0] + 0.3 * (BAY[1] - BAY[0]), BAY[1] - 1.2] // the part of a device that shows its ports
const RAIL = { left: [5.6, 2.4], right: [94.4, 97.6] } // the two columns of holders on each rail, inner first
const HALF_WIDTH = 0.23 // metres from a device's middle to past its outermost port
const PLUG_COLOURS = { rj45: '#93c5fd', fibre: '#86efac', qsfp: '#fde047', san: '#fdba74' }
const PORT_WORDS = { rj45: 'copper port', sfp: 'SFP port', qsfp: 'QSFP port', fibre: 'fibre port', san: 'storage port' }
const VIEW = `0 0 100 ${RACK_POSITIONS}`

const css = ({ r, g, b }) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`
const toHex = ({ r, g, b }) => `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
const fromHex = (hex) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 })
const nameOf = (device) => itemOf(ITEMS, device)?.name ?? 'Unknown device'
const DISKS = game.storage.disks
const driveSize = (itemId) => DISKS.find((disk) => disk.itemId === itemId)?.name.replace(/^storage disk /i, '') ?? 'Unknown'
const drivesIn = (device) => device.diskSlots?.filter((slot) => slot >= 0).length ?? 0

// Where something is drawn: left in percent of the width, top in rack positions. share() turns positions into CSS.
const share = (positions) => `${positions / RACK_POSITIONS * 100}%`
// Where each port of a device is drawn, as { at: [{ left, top }] in the order of portsOf, pitch }: pitch is how
// far apart the nearest two ports in a row are, in percent of the width. Ports sit where the game has them,
// unless `flat`: then a device's rows of ports are drawn as one row through its middle, each top and bottom
// pair side by side, so that every port of a 1U switch is a whole position tall and easy to hit.
const layouts = [new WeakMap(), new WeakMap()] // as the game has them, and flat
function layoutOf(device, flat) {
  const known = layouts[Number(flat)].get(device)
  if (known) return known
  const ports = portsOf(device), width = FACE[1] - FACE[0]
  let at = ports.map((port) => ({ left: FACE[0] + (HALF_WIDTH - port.x) / (2 * HALF_WIDTH) * width, top: portDepth(device, port) }))
  if (flat) {
    // Left to right as the game has them, the upper port of a pair first.
    const order = ports.map((_, index) => index).sort((a, b) => Math.round((ports[b].x - ports[a].x) * 1000) || ports[b].y - ports[a].y)
    const step = Math.min(width / ports.length, 3), start = FACE[0] + (width - step * ports.length) / 2
    order.forEach((index, slot) => { at[index] = { left: start + (slot + 0.5) * step, top: device.positionIndex + device.sizeInU / 2 } })
  }
  const pitch = Math.min(width, ...at.flatMap((a, i) => at.slice(i + 1).filter((b) => Math.abs(b.top - a.top) < 0.01).map((b) => Math.abs(b.left - a.left))))
  const made = { flat, at, pitch }
  layouts[Number(flat)].set(device, made)
  return made
}
const holderSpot = (holder) => ({ left: RAIL[holder.side][holder.column], top: holderDepth(holder) })

// The line a cable draws: through its holders when it has any, in a gentle curve when it has none.
function cablePath(blueprint, cable, spot) {
  const [a, b] = endsOf(blueprint, cable).map((end) => (end.port ? spot(blueprint.devices[end.deviceIndex], end.port) : null))
  if (!a || !b) return null
  const via = cable.waypointRackLocalPos.map((p) => HOLDERS[holderIndex(p)]).filter(Boolean).map(holderSpot)
  // Out of the port level with it, round the corner onto the rail, along the holders, and back in the same way.
  if (via.length) return `M ${a.left} ${a.top} Q ${via[0].left} ${a.top}, ${via[0].left} ${via[0].top} ${via.slice(1).map((p) => `L ${p.left} ${p.top}`).join(' ')} Q ${via.at(-1).left} ${b.top}, ${b.left} ${b.top}`
  const bulge = 3 + Math.abs(a.top - b.top) * 0.45
  return `M ${a.left} ${a.top} C ${a.left + bulge} ${a.top}, ${b.left + bulge} ${b.top}, ${b.left} ${b.top}`
}

function Numbers() {
  return (
    <div aria-hidden="true" className="w-5 shrink-0 flex flex-col text-[10px] leading-none text-gray-500 tabular-nums select-none">
      {Array.from({ length: RACK_POSITIONS }, (_, position) => <div key={position} className="flex-1 min-h-0 flex items-center justify-center">{position + 1}</div>)}
    </div>
  )
}

// The cable being run: from its first port, through the holders picked so far, to the pointer.
function Preview({ box, from, via }) {
  const [to, setTo] = useState(null)
  useEffect(() => {
    const el = box.current
    const move = (e) => { const r = el.getBoundingClientRect(); setTo({ left: (e.clientX - r.left) / r.width * 100, top: (e.clientY - r.top) / r.height * RACK_POSITIONS }) }
    el.addEventListener('pointermove', move)
    return () => el.removeEventListener('pointermove', move)
  }, [box])
  const points = [from, ...via, ...(to ? [to] : [])]
  if (points.length < 2) return null
  return (
    <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-[26]" viewBox={VIEW} preserveAspectRatio="none">
      <path d={`M ${points.map((p) => `${p.left} ${p.top}`).join(' L ')}`} fill="none" stroke="#e0e7ff" strokeWidth="2.5" strokeDasharray="6 4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

// `pending` is the port a cable is being run from, as { deviceIndex, port }, or null.
function Rack({ blueprint, sel, pending, route, onDevice, onPort, onStart, onHolder, onCable, onEmpty, onDrop }) {
  const { devices } = blueprint
  const box = useRef(null)
  const grab = useRef(null) // the device being dragged and how far down it was taken hold of
  const press = useRef(null) // the port the pointer went down on
  const began = useRef(false) // that press began a cable: the click it ends in is not a second click
  const dragged = useRef(false) // the press ended on something else: the click that follows is not a click
  const rowHeight = () => box.current.getBoundingClientRect().height / RACK_POSITIONS
  // The size of the drawing decides how each device shows its ports: whichever way makes them larger.
  const [size, setSize] = useState(null) // { width, row } in pixels
  useEffect(() => {
    const el = box.current, watch = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setSize({ width: r.width, row: r.height / RACK_POSITIONS }) })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const layout = (device) => {
    const rows = portRows(device)
    if (!size || rows <= device.sizeInU) return layoutOf(device, false)
    // The smaller side of a port, in pixels, for a layout that shows this many rows.
    const port = (made, shown) => Math.min(made.pitch / 100 * size.width, size.row * device.sizeInU / shown)
    const [real, flat] = [layoutOf(device, false), layoutOf(device, true)]
    return port(flat, 1) > port(real, rows) ? flat : real
  }
  const spot = (device, port) => layout(device).at[portsOf(device).indexOf(port)]
  const drop = (e) => {
    e.preventDefault()
    if (!grab.current) return
    onDrop(grab.current.index, Math.floor((e.clientY - box.current.getBoundingClientRect().top) / rowHeight()) - grab.current.offset)
    grab.current = null
  }
  const isSource = (d, port) => pending?.deviceIndex === d && pending.port === port
  const down = (d, p, port) => {
    press.current = { d, p }
    began.current = !pending && cableAt(blueprint, d, port) < 0
    if (began.current) onStart(d, p)
  }
  // Letting go over another port finishes the cable; over a holder, the cable will pass it.
  const up = (e) => {
    const from = press.current
    press.current = null
    if (!from || !isSource(from.d, portsOf(devices[from.d])[from.p])) return
    const under = document.elementFromPoint(e.clientX, e.clientY)
    const port = under?.closest('[data-port]')?.dataset.port.split(':').map(Number)
    const holder = under?.closest('[data-holder]')?.dataset.holder
    if (port && (port[0] !== from.d || port[1] !== from.p)) { dragged.current = true; onPort(...port) }
    else if (holder !== undefined) { dragged.current = true; onHolder(Number(holder)) }
  }
  // Which cable, if any, passes each holder: it takes that cable's colour.
  const passing = new Map()
  blueprint.cables.forEach((cable, index) => cable.waypointRackLocalPos.forEach((p) => passing.set(holderIndex(p), index)))
  const selected = sel?.cable !== undefined ? blueprint.cables[sel.cable] : null

  return (
    <div className="h-full rounded-xl border border-gray-700 bg-gray-950 p-2 shadow-[inset_0_0_24px_rgb(0_0_0/0.6)]">
      <div className="flex h-full">
        <Numbers />
        <div ref={box} onDragOver={(e) => e.preventDefault()} onDrop={drop} className="relative min-w-0 flex-1 select-none"
          onPointerDownCapture={() => { press.current = null; began.current = false; dragged.current = false }} onPointerUp={up}
          onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.stopPropagation() } }}
          onClick={(e) => { if (!e.target.closest('button, path')) onEmpty() }}>
          {['left-0', 'right-0'].map((side) => <div key={side} aria-hidden="true" className={`absolute inset-y-0 ${side} w-[8%] rounded-sm bg-gray-900 border border-gray-800`} style={blueprint.hasCustomColor ? { background: css(blueprint.rackColor) } : undefined} />)}
          {Array.from({ length: RACK_POSITIONS }, (_, position) => (
            <div key={position} aria-hidden="true" className="absolute border-b border-gray-900" style={{ top: share(position), height: share(1), left: `${BAY[0]}%`, right: `${100 - BAY[1]}%` }} />
          ))}
          {!devices.length && <p className="absolute inset-x-[12%] top-[12%] text-center text-sm text-gray-500">An empty 47U rack. Add devices from the list, and they stack from the top.</p>}

          {devices.map((device, index) => {
            const item = itemOf(ITEMS, device), chosen = sel?.device === index && sel.port === undefined
            return (
              <button key={index} draggable onClick={() => onDevice(index)} aria-pressed={chosen} title={`${nameOf(device)}${device.label ? `: ${device.label}` : ''}`}
                onDragStart={(e) => { grab.current = { index, offset: Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / rowHeight()) }; e.dataTransfer.effectAllowed = 'move' }}
                className={`absolute rounded-[3px] bg-gray-800 border border-gray-700 text-left cursor-grab active:cursor-grabbing hover:bg-gray-700/80 ${chosen ? 'ring-2 ring-indigo-400 z-10' : ''} ${FOCUS}`}
                style={{ top: `calc(${share(device.positionIndex)} + 1px)`, height: `calc(${share(device.sizeInU)} - 2px)`, left: `${BAY[0]}%`, width: `${BAY[1] - BAY[0]}%`, borderLeft: `5px solid ${item?.colour ?? '#6b7280'}` }}>
                <span className="sr-only">{nameOf(device)}{device.label ? `, labelled ${device.label}` : ''}, position {device.positionIndex + 1}</span>
              </button>
            )
          })}

          <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20" viewBox={VIEW} preserveAspectRatio="none">
            {blueprint.cables.map((cable, index) => {
              const d = cablePath(blueprint, cable, spot)
              if (!d) return null
              return (
                <g key={index} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={pending ? 0.35 : 1}>
                  <path d={d} stroke="#030712" strokeWidth={sel?.cable === index ? 7 : 5} vectorEffect="non-scaling-stroke" opacity="0.7" />
                  <path d={d} stroke={css(cable.color)} strokeWidth={sel?.cable === index ? 4 : 2.5} vectorEffect="non-scaling-stroke" />
                  {/* A wide unseen line over the cable, so it is easy to click. */}
                  <path d={d} stroke="transparent" strokeWidth="12" vectorEffect="non-scaling-stroke" className="cursor-pointer" style={{ pointerEvents: pending ? 'none' : 'stroke' }} onClick={() => onCable(index)} />
                </g>
              )
            })}
          </svg>

          {/* Names sit above the cables, which often cross this part of a device on their way to the left rail. */}
          {devices.map((device, index) => (
            <div key={index} aria-hidden="true" className="absolute z-[25] pointer-events-none pl-2.5 flex flex-col justify-center overflow-hidden"
              style={{ top: share(device.positionIndex), height: share(device.sizeInU), left: `${BAY[0]}%`, width: `${0.29 * (BAY[1] - BAY[0])}%` }}>
              <span className="self-start max-w-full rounded-sm bg-gray-800/90 px-1 text-[11px] leading-[1.1] font-medium text-gray-100 truncate">{device.label || nameOf(device)}</span>
              {device.sizeInU > 1 && <span className="self-start max-w-full rounded-sm bg-gray-800/90 px-1 text-[10px] leading-[1.1] text-gray-400 truncate">{device.label ? nameOf(device) : `${device.sizeInU}U`}{device.hasHBA ? ', HBA card' : ''}{drivesIn(device) ? `, ${drivesIn(device) === 1 ? '1 drive' : `${drivesIn(device)} drives`}` : ''}</span>}
            </div>
          ))}

          {pending && <Preview box={box} from={spot(devices[pending.deviceIndex], pending.port)} via={route.map((index) => holderSpot(HOLDERS[index]))} />}

          {HOLDERS.map((holder, index) => {
            const at = holderSpot(holder), cable = passing.get(index)
            const picked = route.includes(index) || (selected && selected.waypointRackLocalPos.some((p) => holderIndex(p) === index))
            return (
              <button key={index} data-holder={index} onClick={() => onHolder(index)} aria-pressed={Boolean(picked)}
                aria-label={`Cable holder, ${holder.side} rail, ${holder.column ? 'outer' : 'inner'} column, number ${holder.level + 1} from the top${cable !== undefined ? ', in use' : ''}`}
                className={`absolute z-30 w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full border hover:scale-150 transition-transform ${picked ? 'border-white ring-2 ring-indigo-400' : pending || selected ? 'border-indigo-300' : 'border-gray-500 hover:border-gray-200'} ${FOCUS}`}
                style={{ left: `${at.left}%`, top: share(at.top), background: cable !== undefined ? css(blueprint.cables[cable].color) : '#111827' }} />
            )
          })}

          {devices.map((device, d) => {
            const ports = portsOf(device)
            // A port is as large as its row on the device and its neighbours allow.
            const { at: spots, pitch, flat } = layout(device)
            const height = `min(14px, calc(${share(device.sizeInU / (flat ? 1 : portRows(device)))} - 2px))`, width = `min(13px, calc(${pitch}% - 2px))`
            return ports.map((port, p) => {
              const at = spots[p]
              const plug = plugOf(blueprint, game, d, port), cable = cableAt(blueprint, d, port)
              const chosen = sel?.device === d && sel.port === p
              // While a cable is being run, the ports that can take it glow and the rest fade.
              const target = pending && !chosen && !whyNot(blueprint, game, pending, { deviceIndex: d, port })
              const look = chosen ? 'border-white ring-2 ring-white scale-125' : target ? 'border-white ring-2 ring-emerald-400 scale-125 motion-safe:animate-pulse' : `${plug ? 'border-gray-950' : 'border-dashed border-gray-400'} ${pending ? 'opacity-25' : ''}`
              return (
                <button key={`${d}:${p}`} data-port={`${d}:${p}`} onPointerDown={() => down(d, p, port)} onClick={() => { if (began.current) began.current = false; else onPort(d, p) }} aria-pressed={chosen}
                  aria-label={`${nameOf(device)} at position ${device.positionIndex + 1}, port ${p + 1}, ${PORT_WORDS[port.type]}${plug ? '' : ', empty'}${cable >= 0 ? ', cabled' : ''}`}
                  className={`absolute z-30 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border hover:scale-125 transition-transform touch-none cursor-crosshair before:absolute before:-inset-px ${look} ${FOCUS}`}
                  style={{ left: `${at.left}%`, top: share(at.top), height, width, background: plug ? PLUG_COLOURS[plug] : '#111827', boxShadow: cable >= 0 ? `0 0 0 2px ${css(blueprint.cables[cable].color)}` : undefined }} />
              )
            })
          })}
        </div>
        <Numbers />
      </div>
    </div>
  )
}

// ---- What is selected ----

function DevicePanel({ device, canStep, onPatch, onCard, onStep, onRemove }) {
  const item = itemOf(ITEMS, device)
  const [adding, setAdding] = useState(DISKS[0].itemId) // the drive a click on an empty slot puts in
  const slots = device.diskSlots ?? []
  const setSlots = (next) => onPatch({ diskSlots: slots.map(next) })
  return (
    <div className="space-y-3">
      <div>
        <p className="text-base font-semibold text-gray-100">{nameOf(device)}</p>
        <p className="text-sm text-gray-400 tabular-nums">{device.sizeInU}U, positions {device.positionIndex + 1} to {device.positionIndex + device.sizeInU}, {coins(item?.price ?? 0)} coins in the shop</p>
      </div>
      <div className="flex gap-2">
        <button onClick={() => onStep(-1)} disabled={!canStep(-1)} className={`${QUIET} flex-1 disabled:opacity-40`}>Move up</button>
        <button onClick={() => onStep(1)} disabled={!canStep(1)} className={`${QUIET} flex-1 disabled:opacity-40`}>Move down</button>
      </div>
      <label className="block text-sm text-gray-200">
        Label
        <input value={device.label ?? ''} onChange={(e) => onPatch({ label: e.target.value.slice(0, 60) || null })} placeholder="None" className={`${INPUT} w-full mt-1`} />
        <span className="block mt-1 text-xs text-gray-400">For this page and the people you share with. The game builds the device without it.</span>
      </label>
      {item?.hba && (
        <label className="flex items-center gap-2.5 text-sm text-gray-200 cursor-pointer">
          <input type="checkbox" checked={device.hasHBA} onChange={(e) => onCard(e.target.checked)} className={`w-4 h-4 accent-indigo-500 ${FOCUS}`} />
          HBA card fitted: two storage ports
        </label>
      )}
      {item?.disks && (
        <div className="space-y-2">
          <p className="text-sm text-gray-200">Drives: {drivesIn(device)} of {DISK_SLOTS} slots filled</p>
          <div className="grid grid-cols-8 gap-1">
            {slots.map((size, slot) => (
              <button key={slot} onClick={() => setSlots((v, n) => (n === slot ? (v >= 0 ? -1 : adding) : v))}
                aria-label={`Slot ${slot + 1}: ${size >= 0 ? `${driveSize(size)} drive, click to take it out` : 'empty, click to put a drive in'}`}
                className={`h-9 rounded border text-[10px] tabular-nums ${size >= 0 ? 'bg-teal-500/20 border-teal-400/60 text-teal-100 hover:bg-teal-500/30' : 'bg-gray-950 border-dashed border-gray-600 text-gray-500 hover:border-gray-400'} ${FOCUS}`}>
                {size >= 0 ? driveSize(size).replace('GB', 'G').replace('TB', 'T') : '+'}
              </button>
            ))}
          </div>
          <label className="block text-sm text-gray-200">
            Drive to put in
            <select value={adding} onChange={(e) => setAdding(Number(e.target.value))} className={`${INPUT} w-full mt-1`}>
              {DISKS.map((disk) => <option key={disk.itemId} value={disk.itemId}>{driveSize(disk.itemId)}, {coins(disk.price)} coins</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setSlots((v) => (v >= 0 ? v : adding))} disabled={drivesIn(device) === DISK_SLOTS} className={`${QUIET} disabled:opacity-40`}>Fill empty slots</button>
            <button onClick={() => setSlots(() => -1)} disabled={!drivesIn(device)} className={`${QUIET} disabled:opacity-40`}>Take all out</button>
          </div>
        </div>
      )}
      <button onClick={onRemove} className={`${QUIET} w-full`}>Remove from the rack</button>
      <p className="text-xs text-gray-400">Moving swaps places with a device in the way. You can also drag a device to a free spot. Its modules and cables go with it.</p>
    </div>
  )
}

function PortPanel({ blueprint, device, port, number, onModule }) {
  const index = blueprint.devices.indexOf(device)
  const plug = plugOf(blueprint, game, index, port), fitted = moduleAt(blueprint, index, port)
  return (
    <div className="space-y-3">
      <div>
        <p className="text-base font-semibold text-gray-100">Port {number}</p>
        <p className="text-sm text-gray-400">{nameOf(device)}, {PORT_WORDS[port.type]}</p>
      </div>
      {(port.type === 'sfp' || port.type === 'qsfp') && (
        <label className="block text-sm text-gray-200">
          Module in this port
          <select value={fitted ? fitted.sfpType : ''} onChange={(e) => onModule(e.target.value === '' ? null : Number(e.target.value))} className={`${INPUT} w-full mt-1`}>
            <option value="">None</option>
            {MODULES.filter((m) => m.cage === port.type).map((m) => <option key={m.type} value={m.type}>{m.name}</option>)}
          </select>
        </label>
      )}
      <p className="text-sm text-gray-300">
        {plug ? `Drag to another ${PLUGS[plug].toLowerCase()} port, or click one, to run a cable from here. An empty module port works too.` : 'An empty module port. Run a cable from it and the module the cable needs is fitted, or choose one here.'}
      </p>
    </div>
  )
}

function CablePanel({ blueprint, index, onColour, onRoute, onRemove }) {
  const cable = blueprint.cables[index]
  const words = endsOf(blueprint, cable).map((end) => {
    const device = blueprint.devices[end.deviceIndex]
    return device ? `${device.label || nameOf(device)}, ${end.port ? `port ${portsOf(device).indexOf(end.port) + 1}` : 'a port not drawn here'}` : 'a missing device'
  })
  const holders = cable.waypointRackLocalPos.length
  return (
    <div className="space-y-3">
      <div>
        <p className="text-base font-semibold text-gray-100">Cable</p>
        <p className="text-sm text-gray-400">{words[0]} to {words[1]}</p>
      </div>
      <div>
        <p className="text-sm text-gray-200 mb-1.5">Route: {holders ? `through ${holders === 1 ? '1 holder' : `${holders} holders`}` : 'straight across'}</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => onRoute('left')} className={QUIET}>Left rail</button>
          <button onClick={() => onRoute('right')} className={QUIET}>Right rail</button>
          <button onClick={() => onRoute('straight')} className={QUIET}>Straight</button>
        </div>
        <p className="text-xs text-gray-400 mt-1.5">Or click any holder on the rails to add it to this cable's route, and again to take it out.</p>
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-200">
        Colour
        <input type="color" value={toHex(cable.color)} onChange={(e) => onColour(fromHex(e.target.value))} className={`w-10 h-8 rounded bg-transparent ${FOCUS}`} />
      </label>
      <button onClick={onRemove} className={`${QUIET} w-full`}>Remove cable</button>
    </div>
  )
}

// Adding to a save: every change is applied to the file in the browser and checked by reading it back.
function SavePanel({ blueprint, onEdit }) {
  const picker = useRef(null)
  const [save, setSave] = useState(null) // { name, original, bytes }
  const [error, setError] = useState('')
  const list = useMemo(() => {
    if (!save) return []
    try { return listBlueprints(openSave(save.bytes)) } catch { return [] }
  }, [save])

  const open = (name, buffer) => {
    try {
      const bytes = new Uint8Array(buffer)
      openSave(bytes)
      setSave({ name, original: bytes, bytes })
      setError('')
    } catch (e) { setError(`${name} is not a save this page can read: ${e.message}`) }
  }
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > MAX_FILE_BYTES) return setError(`${chosen.name} is too large to be a save.`)
    chosen.arrayBuffer().then((buffer) => open(chosen.name, buffer)).catch((e) => setError(`${chosen.name} could not be read: ${e.message}.`))
  }
  const openBase = () => fetch(`${import.meta.env.BASE_URL}base.save`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`the server answered ${r.status}`))))
    .then((buffer) => open('base.save', buffer))
    .catch((e) => setError(`The base save could not be loaded: ${e.message}.`))

  // Run one edit on the save as it stands, and keep the result only if nothing but the blueprint list changed.
  const change = (edit) => {
    try {
      const model = openSave(save.bytes)
      edit(model)
      const bytes = saveBytes(model)
      const stray = verify(save.original, bytes).filter((c) => !c.path.startsWith('rackTemplates'))
      if (stray.length) throw new Error(`the edit would also change ${stray[0].path}`)
      setSave({ ...save, bytes })
      setError('')
    } catch (e) { setError(`That did not work, and the save is unchanged: ${e.message}`) }
  }

  const base = save?.name.replace(/\.save$/i, '')
  const changed = save && save.bytes !== save.original
  const link = `text-xs font-medium px-1.5 py-1 rounded ${FOCUS}`
  return (
    <div>
      <input ref={picker} type="file" accept=".save" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
      {error && <p role="alert" className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">Problem: {error}</p>}
      {!save ? (
        <>
          <p className="text-sm text-gray-300 mb-3">Open a save and the blueprint is written into its list of rack configurations. In the game it then shows in the shop and arrives as a finished rack.</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => picker.current.click()} className={PRIMARY}>Choose a save</button>
            <button onClick={openBase} className={QUIET}>Use the base save</button>
          </div>
          <p className="text-xs text-gray-400 mt-3 break-words">Saves are in %USERPROFILE%\AppData\LocalLow\Waseku\Data Center\saves. Your file stays on your computer.</p>
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg bg-gray-950 border border-gray-800 pl-3 pr-1.5 py-1.5">
            <p className="min-w-0 flex-1 text-sm font-medium text-gray-100 truncate" title={save.name}>{save.name}</p>
            <button onClick={() => setSave(null)} className={`${link} text-indigo-300 hover:text-indigo-200 whitespace-nowrap`}>{changed ? 'Discard changes' : 'Change save'}</button>
          </div>
          <div>
            <h3 className={`${LABEL} mb-1.5`}>Blueprints in this save ({list.length})</h3>
            {list.length ? (
              <ul className="divide-y divide-gray-800 border border-gray-800 rounded-lg">
                {list.map((entry) => (
                  <li key={entry.templateId} className="px-3 py-2">
                    <p className="text-sm text-gray-100 [overflow-wrap:anywhere]">{entry.displayName}</p>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="min-w-0 flex-1 text-xs text-gray-400 tabular-nums">{entry.devices.length === 1 ? '1 device' : `${entry.devices.length} devices`}, {coins(entry.price)} coins</span>
                      <button onClick={() => onEdit(entry)} className={`${link} text-indigo-300 hover:text-indigo-200`}>Edit here</button>
                      <button onClick={() => change((model) => removeBlueprint(model, entry.templateId))} aria-label={`Remove ${entry.displayName} from the save`} className={`${link} text-gray-400 hover:text-red-300`}>Remove</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-gray-400">None yet.</p>}
          </div>
          {/* One strong button at a time: add first, then download. */}
          <button disabled={!blueprint.devices.length} onClick={() => change((model) => addBlueprint(model, complete(blueprint)))} className={`${changed ? QUIET : PRIMARY} w-full disabled:opacity-40`}>Add this rack to the save</button>
          {!blueprint.devices.length && <p className="text-xs text-gray-400">Put at least one device in the rack before adding it.</p>}
          {changed && <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">The save has changed. Download it to keep the changes.</p>}
          <button disabled={!changed} onClick={() => download(save.bytes, `Edited_${base}.save`, 'application/octet-stream')} className={`${changed ? PRIMARY : QUIET} w-full disabled:opacity-40`}>Download edited save</button>
          <button onClick={() => download(save.original, `Backup_${base}.save`, 'application/octet-stream')} className={`${QUIET} w-full`}>Download a backup first</button>
          <p className="text-xs text-gray-400">Put the edited file in the game's saves folder under a new name and load it. Keep the backup until you have seen it load.</p>
        </div>
      )}
    </div>
  )
}

const TABS = [['edit', 'Edit'], ['share', 'Share'], ['save', 'Add to a save']]

export default function Blueprints() {
  const [params, setParams] = useSearchParams()
  const [blueprint, setBlueprint] = useState(() => (params.get('b') && decode(params.get('b'))) || stored() || EMPTY)
  // What is selected: { device }, { device, port } or { cable }.
  const [sel, setSel] = useState(null)
  // Holders clicked while a cable is being started, in the order it will pass them.
  const [route, setRoute] = useState([])
  const [tab, setTab] = useState('edit')
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const filePicker = useRef(null)

  useEffect(() => { try { localStorage.setItem(STORED, JSON.stringify(complete(blueprint))) } catch { /* storage full or blocked: the page still works */ } }, [blueprint])
  // A shared link is read once; left in the address it would replace the rack again on every reload.
  useEffect(() => { if (params.has('b')) setParams({}, { replace: true }) }, [params, setParams])

  const { devices } = blueprint
  const say = (text) => setMessage(text)
  const select = (next) => { setSel(next); setRoute([]); setMessage(''); if (next) setTab('edit') }
  // `next` works on the devices as they are when the change is applied, so two quick clicks do not undo each other.
  const layout = (next) => setBlueprint((b) => { const changed = next(b.devices); return changed === b.devices ? b : { ...b, devices: changed } })
  const patch = (index, changes) => layout((now) => now.map((d, i) => (i === index ? { ...d, ...changes } : d)))

  const add = (item) => {
    if (firstFree(devices, item.sizeU) < 0) return say(`The rack has no room left for a ${item.sizeU}U device.`)
    layout((now) => { const at = firstFree(now, item.sizeU); return at < 0 ? now : [...now, newDevice(item, at)] })
    select({ device: devices.length })
  }
  const dropAt = (index, position) => {
    const top = Math.max(0, Math.min(RACK_POSITIONS - devices[index].sizeInU, position))
    if (!fits(devices, top, devices[index].sizeInU, index)) return say('Another device is in the way there. Drop it on a free spot, or use Move up and Move down to swap places.')
    say('')
    layout((now) => now.map((d, i) => (i === index ? { ...d, positionIndex: top } : d)))
    select({ device: index })
  }
  const load = (next) => { setBlueprint(next); select(null); say('') }
  // A drive from the list goes in the selected storage box, or the first one with a slot free.
  const addDrive = (itemId) => {
    const room = (d) => d?.diskSlots?.includes(-1)
    const target = room(devices[sel?.device]) ? sel.device : devices.findIndex(room)
    if (target < 0) return say(devices.some((d) => d.diskSlots) ? 'Every storage box in the rack is full.' : 'Drives go in a storage box. Add a Storage Box first.')
    layout((now) => now.map((d, i) => { const slot = i === target ? d.diskSlots.indexOf(-1) : -1; return slot < 0 ? d : { ...d, diskSlots: d.diskSlots.map((v, n) => (n === slot ? itemId : v)) } }))
    select({ device: target })
  }

  const device = sel?.device !== undefined ? devices[sel.device] : null
  const port = device && sel.port !== undefined ? portsOf(device)[sel.port] : null
  const cable = sel?.cable !== undefined ? blueprint.cables[sel.cable] : null
  // The port a cable is being run from: a selected port with no cable in it.
  const pending = port && cableAt(blueprint, sel.device, port) < 0 ? { deviceIndex: sel.device, port } : null

  // A click on a port, or a cable dropped on it. With a cable under way it ends here, and the first port again
  // calls it off; otherwise a cabled port shows its cable and a free one starts a cable.
  const clickPort = (d, p) => {
    const here = { deviceIndex: d, port: portsOf(devices[d])[p] }
    if (pending) {
      if (here.port === port && d === sel.device) return select(null)
      const reason = whyNot(blueprint, game, pending, here)
      if (reason) return say(`${reason}.`)
      setBlueprint(connect(blueprint, game, pending, here, undefined, route.length ? route.map((index) => HOLDERS[index]) : undefined))
      say('')
      return select({ cable: blueprint.cables.length })
    }
    const existing = cableAt(blueprint, d, here.port)
    say('')
    select(existing >= 0 ? { cable: existing } : { device: d, port: p })
  }

  // Escape calls off whatever is under way; Delete takes out the selected cable.
  useEffect(() => {
    const key = (e) => {
      if (e.target.closest?.('input, select, textarea')) return
      if (e.key === 'Escape') { setSel(null); setRoute([]); setMessage('') }
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel?.cable !== undefined) { setBlueprint((b) => disconnect(b, sel.cable)); setSel(null) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [sel])

  // A click on a holder: part of the route of the cable being started, or of the selected cable.
  const clickHolder = (index) => {
    if (cable) {
      const [a, b] = endsOf(blueprint, cable)
      const down = !a.port || !b.port || portDepth(devices[a.deviceIndex], a.port) <= portDepth(devices[b.deviceIndex], b.port)
      const now = cable.waypointRackLocalPos.map(holderIndex).filter((i) => i >= 0)
      const next = (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]).sort((x, y) => (down ? 1 : -1) * (holderDepth(HOLDERS[x]) - holderDepth(HOLDERS[y])))
      return setBlueprint(reroute(blueprint, sel.cable, next.map((i) => HOLDERS[i])))
    }
    if (pending) return setRoute((now) => (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]))
    say('Holders carry cables along the rails. Start a cable from a port, or select a cable, then click the holders it should pass.')
  }

  const copyLink = () => navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#/tools/blueprints?b=${encodeURIComponent(encode(blueprint))}`)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => say('The link could not be copied. Download the blueprint file to share it.'))
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > 1024 * 1024) return say(`${chosen.name} is too large to be a blueprint file.`)
    chosen.text().then((text) => load(fromText(text))).catch((e) => say(`${chosen.name} is not a blueprint file this page can read: ${e.message}`))
  }
  const fileName = `${blueprint.displayName.trim().replace(/[^\w-]+/g, '_') || 'rack'}.blueprint.json`
  const tidyAll = () => setBlueprint((b) => b.cables.reduce((next, c, index) => reroute(next, index, endsOf(next, c)[0].port?.x < 0 ? 'right' : 'left'), b))

  const hint = cable ? 'Cable selected. Click holders on the rails to change its route. Delete removes it.'
    : pending ? `Drop the cable on a glowing port, or click one. ${route.length ? `It will pass the ${route.length === 1 ? 'holder' : `${route.length} holders`} you picked.` : 'Click holders on the rails first to choose its route.'}`
      : devices.length ? 'Drag from one port to another to run a cable. Click a device or a cable to change it.'
        : 'Add devices from the list, then drag between their ports to run cables.'
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

  // From a laptop's width up the editor is one screen: three columns as tall as the window under the site's bar,
  // each scrolling inside itself if it must. On a narrow screen the columns stack and the page scrolls.
  const column = `${PANEL} min-w-0 lg:min-h-0 lg:overflow-y-auto`
  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="w-full max-w-[86rem] mx-auto p-3 grid gap-3 lg:h-[calc(100svh-65px)] lg:grid-rows-[minmax(0,1fr)] lg:grid-cols-[13rem_minmax(0,1fr)_19rem] xl:grid-cols-[15rem_minmax(0,1fr)_22rem]">
        <section className={`${column} p-3`}>
          <h1 className="text-base font-bold tracking-tight mb-1.5">Rack blueprints</h1>
          <h2 className="sr-only">Add a device</h2>
          {GROUPS.map((group) => (
            <details key={group} open className="mb-1">
              <summary className={`${LABEL} cursor-pointer rounded py-0.5 ${FOCUS}`}>{group}</summary>
              <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1 lg:gap-0.5 mt-0.5">
                {ITEMS.filter((item) => item.group === group).map((item) => (
                  <li key={`${item.kind}:${item.prefabID}`}>
                    <button onClick={() => add(item)} title={`${item.name}: ${item.sizeU}U, ${coins(item.price)} coins`}
                      className={`w-full flex items-baseline gap-2 rounded-md bg-gray-950 border border-gray-800 hover:border-gray-600 hover:bg-gray-800/60 px-2 py-1 lg:py-0.5 text-left transition-colors ${FOCUS}`} style={{ borderLeft: `4px solid ${item.colour}` }}>
                      <span className="min-w-0 flex-1 text-sm text-gray-100 truncate">{item.name}</span>
                      <span className="text-xs text-gray-400 tabular-nums whitespace-nowrap">{item.sizeU}U, {coins(item.price)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
          <details open>
            <summary className={`${LABEL} cursor-pointer rounded py-0.5 ${FOCUS}`}>Drives</summary>
            <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1 lg:gap-0.5 mt-0.5">
              {DISKS.map((disk) => (
                <li key={disk.itemId}>
                  <button onClick={() => addDrive(disk.itemId)} title={`${disk.name}: ${coins(disk.price)} coins`}
                    className={`w-full flex items-baseline gap-2 rounded-md bg-gray-950 border border-gray-800 hover:border-gray-600 hover:bg-gray-800/60 px-2 py-1 lg:py-0.5 text-left transition-colors ${FOCUS}`} style={{ borderLeft: '4px solid #2dd4bf' }}>
                    <span className="min-w-0 flex-1 text-sm text-gray-100 truncate">{driveSize(disk.itemId)} drive</span>
                    <span className="text-xs text-gray-400 tabular-nums whitespace-nowrap">{coins(disk.price)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </section>

        <section className={`${PANEL} p-3 min-w-0 flex flex-col lg:min-h-0`}>
          <h2 className="sr-only">Rack, front view</h2>
          <div className={`mb-2 h-12 shrink-0 flex items-center gap-2 rounded-lg border px-3 text-sm leading-tight ${message ? 'bg-amber-500/10 border-amber-500/40 text-amber-200' : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-100'}`}>
            <p role="status" title={message || hint} className="min-w-0 flex-1 line-clamp-2">{message || hint}</p>
            {(pending || cable) && <button onClick={() => select(null)} className={`${QUIET} py-1`}>{pending ? 'Cancel' : 'Done'}</button>}
          </div>
          {/* The rack takes the height that is left. On a short screen it stops shrinking and this part scrolls. */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
            <div className="h-[1040px] lg:h-full lg:min-h-[630px]">
              <Rack blueprint={blueprint} sel={sel} pending={pending} route={route} onDevice={(index) => select(sel?.device === index && sel.port === undefined ? null : { device: index })}
                onPort={clickPort} onStart={(d, p) => select({ device: d, port: p })} onHolder={clickHolder} onCable={(index) => select({ cable: index })} onEmpty={() => select(null)} onDrop={dropAt} />
            </div>
          </div>
        </section>

        <section className={column}>
          <div className="p-3 border-b border-gray-800">
            <label className="block text-xs text-gray-400">
              Name in the shop
              <input value={blueprint.displayName} onChange={(e) => setBlueprint((b) => ({ ...b, displayName: e.target.value.slice(0, 60) }))} className={`${INPUT} w-full mt-1`} />
            </label>
            <div className="mt-2 flex items-center gap-2 h-7">
              <label className="flex items-center gap-2.5 text-sm text-gray-200 cursor-pointer">
                <input type="checkbox" checked={blueprint.hasCustomColor} className={`w-4 h-4 accent-indigo-500 ${FOCUS}`}
                  onChange={(e) => setBlueprint((b) => ({ ...b, hasCustomColor: e.target.checked, rackColor: e.target.checked ? fromHex('#4f46e5') : EMPTY.rackColor }))} />
                Painted rack
              </label>
              {blueprint.hasCustomColor && <input type="color" aria-label="Rack colour" value={toHex(blueprint.rackColor)} onChange={(e) => setBlueprint((b) => ({ ...b, rackColor: fromHex(e.target.value) }))} className={`w-10 h-7 rounded bg-transparent cursor-pointer ${FOCUS}`} />}
            </div>
            <p className="mt-2 text-xs text-gray-400 tabular-nums">{count(devices.length, 'device')}, {usedU(devices)} of {RACK_POSITIONS}U, {count(blueprint.sfps.length, 'module')}, {count(blueprint.cables.length, 'cable')}</p>
            <p className="text-sm text-gray-300">Shop price <span className="font-semibold text-gray-100 tabular-nums">{coins(priceOf(game, ITEMS, devices))} coins</span></p>
            <div className="flex gap-2 mt-2">
              <button onClick={() => load(shared.example(game))} className={`${QUIET} flex-1 py-1.5`}>Example</button>
              <button disabled={!devices.length} onClick={() => load(EMPTY)} className={`${QUIET} flex-1 py-1.5 disabled:opacity-40`}>Start over</button>
            </div>
          </div>
          <div role="tablist" className="flex border-b border-gray-800 px-2">
            {TABS.map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`px-3 py-2 text-sm font-medium whitespace-nowrap border-b-2 -mb-px ${tab === key ? 'border-indigo-400 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'} ${FOCUS_INSET}`}>{label}</button>
            ))}
          </div>
          <div className="p-3">
            {tab === 'edit' && (cable ? (
              <CablePanel blueprint={blueprint} index={sel.cable}
                onColour={(color) => setBlueprint((b) => ({ ...b, cables: b.cables.map((c, i) => (i === sel.cable ? { ...c, color } : c)) }))}
                onRoute={(way) => setBlueprint((b) => reroute(b, sel.cable, way))}
                onRemove={() => { setBlueprint((b) => disconnect(b, sel.cable)); select(null) }} />
            ) : port ? (
              <PortPanel blueprint={blueprint} device={device} port={port} number={sel.port + 1}
                onModule={(type) => { try { setBlueprint((b) => setModule(b, game, sel.device, port, type)); say('') } catch (e) { say(`${e.message}.`) } }} />
            ) : device ? (
              <DevicePanel device={device} canStep={(direction) => step(devices, sel.device, direction, RACK_POSITIONS) !== devices}
                onPatch={(changes) => patch(sel.device, changes)} onCard={(fitted) => setBlueprint((b) => setCard(b, sel.device, fitted))} onStep={(direction) => layout((now) => (now[sel.device] ? step(now, sel.device, direction, RACK_POSITIONS) : now))}
                onRemove={() => { setBlueprint((b) => removeDevice(b, sel.device)); select(null) }} />
            ) : (
              <div className="space-y-4">
                {!devices.length && (
                  <div className="space-y-2">
                    <p className="text-sm text-gray-300">Build a rack, wire it, share it, and add it to a save. In the game it shows in the shop and arrives as a finished rack.</p>
                    <button onClick={() => load(shared.example(game))} className={`${PRIMARY} w-full`}>Load an example rack</button>
                  </div>
                )}
                <div>
                  <h3 className={`${LABEL} mb-1.5`}>Cables</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <button disabled={!devices.some((d) => d.kind === 0)} className={`${QUIET} col-span-2 disabled:opacity-40`} onClick={() => {
                      const { blueprint: wired, run, left } = wireServers(blueprint, game)
                      setBlueprint(wired)
                      say(`Ran ${count(run, 'cable')} from servers to switches.${left ? ` ${left === 1 ? '1 server has' : `${left} servers have`} no switch with a free copper port.` : ''}`)
                    }}>Cable servers to switches</button>
                    <button disabled={!blueprint.cables.length} onClick={tidyAll} className={`${QUIET} disabled:opacity-40`}>Tidy cables</button>
                    <button disabled={!blueprint.cables.length} onClick={() => { setBlueprint((b) => ({ ...b, cables: [] })); select(null) }} className={`${QUIET} disabled:opacity-40`}>Remove all</button>
                  </div>
                  {blueprint.cables.length > 0 && (
                    <details className="mt-2">
                      <summary className={`text-sm text-gray-200 cursor-pointer rounded ${FOCUS}`}>All cables ({blueprint.cables.length})</summary>
                      <ul className="mt-2 divide-y divide-gray-800 border border-gray-800 rounded-lg">
                        {blueprint.cables.map((c, index) => (
                          <li key={index} className="flex items-center gap-2 px-2 py-1.5">
                            <span aria-hidden="true" className="w-3 h-3 rounded-sm shrink-0" style={{ background: css(c.color) }} />
                            <button onClick={() => select({ cable: index })} className={`min-w-0 flex-1 text-left text-xs text-gray-200 truncate rounded ${FOCUS}`}>
                              {endsOf(blueprint, c).map((end) => (devices[end.deviceIndex] ? `${devices[end.deviceIndex].label || nameOf(devices[end.deviceIndex])}, port ${end.port ? portsOf(devices[end.deviceIndex]).indexOf(end.port) + 1 : '?'}` : 'missing device')).join(' to ')}
                            </button>
                            <button onClick={() => { setBlueprint((b) => disconnect(b, index)); select(null) }} aria-label={`Remove cable ${index + 1}`} className={`text-xs font-medium text-gray-400 hover:text-red-300 px-1 py-0.5 rounded ${FOCUS}`}>Remove</button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                <div>
                  <h3 className={`${LABEL} mb-1.5`}>How it works</h3>
                  <ul className="space-y-1 text-sm text-gray-300">
                    <li>Drag from one port to another to run a cable. An empty module port gets the module the cable needs.</li>
                    <li>Click holders on the rails to send a cable along them.</li>
                    <li>Click a device to label it, move it or fit it out.</li>
                  </ul>
                </div>
                <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-gray-400">
                  {Object.entries(PLUGS).map(([plug, label]) => (
                    <li key={plug} className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px] shrink-0" style={{ background: PLUG_COLOURS[plug] }} />{label}</li>
                  ))}
                  <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px] shrink-0 bg-gray-950 border border-dashed border-gray-500" />Empty module port</li>
                  <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0 bg-gray-900 border border-gray-500" />Cable holder</li>
                </ul>
                <p className="text-xs text-gray-400">
                  The shop charges {game.building.designerRoom.configurationPriceFactor} times a blueprint's servers, switches and disks. The rack, a storage box, HBA cards, modules and cables are not charged.
                </p>
              </div>
            ))}
            {tab === 'share' && (
              <div className="space-y-3">
                <p className="text-sm text-gray-300">A link or a file holds the whole rack, with its wiring and the route each cable takes.</p>
                <input ref={filePicker} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
                <button disabled={!devices.length} onClick={copyLink} className={`${PRIMARY} w-full disabled:opacity-40`}>{copied ? 'Link copied' : 'Copy share link'}</button>
                <div className="grid grid-cols-2 gap-2">
                  <button disabled={!devices.length} onClick={() => download(JSON.stringify(complete(blueprint), null, 2), fileName, 'application/json')} className={`${QUIET} disabled:opacity-40`}>Download file</button>
                  <button onClick={() => filePicker.current.click()} className={QUIET}>Open a file</button>
                </div>
              </div>
            )}
            {tab === 'save' && <SavePanel blueprint={blueprint} onEdit={(entry) => load(bare(entry))} />}
          </div>
        </section>
      </main>
      <div className="lg:hidden"><Footer /></div>
    </div>
  )
}
