import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import game from '../../data/game.json'
import { FOCUS, INPUT, LABEL, PANEL, PRIMARY, QUIET, coins } from '../rack-calculator/ui.js'
import { openSave, saveBytes, verify } from '../save-editor/saveModel.js'
import { addBlueprint, cleanBlueprint, listBlueprints, removeBlueprint } from './blueprintModel.js'
import { DISK_SLOTS, RACK_POSITIONS, catalogue, firstFree, fits, itemOf, newDevice, priceOf, usedU } from './catalogue.js'
import { HOLDERS, PLUGS, cableAt, connect, disconnect, endsOf, holderDepth, holderIndex, moduleAt, modules, plugOf, portDepth, portsOf, removeDevice, reroute, setModule, step, whyNot, wireServers } from './wiring.js'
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

function Section({ title, children, className = '' }) {
  return (
    <section className={`${PANEL} p-4 ${className}`}>
      <h2 className={`${LABEL} mb-3`}>{title}</h2>
      {children}
    </section>
  )
}

// ---- The rack drawing ----
// Down the drawing everything is measured in rack positions from the top; across it, in percent of its width:
// a rail of cable holders on each side, and the devices between them with their ports on the right-hand part.
const ROW = 26 // pixels per rack position
const BAY = [9, 91] // where devices sit
const FACE = [BAY[0] + 0.3 * (BAY[1] - BAY[0]), BAY[1] - 1.2] // the part of a device that shows its ports
const RAIL = { left: [5.6, 2.4], right: [94.4, 97.6] } // the two columns of holders on each rail, inner first
const HALF_WIDTH = 0.23 // metres from a device's middle to past its outermost port
const PLUG_COLOURS = { rj45: '#93c5fd', fibre: '#86efac', qsfp: '#fde047', san: '#fdba74' }
const PORT_WORDS = { rj45: 'copper port', sfp: 'SFP port', qsfp: 'QSFP port', fibre: 'fibre port', san: 'storage port' }

const css = ({ r, g, b }) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`
const toHex = ({ r, g, b }) => `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
const fromHex = (hex) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 })
const nameOf = (device) => itemOf(ITEMS, device)?.name ?? 'Unknown device'

const portSpot = (device, port) => ({ left: FACE[0] + (HALF_WIDTH - port.x) / (2 * HALF_WIDTH) * (FACE[1] - FACE[0]), top: portDepth(device, port) * ROW })
const holderSpot = (holder) => ({ left: RAIL[holder.side][holder.column], top: holderDepth(holder) * ROW })

// The line a cable draws: through its holders when it has any, in a gentle curve when it has none.
function cablePath(blueprint, cable) {
  const [a, b] = endsOf(blueprint, cable).map((end) => (end.port ? portSpot(blueprint.devices[end.deviceIndex], end.port) : null))
  if (!a || !b) return null
  const via = cable.waypointRackLocalPos.map((p) => HOLDERS[holderIndex(p)]).filter(Boolean).map(holderSpot)
  // Out of the port level with it, round the corner onto the rail, along the holders, and back in the same way.
  if (via.length) return `M ${a.left} ${a.top} Q ${via[0].left} ${a.top}, ${via[0].left} ${via[0].top} ${via.slice(1).map((p) => `L ${p.left} ${p.top}`).join(' ')} Q ${via.at(-1).left} ${b.top}, ${b.left} ${b.top}`
  const bulge = 3 + Math.abs(a.top - b.top) / 60
  return `M ${a.left} ${a.top} C ${a.left + bulge} ${a.top}, ${b.left + bulge} ${b.top}, ${b.left} ${b.top}`
}

function Numbers() {
  return (
    <div aria-hidden="true" className="w-6 shrink-0 text-[10px] leading-none text-gray-500 tabular-nums select-none">
      {Array.from({ length: RACK_POSITIONS }, (_, position) => <div key={position} className="flex items-center justify-center" style={{ height: ROW }}>{position + 1}</div>)}
    </div>
  )
}

function Rack({ blueprint, sel, route, onDevice, onPort, onHolder, onDrop }) {
  const { devices } = blueprint
  const box = useRef(null)
  const grab = useRef(null) // the device being dragged and how far down it was taken hold of
  const drop = (e) => {
    e.preventDefault()
    if (!grab.current) return
    onDrop(grab.current.index, Math.floor((e.clientY - box.current.getBoundingClientRect().top) / ROW) - grab.current.offset)
    grab.current = null
  }
  // Which cable, if any, passes each holder: it takes that cable's colour.
  const passing = new Map()
  blueprint.cables.forEach((cable, index) => cable.waypointRackLocalPos.forEach((p) => passing.set(holderIndex(p), index)))
  const selected = sel?.cable !== undefined ? blueprint.cables[sel.cable] : null

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-950 p-2 shadow-[inset_0_0_24px_rgb(0_0_0/0.6)]">
      <div className="flex">
        <Numbers />
        <div ref={box} onDragOver={(e) => e.preventDefault()} onDrop={drop} className="relative min-w-0 flex-1" style={{ height: RACK_POSITIONS * ROW }}>
          {['left-0', 'right-0'].map((side) => <div key={side} aria-hidden="true" className={`absolute inset-y-0 ${side} w-[8%] rounded-sm bg-gray-900 border border-gray-800`} />)}
          {Array.from({ length: RACK_POSITIONS }, (_, position) => (
            <div key={position} aria-hidden="true" className="absolute border-b border-gray-900" style={{ top: position * ROW, height: ROW, left: `${BAY[0]}%`, right: `${100 - BAY[1]}%` }} />
          ))}
          {!devices.length && <p className="absolute inset-x-[12%] top-24 text-center text-sm text-gray-500">An empty 47U rack. Add devices from the list, and they stack from the top.</p>}

          {devices.map((device, index) => {
            const item = itemOf(ITEMS, device), chosen = sel?.device === index && sel.port === undefined
            return (
              <button key={index} draggable onClick={() => onDevice(index)} aria-pressed={chosen} title={`${nameOf(device)}${device.label ? `: ${device.label}` : ''}`}
                onDragStart={(e) => { grab.current = { index, offset: Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / ROW) }; e.dataTransfer.effectAllowed = 'move' }}
                className={`absolute rounded-[3px] bg-gray-800 border border-gray-700 text-left cursor-grab active:cursor-grabbing hover:bg-gray-700/80 ${chosen ? 'ring-2 ring-indigo-400 z-10' : ''} ${FOCUS}`}
                style={{ top: device.positionIndex * ROW + 1, height: device.sizeInU * ROW - 2, left: `${BAY[0]}%`, width: `${BAY[1] - BAY[0]}%`, borderLeft: `5px solid ${item?.colour ?? '#6b7280'}` }}>
                <span className="sr-only">{nameOf(device)}{device.label ? `, labelled ${device.label}` : ''}, position {device.positionIndex + 1}</span>
              </button>
            )
          })}

          <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20" viewBox={`0 0 100 ${RACK_POSITIONS * ROW}`} preserveAspectRatio="none">
            {blueprint.cables.map((cable, index) => {
              const d = cablePath(blueprint, cable)
              if (!d) return null
              return (
                <g key={index} fill="none" strokeLinecap="round" strokeLinejoin="round">
                  <path d={d} stroke="#030712" strokeWidth={sel?.cable === index ? 7 : 5} vectorEffect="non-scaling-stroke" opacity="0.7" />
                  <path d={d} stroke={css(cable.color)} strokeWidth={sel?.cable === index ? 4 : 2.5} vectorEffect="non-scaling-stroke" />
                </g>
              )
            })}
          </svg>

          {/* Names sit above the cables, which often cross this part of a device on their way to the left rail. */}
          {devices.map((device, index) => (
            <div key={index} aria-hidden="true" className="absolute z-[25] pointer-events-none pl-2.5 flex flex-col justify-center"
              style={{ top: device.positionIndex * ROW + 1, height: device.sizeInU * ROW - 2, left: `${BAY[0]}%`, width: `${0.29 * (BAY[1] - BAY[0])}%` }}>
              <span className="self-start max-w-full rounded-sm bg-gray-800/90 px-1 text-[11px] leading-[1.2] font-medium text-gray-100 truncate">{device.label || nameOf(device)}</span>
              {device.sizeInU > 1 && <span className="self-start max-w-full rounded-sm bg-gray-800/90 px-1 text-[10px] leading-tight text-gray-400 truncate">{device.label ? nameOf(device) : `${device.sizeInU}U`}{device.hasHBA ? ', HBA card' : ''}</span>}
            </div>
          ))}

          {HOLDERS.map((holder, index) => {
            const at = holderSpot(holder), cable = passing.get(index)
            const picked = route.includes(index) || (selected && selected.waypointRackLocalPos.some((p) => holderIndex(p) === index))
            return (
              <button key={index} onClick={() => onHolder(index)} aria-pressed={Boolean(picked)}
                aria-label={`Cable holder, ${holder.side} rail, ${holder.column ? 'outer' : 'inner'} column, number ${holder.level + 1} from the top${cable !== undefined ? ', in use' : ''}`}
                className={`absolute z-30 w-[10px] h-[10px] -translate-x-1/2 -translate-y-1/2 rounded-full border ${picked ? 'border-white ring-2 ring-indigo-400' : 'border-gray-500 hover:border-gray-200'} ${FOCUS}`}
                style={{ left: `${at.left}%`, top: at.top, background: cable !== undefined ? css(blueprint.cables[cable].color) : '#111827' }} />
            )
          })}

          {devices.map((device, d) => portsOf(device).map((port, p) => {
            const at = portSpot(device, port)
            const plug = plugOf(blueprint, game, d, port), cable = cableAt(blueprint, d, port)
            const chosen = sel?.device === d && sel.port === p
            return (
              <button key={`${d}:${p}`} onClick={() => onPort(d, p)} aria-pressed={chosen}
                aria-label={`${nameOf(device)} at position ${device.positionIndex + 1}, port ${p + 1}, ${PORT_WORDS[port.type]}${plug ? '' : ', empty'}${cable >= 0 ? ', cabled' : ''}`}
                className={`absolute z-30 w-[10px] h-[10px] -translate-x-1/2 -translate-y-1/2 rounded-[2px] border hover:scale-125 transition-transform ${chosen ? 'border-white ring-2 ring-white scale-125' : plug ? 'border-gray-950' : 'border-dashed border-gray-500'} ${FOCUS}`}
                style={{ left: `${at.left}%`, top: at.top, background: plug ? PLUG_COLOURS[plug] : '#030712', boxShadow: cable >= 0 ? `0 0 0 2px ${css(blueprint.cables[cable].color)}` : undefined }} />
            )
          }))}
        </div>
        <Numbers />
      </div>
    </div>
  )
}

// ---- What is selected ----

function DevicePanel({ device, canStep, onPatch, onStep, onRemove }) {
  const item = itemOf(ITEMS, device)
  const disks = device.diskSlots?.filter((slot) => slot >= 0) ?? []
  const setDisks = (count, size) => onPatch({ diskSlots: Array.from({ length: DISK_SLOTS }, (_, slot) => (slot < count ? size : -1)) })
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
      </label>
      {item?.hba && (
        <label className="flex items-center gap-2.5 text-sm text-gray-200 cursor-pointer">
          <input type="checkbox" checked={device.hasHBA} onChange={(e) => onPatch({ hasHBA: e.target.checked })} className={`w-4 h-4 accent-indigo-500 ${FOCUS}`} />
          Fitted with an HBA card for storage
        </label>
      )}
      {item?.disks && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm text-gray-200">
            Disks
            <select value={disks.length} onChange={(e) => setDisks(Number(e.target.value), disks[0] ?? game.storage.disks[0].itemId)} className={`${INPUT} w-full mt-1`}>
              {Array.from({ length: DISK_SLOTS + 1 }, (_, n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="block text-sm text-gray-200">
            Disk size
            <select value={disks[0] ?? game.storage.disks[0].itemId} onChange={(e) => setDisks(disks.length, Number(e.target.value))} className={`${INPUT} w-full mt-1`}>
              {game.storage.disks.map((disk) => <option key={disk.itemId} value={disk.itemId}>{disk.name.replace(/^storage disk /i, '')}</option>)}
            </select>
          </label>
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
        {plug ? `Click another ${PLUGS[plug].toLowerCase()} port to run a cable from here. It takes a tidy route along the rail, or click the holders you want it to pass first.` : 'This port is empty. Choose a module and it can take a cable.'}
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
          <p className="text-xs text-gray-400 mt-3">Saves are in %USERPROFILE%\AppData\LocalLow\Waseku\Data Center\saves. Your file stays on your computer.</p>
        </>
      ) : (
        <>
          <p className="text-sm text-gray-200 mb-2"><span className="font-medium text-gray-100">{save.name}</span> holds {list.length === 1 ? '1 blueprint' : `${list.length} blueprints`}.</p>
          {list.length > 0 && (
            <ul className="divide-y divide-gray-800 border border-gray-800 rounded-lg mb-3">
              {list.map((entry) => (
                <li key={entry.templateId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm text-gray-200 truncate">{entry.displayName}</span>
                  <span className="text-xs text-gray-400 tabular-nums">{entry.devices.length} devices, {coins(entry.price)}</span>
                  <button onClick={() => onEdit(entry)} className={`text-xs font-medium text-indigo-300 hover:text-indigo-200 px-1.5 py-1 rounded ${FOCUS}`}>Edit here</button>
                  <button onClick={() => change((model) => removeBlueprint(model, entry.templateId))} aria-label={`Remove ${entry.displayName} from the save`}
                    className={`text-xs font-medium text-gray-400 hover:text-red-300 px-1.5 py-1 rounded ${FOCUS}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button disabled={!blueprint.devices.length} onClick={() => change((model) => addBlueprint(model, complete(blueprint)))} className={`${PRIMARY} disabled:opacity-40`}>Add this blueprint</button>
            <button disabled={save.bytes === save.original} onClick={() => download(save.bytes, `Edited_${base}.save`, 'application/octet-stream')} className={`${PRIMARY} disabled:opacity-40`}>Download edited save</button>
            <button onClick={() => download(save.original, `Backup_${base}.save`, 'application/octet-stream')} className={QUIET}>Download backup</button>
            <button onClick={() => setSave(null)} className={QUIET}>Close</button>
          </div>
          {!blueprint.devices.length && <p className="text-xs text-gray-400 mt-2">Put at least one device in the rack before adding it.</p>}
          <p className="text-xs text-gray-400 mt-3">Put the edited file in the game's saves folder under a new name and load it. Keep the backup until you have seen it load.</p>
        </>
      )}
    </div>
  )
}

function Stat({ label, value }) {
  return (
    <div className="px-3 py-1.5 rounded-lg bg-gray-950 border border-gray-800">
      <dt className="text-[11px] uppercase tracking-wider text-gray-400">{label}</dt>
      <dd className="text-sm font-semibold text-gray-100 tabular-nums whitespace-nowrap">{value}</dd>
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
  const select = (next) => { setSel(next); setRoute([]); if (next) setTab('edit') }
  // `next` works on the devices as they are when the change is applied, so two quick clicks do not undo each other.
  const layout = (next) => setBlueprint((b) => { const changed = next(b.devices); return changed === b.devices ? b : { ...b, devices: changed } })
  const patch = (index, changes) => layout((now) => now.map((d, i) => (i === index ? { ...d, ...changes } : d)))

  const add = (item) => {
    if (firstFree(devices, item.sizeU) < 0) return say(`The rack has no room left for a ${item.sizeU}U device.`)
    say('')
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

  const device = sel?.device !== undefined ? devices[sel.device] : null
  const port = device && sel.port !== undefined ? portsOf(device)[sel.port] : null
  const cable = sel?.cable !== undefined ? blueprint.cables[sel.cable] : null
  const starting = port && plugOf(blueprint, game, sel.device, port) && cableAt(blueprint, sel.device, port) < 0

  // A click on a port: pick its cable, finish a cable begun at the selected port, or select the port.
  const clickPort = (d, p) => {
    const here = { deviceIndex: d, port: portsOf(devices[d])[p] }
    const existing = cableAt(blueprint, d, here.port)
    if (existing >= 0) return select({ cable: existing })
    if (starting && !(sel.device === d && sel.port === p) && plugOf(blueprint, game, d, here.port)) {
      const from = { deviceIndex: sel.device, port }
      const reason = whyNot(blueprint, game, from, here)
      if (!reason) {
        setBlueprint(connect(blueprint, game, from, here, undefined, route.length ? route.map((index) => HOLDERS[index]) : undefined))
        say('')
        return select({ cable: blueprint.cables.length })
      }
      say(`${reason}.`)
    }
    select({ device: d, port: p })
  }

  // A click on a holder: part of the route of the cable being started, or of the selected cable.
  const clickHolder = (index) => {
    if (cable) {
      const [a, b] = endsOf(blueprint, cable)
      const down = !a.port || !b.port || portDepth(devices[a.deviceIndex], a.port) <= portDepth(devices[b.deviceIndex], b.port)
      const now = cable.waypointRackLocalPos.map(holderIndex).filter((i) => i >= 0)
      const next = (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]).sort((x, y) => (down ? 1 : -1) * (holderDepth(HOLDERS[x]) - holderDepth(HOLDERS[y])))
      return setBlueprint(reroute(blueprint, sel.cable, next.map((i) => HOLDERS[i])))
    }
    if (starting) return setRoute((now) => (now.includes(index) ? now.filter((i) => i !== index) : [...now, index]))
    say('Holders carry cables along the rails. Select a port to start a cable, or a cable to change its route, then click holders.')
  }

  const share = () => navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#/tools/blueprints?b=${encodeURIComponent(encode(blueprint))}`)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => say('The link could not be copied. Download the blueprint file to share it.'))
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > 1024 * 1024) return say(`${chosen.name} is too large to be a blueprint file.`)
    chosen.text().then((text) => load(fromText(text))).catch((e) => say(`${chosen.name} is not a blueprint file this page can read: ${e.message}`))
  }
  const fileName = `${blueprint.displayName.trim().replace(/[^\w-]+/g, '_') || 'rack'}.blueprint.json`
  const tidyAll = () => setBlueprint((b) => b.cables.reduce((next, c, index) => reroute(next, index, endsOf(next, c)[0].port?.x < 0 ? 'right' : 'left'), b))

  const hint = cable ? 'Cable selected. Click holders on the rails to add them to its route or take them out.'
    : starting ? `Cabling from ${device.label || nameOf(device)}, port ${sel.port + 1}: click another ${PLUGS[plugOf(blueprint, game, sel.device, port)].toLowerCase()} port to finish.${route.length ? ` It will pass the ${route.length === 1 ? 'holder' : `${route.length} holders`} you picked.` : ''}`
      : port ? 'This port is empty. Choose a module for it on the right.'
        : 'Click a device to edit it. Click a port, then another of the same kind, to run a cable.'

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="flex-1 w-full max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <a href="#/" className={`text-sm text-gray-400 hover:text-gray-200 rounded ${FOCUS}`}>&larr; Back to tools</a>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">Rack blueprints</h1>
        <p className="text-base text-gray-400 mt-1 mb-5 max-w-3xl">
          Build a rack, wire it, share it, and add it to a save. In the game a blueprint is a rack configuration from the Designer Room: the shop sells it and it arrives as a finished rack.
        </p>

        <div className={`${PANEL} p-4 mb-4 flex flex-wrap items-end gap-x-4 gap-y-3`}>
          <label className="block text-sm text-gray-200 min-w-[14rem] flex-1">
            Name in the shop
            <input value={blueprint.displayName} onChange={(e) => setBlueprint((b) => ({ ...b, displayName: e.target.value.slice(0, 60) }))} className={`${INPUT} w-full mt-1`} />
          </label>
          <dl className="flex flex-wrap gap-2">
            <Stat label="Devices" value={devices.length} />
            <Stat label="Space" value={`${usedU(devices)} of ${RACK_POSITIONS}U`} />
            <Stat label="Modules" value={blueprint.sfps.length} />
            <Stat label="Cables" value={blueprint.cables.length} />
            <Stat label="Shop price" value={`${coins(priceOf(game, ITEMS, devices))} coins`} />
          </dl>
          <div className="flex gap-2">
            <button onClick={() => load(shared.example(game))} className={QUIET}>Example</button>
            <button disabled={!devices.length} onClick={() => load(EMPTY)} className={`${QUIET} disabled:opacity-40`}>Start over</button>
          </div>
        </div>

        {message && <p role="alert" className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">{message}</p>}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[15rem_minmax(0,1fr)_20rem] items-start">
          <Section title="Add a device" className="lg:col-span-2 xl:col-span-1">
            {GROUPS.map((group) => (
              <details key={group} open className="mb-2 last:mb-0 group">
                <summary className={`text-sm font-medium text-gray-200 cursor-pointer rounded py-1 ${FOCUS}`}>{group}</summary>
                <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-1 gap-1 mt-1">
                  {ITEMS.filter((item) => item.group === group).map((item) => (
                    <li key={`${item.kind}:${item.prefabID}`}>
                      <button onClick={() => add(item)} className={`w-full rounded-md bg-gray-950 border border-gray-800 hover:border-gray-600 hover:bg-gray-800/60 pl-2.5 pr-2 py-1.5 text-left transition-colors ${FOCUS}`} style={{ borderLeft: `4px solid ${item.colour}` }}>
                        <span className="block text-sm text-gray-100 truncate">{item.name}</span>
                        <span className="block text-xs text-gray-400 tabular-nums">{item.sizeU}U, {coins(item.price)} coins</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </Section>

          <section className={`${PANEL} p-4 min-w-0`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className={LABEL}>Rack, front view</h2>
              <div className="flex flex-wrap gap-2">
                <button disabled={!devices.some((d) => d.kind === 0)} className={`${QUIET} disabled:opacity-40`} onClick={() => {
                  const { blueprint: wired, run, left } = wireServers(blueprint, game)
                  setBlueprint(wired)
                  say(`Ran ${run === 1 ? '1 cable' : `${run} cables`} from servers to switches.${left ? ` ${left === 1 ? '1 server has' : `${left} servers have`} no switch with a free copper port.` : ''}`)
                }}>Cable servers to switches</button>
                <button disabled={!blueprint.cables.length} onClick={tidyAll} className={`${QUIET} disabled:opacity-40`}>Tidy cables</button>
                <button disabled={!blueprint.cables.length} onClick={() => { setBlueprint((b) => ({ ...b, cables: [] })); select(null) }} className={`${QUIET} disabled:opacity-40`}>Remove cables</button>
              </div>
            </div>
            <p className="mb-3 rounded-lg bg-indigo-500/10 border border-indigo-500/30 px-3 py-2 text-sm text-indigo-100">{hint}</p>
            <Rack blueprint={blueprint} sel={sel} route={route} onDevice={(index) => select(sel?.device === index && sel.port === undefined ? null : { device: index })} onPort={clickPort} onHolder={clickHolder} onDrop={dropAt} />
            <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-400">
              {Object.entries(PLUGS).map(([plug, label]) => (
                <li key={plug} className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px]" style={{ background: PLUG_COLOURS[plug] }} />{label} port</li>
              ))}
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px] bg-gray-950 border border-dashed border-gray-500" />Empty module port</li>
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-full bg-gray-900 border border-gray-500" />Cable holder</li>
            </ul>
            {blueprint.cables.length > 0 && (
              <details className="mt-3">
                <summary className={`text-sm text-gray-200 cursor-pointer rounded ${FOCUS}`}>All cables ({blueprint.cables.length})</summary>
                <ul className="mt-2 divide-y divide-gray-800 border border-gray-800 rounded-lg">
                  {blueprint.cables.map((c, index) => (
                    <li key={index} className="flex items-center gap-2 px-3 py-1.5">
                      <span aria-hidden="true" className="w-3 h-3 rounded-sm shrink-0" style={{ background: css(c.color) }} />
                      <button onClick={() => select({ cable: index })} className={`min-w-0 flex-1 text-left text-sm text-gray-200 truncate rounded ${FOCUS}`}>
                        {endsOf(blueprint, c).map((end) => (devices[end.deviceIndex] ? `${devices[end.deviceIndex].label || nameOf(devices[end.deviceIndex])}, port ${end.port ? portsOf(devices[end.deviceIndex]).indexOf(end.port) + 1 : '?'}` : 'missing device')).join(' to ')}
                      </button>
                      <button onClick={() => { setBlueprint((b) => disconnect(b, index)); select(null) }} aria-label={`Remove cable ${index + 1}`} className={`text-xs font-medium text-gray-400 hover:text-red-300 px-1.5 py-1 rounded ${FOCUS}`}>Remove</button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-xs text-gray-400 mt-3">
              The shop charges {game.building.designerRoom.configurationPriceFactor} times a blueprint's servers, switches and disks. The rack, a storage box, HBA cards, modules and cables are not charged.
            </p>
          </section>

          <div className={`${PANEL} lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:overflow-y-auto`}>
            <div role="tablist" className="flex border-b border-gray-800 px-2">
              {TABS.map(([key, label]) => (
                <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                  className={`px-3 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 -mb-px ${tab === key ? 'border-indigo-400 text-white' : 'border-transparent text-gray-400 hover:text-gray-200'} ${FOCUS}`}>{label}</button>
              ))}
            </div>
            <div className="p-4">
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
                  onPatch={(changes) => patch(sel.device, changes)} onStep={(direction) => layout((now) => (now[sel.device] ? step(now, sel.device, direction, RACK_POSITIONS) : now))}
                  onRemove={() => { setBlueprint((b) => removeDevice(b, sel.device)); select(null) }} />
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-gray-300">Nothing is selected.</p>
                  <ol className="list-decimal pl-5 space-y-1 text-sm text-gray-300">
                    <li>Add devices from the list on the left.</li>
                    <li>Click a device to label it, move it or fit it out.</li>
                    <li>Click a port, then another of the same kind, to run a cable.</li>
                    <li>Share it, or add it to a save.</li>
                  </ol>
                  {!devices.length && <button onClick={() => load(shared.example(game))} className={`${PRIMARY} w-full`}>Load an example rack</button>}
                </div>
              ))}
              {tab === 'share' && (
                <div className="space-y-3">
                  <p className="text-sm text-gray-300">A link or a file holds the whole rack, with its wiring and the route each cable takes.</p>
                  <input ref={filePicker} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
                  <div className="flex flex-wrap gap-2">
                    <button disabled={!devices.length} onClick={share} className={`${PRIMARY} disabled:opacity-40`}>{copied ? 'Link copied' : 'Copy share link'}</button>
                    <button disabled={!devices.length} onClick={() => download(JSON.stringify(complete(blueprint), null, 2), fileName, 'application/json')} className={`${QUIET} disabled:opacity-40`}>Download file</button>
                    <button onClick={() => filePicker.current.click()} className={QUIET}>Open a file</button>
                  </div>
                </div>
              )}
              {tab === 'save' && <SavePanel blueprint={blueprint} onEdit={(entry) => load(bare(entry))} />}
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
