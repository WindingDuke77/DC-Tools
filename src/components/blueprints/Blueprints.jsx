import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import game from '../../data/game.json'
import { FOCUS, INPUT, LABEL, PANEL, PRIMARY, QUIET, coins } from '../rack-calculator/ui.js'
import { openSave, saveBytes, verify } from '../save-editor/saveModel.js'
import { addBlueprint, cleanBlueprint, listBlueprints, removeBlueprint } from './blueprintModel.js'
import { DISK_SLOTS, RACK_POSITIONS, catalogue, firstFree, fits, itemOf, newDevice, priceOf, usedU } from './catalogue.js'
import { PLUGS, cableAt, connect, disconnect, moduleAt, modules, plugOf, portIndex, portsOf, removeDevice, setModule, step, whyNot, wireServers } from './wiring.js'
import * as shared from './share.js'

const ITEMS = catalogue(game)
const MODULES = modules(game)
const GROUPS = [...new Set(ITEMS.map((item) => item.group))]
const EMPTY = { displayName: 'My rack', hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices: [], sfps: [], cables: [] }
const STORED = 'dc-tools-blueprint'
const ROW = 20 // pixels per rack position in the drawing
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

function Section({ title, children }) {
  return (
    <section className={`${PANEL} p-4`}>
      <h2 className={`${LABEL} mb-3`}>{title}</h2>
      {children}
    </section>
  )
}

// Where things sit in the rack drawing. Across: a percentage of the drawing's width. Down: pixels.
const FACE = [31, 98] // the strip of each device that shows its ports
const HALF_WIDTH = 0.23 // metres from a device's middle to past its outermost port
const PLUG_COLOURS = { rj45: '#93c5fd', fibre: '#86efac', qsfp: '#fde047', san: '#fdba74' }
const PORT_WORDS = { rj45: 'copper port', sfp: 'SFP port', qsfp: 'QSFP port', fibre: 'fibre port', san: 'storage port' }

const css = ({ r, g, b }) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`
const toHex = ({ r, g, b }) => `#${[r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
const fromHex = (hex) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: 1 })
const nameOf = (device) => itemOf(ITEMS, device)?.name ?? 'Unknown device'

// A port's place in the drawing. Ports keep their order across the device; the rows of a device are spread over its height.
function spot(device, port) {
  const rows = [...new Set(portsOf(device).map((p) => p.y.toFixed(3)))].sort((a, b) => b - a)
  return {
    left: FACE[0] + (HALF_WIDTH - port.x) / (2 * HALF_WIDTH) * (FACE[1] - FACE[0]),
    top: (device.positionIndex + (rows.indexOf(port.y.toFixed(3)) + 0.5) / rows.length * device.sizeInU) * ROW,
  }
}

function Rack({ blueprint, sel, onSelect, onPort, onDrop }) {
  const { devices } = blueprint
  const box = useRef(null)
  const grab = useRef(null) // the device being dragged and how far down it was taken hold of
  const drop = (e) => {
    e.preventDefault()
    if (!grab.current) return
    const top = Math.floor((e.clientY - box.current.getBoundingClientRect().top) / ROW) - grab.current.offset
    onDrop(grab.current.index, top)
    grab.current = null
  }
  return (
    <div ref={box} onDragOver={(e) => e.preventDefault()} onDrop={drop}
      className="relative mx-auto w-full max-w-2xl rounded border border-gray-700 bg-gray-950" style={{ height: RACK_POSITIONS * ROW }}>
      {Array.from({ length: RACK_POSITIONS }, (_, position) => (
        <div key={position} className="absolute inset-x-0 border-b border-gray-900 text-[10px] leading-none text-gray-600 tabular-nums pl-1 pt-0.5" style={{ top: position * ROW, height: ROW }}>
          {(position + 1) % 5 === 0 || position === 0 ? position + 1 : ''}
        </div>
      ))}
      {devices.map((device, index) => (
        <button key={index} draggable onClick={() => onSelect(index)} aria-pressed={sel?.device === index && sel.port === undefined}
          onDragStart={(e) => { grab.current = { index, offset: Math.floor((e.clientY - e.currentTarget.getBoundingClientRect().top) / ROW) }; e.dataTransfer.effectAllowed = 'move' }}
          className={`absolute left-[5%] right-0 rounded-sm text-left cursor-grab ${sel?.device === index && sel.port === undefined ? 'ring-2 ring-white z-10' : ''} ${FOCUS}`}
          style={{ top: device.positionIndex * ROW + 1, height: device.sizeInU * ROW - 2, background: itemOf(ITEMS, device)?.colour ?? '#6b7280' }}>
          <span title={nameOf(device)} className="block w-[27%] px-1.5 text-[11px] leading-none font-medium text-gray-950 truncate">{device.label || nameOf(device)}</span>
        </button>
      ))}
      <svg aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none z-20" viewBox={`0 0 100 ${RACK_POSITIONS * ROW}`} preserveAspectRatio="none">
        {blueprint.cables.map((cable, index) => {
          const ends = [[cable.deviceIndexA, cable.portLocalPosA], [cable.deviceIndexB, cable.portLocalPosB]].map(([d, at]) => {
            const port = devices[d] && portsOf(devices[d])[portIndex(devices[d], at)]
            return port ? spot(devices[d], port) : null
          })
          if (!ends[0] || !ends[1]) return null
          const [a, b] = ends, bulge = 4 + Math.abs(a.top - b.top) / 40
          return <path key={index} d={`M ${a.left} ${a.top} C ${a.left + bulge} ${a.top}, ${b.left + bulge} ${b.top}, ${b.left} ${b.top}`} fill="none"
            stroke={css(cable.color)} strokeWidth={sel?.cable === index ? 4 : 2} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        })}
      </svg>
      {devices.map((device, d) => portsOf(device).map((port, p) => {
        const at = spot(device, port)
        const plug = plugOf(blueprint, game, d, port), cable = cableAt(blueprint, d, port)
        const chosen = sel?.device === d && sel.port === p
        return (
          <button key={`${d}:${p}`} onClick={() => onPort(d, p)} aria-pressed={chosen}
            aria-label={`${nameOf(device)} at position ${device.positionIndex + 1}, port ${p + 1}, ${PORT_WORDS[port.type]}${plug ? '' : ', empty'}${cable >= 0 ? ', cabled' : ''}`}
            className={`absolute z-30 w-[9px] h-[9px] -translate-x-1/2 -translate-y-1/2 rounded-[2px] border ${chosen ? 'border-white ring-2 ring-white' : 'border-gray-950'} ${FOCUS}`}
            style={{ left: `${at.left}%`, top: at.top, background: plug ? PLUG_COLOURS[plug] : '#1f2937', boxShadow: cable >= 0 ? `0 0 0 2px ${css(blueprint.cables[cable].color)}` : undefined }} />
        )
      }))}
    </div>
  )
}

function DevicePanel({ device, canStep, onPatch, onStep, onRemove }) {
  const item = itemOf(ITEMS, device)
  const disks = device.diskSlots?.filter((slot) => slot >= 0) ?? []
  const setDisks = (count, size) => onPatch({ diskSlots: Array.from({ length: DISK_SLOTS }, (_, slot) => (slot < count ? size : -1)) })
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-200">
        <span className="font-medium text-gray-100">{nameOf(device)}</span>, {device.sizeInU}U, top at position {device.positionIndex + 1}
      </p>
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
      <div className="flex flex-wrap gap-2">
        <button onClick={() => onStep(-1)} disabled={!canStep(-1)} className={`${QUIET} disabled:opacity-40`}>Move up</button>
        <button onClick={() => onStep(1)} disabled={!canStep(1)} className={`${QUIET} disabled:opacity-40`}>Move down</button>
        <button onClick={onRemove} className={QUIET}>Remove</button>
      </div>
      <p className="text-xs text-gray-400">Moving swaps places with a device in the way. You can also drag a device to a free spot. Its modules and cables go with it.</p>
    </div>
  )
}

function PortPanel({ blueprint, device, port, number, onModule }) {
  const index = blueprint.devices.indexOf(device)
  const plug = plugOf(blueprint, game, index, port), fitted = moduleAt(blueprint, index, port)
  const cage = port.type === 'sfp' || port.type === 'qsfp'
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-200"><span className="font-medium text-gray-100">{nameOf(device)}</span>, port {number}: {PORT_WORDS[port.type]}</p>
      {cage && (
        <label className="block text-sm text-gray-200">
          Module in this port
          <select value={fitted ? fitted.sfpType : ''} onChange={(e) => onModule(e.target.value === '' ? null : Number(e.target.value))} className={`${INPUT} w-full mt-1`}>
            <option value="">None</option>
            {MODULES.filter((m) => m.cage === port.type).map((m) => <option key={m.type} value={m.type}>{m.name}</option>)}
          </select>
        </label>
      )}
      <p className="text-sm text-gray-300">
        {plug ? `Now click another ${PLUGS[plug].toLowerCase()} port to run a cable from here.` : 'A cable needs a module in this port first.'}
      </p>
    </div>
  )
}

function CablePanel({ blueprint, index, onColour, onRemove }) {
  const cable = blueprint.cables[index]
  const end = (d, at) => {
    const device = blueprint.devices[d]
    if (!device) return 'a missing device'
    const port = portIndex(device, at)
    return `${nameOf(device)} at position ${device.positionIndex + 1}, ${port >= 0 ? `port ${port + 1}` : 'a port not drawn here'}`
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-200">Cable from {end(cable.deviceIndexA, cable.portLocalPosA)} to {end(cable.deviceIndexB, cable.portLocalPosB)}.</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-gray-200">
          Colour
          <input type="color" value={toHex(cable.color)} onChange={(e) => onColour(fromHex(e.target.value))} className={`w-10 h-8 rounded bg-transparent ${FOCUS}`} />
        </label>
        <button onClick={onRemove} className={QUIET}>Remove cable</button>
      </div>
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
    <Section title="Add it to a save">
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
    </Section>
  )
}

export default function Blueprints() {
  const [params, setParams] = useSearchParams()
  const [blueprint, setBlueprint] = useState(() => (params.get('b') && decode(params.get('b'))) || stored() || EMPTY)
  // What is selected: { device }, { device, port } or { cable }.
  const [sel, setSel] = useState(null)
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const filePicker = useRef(null)

  useEffect(() => { try { localStorage.setItem(STORED, JSON.stringify(complete(blueprint))) } catch { /* storage full or blocked: the page still works */ } }, [blueprint])
  // A shared link is read once; left in the address it would replace the rack again on every reload.
  useEffect(() => { if (params.has('b')) setParams({}, { replace: true }) }, [params, setParams])

  const { devices } = blueprint
  // `next` works on the devices as they are when the change is applied, so two quick clicks do not undo each other.
  const layout = (next) => setBlueprint((b) => { const changed = next(b.devices); return changed === b.devices ? b : { ...b, devices: changed } })
  const patch = (index, changes) => layout((now) => now.map((d, i) => (i === index ? { ...d, ...changes } : d)))
  const say = (text) => setMessage(text)

  const add = (item) => {
    if (firstFree(devices, item.sizeU) < 0) return say(`The rack has no room left for a ${item.sizeU}U device.`)
    say('')
    layout((now) => { const at = firstFree(now, item.sizeU); return at < 0 ? now : [...now, newDevice(item, at)] })
    setSel({ device: devices.length })
  }
  const dropAt = (index, position) => {
    const top = Math.max(0, Math.min(RACK_POSITIONS - devices[index].sizeInU, position))
    if (!fits(devices, top, devices[index].sizeInU, index)) return say('Another device is in the way there. Drop it on a free spot, or use Move up and Move down to swap places.')
    say('')
    layout((now) => now.map((d, i) => (i === index ? { ...d, positionIndex: top } : d)))
    setSel({ device: index })
  }
  const remove = (index) => { setBlueprint((b) => removeDevice(b, index)); setSel(null) }
  const load = (next) => { setBlueprint(next); setSel(null); say('') }

  // A click on a port: pick its cable, finish a cable begun at the selected port, or select the port.
  const clickPort = (d, p) => {
    const here = { deviceIndex: d, port: portsOf(devices[d])[p] }
    const cable = cableAt(blueprint, d, here.port)
    if (cable >= 0) return setSel({ cable })
    const from = sel?.port !== undefined && !(sel.device === d && sel.port === p) ? { deviceIndex: sel.device, port: portsOf(devices[sel.device])[sel.port] } : null
    if (from && plugOf(blueprint, game, from.deviceIndex, from.port) && plugOf(blueprint, game, d, here.port)) {
      const reason = whyNot(blueprint, game, from, here)
      if (!reason) {
        setBlueprint(connect(blueprint, game, from, here))
        say('')
        return setSel({ cable: blueprint.cables.length })
      }
      say(`${reason}.`)
    }
    setSel({ device: d, port: p })
  }

  const share = () => navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#/tools/blueprints?b=${encodeURIComponent(encode(blueprint))}`)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => say('The link could not be copied. Download the blueprint file to share it.'))
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > 1024 * 1024) return say(`${chosen.name} is too large to be a blueprint file.`)
    chosen.text().then((text) => load(fromText(text))).catch((e) => say(`${chosen.name} is not a blueprint file this page can read: ${e.message}`))
  }
  const fileName = `${blueprint.displayName.trim().replace(/[^\w-]+/g, '_') || 'rack'}.blueprint.json`
  const device = sel?.device !== undefined ? devices[sel.device] : null
  const port = device && sel.port !== undefined ? portsOf(device)[sel.port] : null

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="flex-1 w-full max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <a href="#/" className={`text-sm text-gray-400 hover:text-gray-200 rounded ${FOCUS}`}>&larr; Back to tools</a>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">Rack blueprints</h1>
        <p className="text-sm text-gray-400 mt-1 mb-6 max-w-3xl">
          Build a rack, wire it, share it, and add it to a save. In the game a blueprint is a rack configuration from the Designer Room: it is sold in the shop and arrives as a finished rack.
        </p>

        {message && <p role="alert" className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">{message}</p>}

        <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_19rem] items-start">
          <Section title="Devices">
            {GROUPS.map((group) => (
              <div key={group} className="mb-3 last:mb-0">
                <h3 className="text-sm font-medium text-gray-300 mb-1.5">{group}</h3>
                <ul className="space-y-1">
                  {ITEMS.filter((item) => item.group === group).map((item) => (
                    <li key={`${item.kind}:${item.prefabID}`}>
                      <button onClick={() => add(item)} className={`w-full flex items-center gap-2 rounded-lg border border-gray-800 hover:border-gray-600 px-2.5 py-1.5 text-left ${FOCUS}`}>
                        <span aria-hidden="true" className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: item.colour }} />
                        <span className="min-w-0 flex-1 text-sm text-gray-200 truncate">{item.name}</span>
                        <span className="text-xs text-gray-400 tabular-nums whitespace-nowrap">{item.sizeU}U, {coins(item.price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Section>

          <Section title="Rack">
            <label className="block text-sm text-gray-200 mb-3">
              Name in the shop
              <input value={blueprint.displayName} onChange={(e) => setBlueprint((b) => ({ ...b, displayName: e.target.value.slice(0, 60) }))} className={`${INPUT} w-full mt-1`} />
            </label>
            <Rack blueprint={blueprint} sel={sel} onSelect={(index) => setSel(sel?.device === index && sel.port === undefined ? null : { device: index })} onPort={clickPort} onDrop={dropAt} />
            <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-400">
              {Object.entries(PLUGS).map(([plug, label]) => (
                <li key={plug} className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px]" style={{ background: PLUG_COLOURS[plug] }} />{label}</li>
              ))}
              <li className="flex items-center gap-1.5"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[2px] bg-gray-800 border border-gray-600" />Empty SFP or QSFP port</li>
            </ul>
            <p className="text-sm text-gray-300 mt-3 tabular-nums">
              {devices.length === 1 ? '1 device' : `${devices.length} devices`}, {usedU(devices)} of {RACK_POSITIONS}U used, {blueprint.sfps.length} modules, {blueprint.cables.length} cables.
              {' '}In the shop it would cost {coins(priceOf(game, ITEMS, devices))} coins: {game.building.designerRoom.configurationPriceFactor} times its servers, switches and disks.
              {' '}The rack, a storage box, HBA cards, modules and cables are not charged.
            </p>
            <p className="text-xs text-gray-400 mt-2">To wire it: click a port, then a second port of the same kind. An SFP or QSFP port needs a module first. Click a cabled port to recolour or remove its cable.</p>
            <div className="flex flex-wrap gap-2 mt-3">
              <button disabled={!devices.some((d) => d.kind === 0)} className={`${QUIET} disabled:opacity-40`} onClick={() => {
                const { blueprint: wired, run, left } = wireServers(blueprint, game)
                setBlueprint(wired)
                say(`Ran ${run === 1 ? '1 cable' : `${run} cables`} from servers to switches.${left ? ` ${left === 1 ? '1 server has' : `${left} servers have`} no switch with a free copper port.` : ''}`)
              }}>Cable servers to switches</button>
              <button disabled={!blueprint.cables.length} className={`${QUIET} disabled:opacity-40`} onClick={() => { setBlueprint((b) => ({ ...b, cables: [] })); setSel(null) }}>Remove all cables</button>
            </div>
            {blueprint.cables.length > 0 && (
              <details className="mt-3">
                <summary className={`text-sm text-gray-200 cursor-pointer rounded ${FOCUS}`}>Cables ({blueprint.cables.length})</summary>
                <ul className="mt-2 divide-y divide-gray-800 border border-gray-800 rounded-lg">
                  {blueprint.cables.map((cable, index) => (
                    <li key={index} className="flex items-center gap-2 px-3 py-1.5">
                      <span aria-hidden="true" className="w-3 h-3 rounded-sm shrink-0" style={{ background: css(cable.color) }} />
                      <button onClick={() => setSel({ cable: index })} className={`min-w-0 flex-1 text-left text-sm text-gray-200 truncate rounded ${FOCUS}`}>
                        {[[cable.deviceIndexA, cable.portLocalPosA], [cable.deviceIndexB, cable.portLocalPosB]].map(([d, at]) => (devices[d] ? `${nameOf(devices[d])} ${devices[d].positionIndex + 1}, port ${portIndex(devices[d], at) + 1}` : 'missing device')).join(' to ')}
                      </button>
                      <button onClick={() => { setBlueprint((b) => disconnect(b, index)); setSel(null) }} aria-label={`Remove cable ${index + 1}`} className={`text-xs font-medium text-gray-400 hover:text-red-300 px-1.5 py-1 rounded ${FOCUS}`}>Remove</button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Section>

          <div className="space-y-4">
            <Section title={sel?.cable !== undefined ? 'Selected cable' : port ? 'Selected port' : 'Selected device'}>
              {sel?.cable !== undefined && blueprint.cables[sel.cable] ? (
                <CablePanel blueprint={blueprint} index={sel.cable}
                  onColour={(color) => setBlueprint((b) => ({ ...b, cables: b.cables.map((c, i) => (i === sel.cable ? { ...c, color } : c)) }))}
                  onRemove={() => { setBlueprint((b) => disconnect(b, sel.cable)); setSel(null) }} />
              ) : port ? (
                <PortPanel blueprint={blueprint} device={device} port={port} number={sel.port + 1}
                  onModule={(type) => { try { setBlueprint((b) => setModule(b, game, sel.device, port, type)); say('') } catch (e) { say(`${e.message}.`) } }} />
              ) : device ? (
                <DevicePanel device={device} canStep={(direction) => step(devices, sel.device, direction, RACK_POSITIONS) !== devices}
                  onPatch={(changes) => patch(sel.device, changes)} onStep={(direction) => layout((now) => (now[sel.device] ? step(now, sel.device, direction, RACK_POSITIONS) : now))} onRemove={() => remove(sel.device)} />
              ) : <p className="text-sm text-gray-400">Add a device from the list. Select a device to label, move or remove it, or a port to fit a module or run a cable.</p>}
              {!devices.length && (
                <div className="mt-3">
                  <button onClick={() => load(shared.example(game))} className={PRIMARY}>Load an example rack</button>
                  <p className="text-xs text-gray-400 mt-2">One of each kind of device, module and cable, to try the page with.</p>
                </div>
              )}
            </Section>

            <Section title="Share">
              <input ref={filePicker} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
              <div className="flex flex-wrap gap-2">
                <button disabled={!devices.length} onClick={share} className={`${PRIMARY} disabled:opacity-40`}>{copied ? 'Link copied' : 'Copy share link'}</button>
                <button disabled={!devices.length} onClick={() => download(JSON.stringify(complete(blueprint), null, 2), fileName, 'application/json')} className={`${QUIET} disabled:opacity-40`}>Download file</button>
                <button onClick={() => filePicker.current.click()} className={QUIET}>Open a file</button>
                <button disabled={!devices.length} onClick={() => load(EMPTY)} className={`${QUIET} disabled:opacity-40`}>Start over</button>
                <button onClick={() => load(shared.example(game))} className={QUIET}>Example</button>
              </div>
            </Section>

            <SavePanel blueprint={blueprint} onEdit={(entry) => load(bare(entry))} />
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
