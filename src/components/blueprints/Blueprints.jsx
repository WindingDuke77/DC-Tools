import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import game from '../../data/game.json'
import { FOCUS, INPUT, LABEL, PANEL, PRIMARY, QUIET, coins } from '../rack-calculator/ui.js'
import { openSave, saveBytes, verify } from '../save-editor/saveModel.js'
import { addBlueprint, cleanBlueprint, listBlueprints, removeBlueprint } from './blueprintModel.js'
import { DISK_SLOTS, RACK_POSITIONS, catalogue, firstFree, fits, itemOf, newDevice, priceOf, usedU } from './catalogue.js'

const ITEMS = catalogue(game)
const GROUPS = [...new Set(ITEMS.map((item) => item.group))]
const EMPTY = { displayName: 'My rack', hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices: [], sfps: [], cables: [] }
const STORED = 'dc-tools-blueprint'
const ROW = 14 // pixels per rack position in the drawing
const MAX_FILE_BYTES = 64 * 1024 * 1024

// A blueprint as it is shared and stored: the game's own fields, with the price the game would ask.
const complete = (blueprint) => ({ ...blueprint, price: priceOf(game, ITEMS, blueprint.devices) })
const encode = (blueprint) => btoa(unescape(encodeURIComponent(JSON.stringify(complete(blueprint)))))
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

function Rack({ devices, selected, onSelect, onMove }) {
  const moving = selected >= 0 ? devices[selected] : null
  return (
    <div className="relative mx-auto w-full max-w-xs rounded border border-gray-700 bg-gray-950" style={{ height: RACK_POSITIONS * ROW }}>
      {Array.from({ length: RACK_POSITIONS }, (_, position) => {
        const free = moving && fits(devices, position, moving.sizeInU, selected)
        return (
          <div key={position} onClick={free ? () => onMove(position) : undefined}
            className={`absolute inset-x-0 border-b border-gray-900 text-[10px] leading-none text-gray-600 tabular-nums pl-1 ${free ? 'cursor-pointer hover:bg-indigo-500/20' : ''}`}
            style={{ top: position * ROW, height: ROW }}>
            {(position + 1) % 5 === 0 || position === 0 ? position + 1 : ''}
          </div>
        )
      })}
      {devices.map((device, index) => {
        const item = itemOf(ITEMS, device)
        return (
          <button key={index} onClick={() => onSelect(index === selected ? -1 : index)} aria-pressed={index === selected}
            className={`absolute left-6 right-1 rounded-sm px-2 text-left text-[11px] leading-none font-medium text-gray-950 truncate ${index === selected ? 'ring-2 ring-white' : ''} ${FOCUS}`}
            style={{ top: device.positionIndex * ROW + 1, height: device.sizeInU * ROW - 2, background: item?.colour ?? '#6b7280' }}>
            {item?.name ?? 'Unknown device'}{device.label ? `: ${device.label}` : ''}
          </button>
        )
      })}
    </div>
  )
}

function DevicePanel({ device, index, devices, onPatch, onMove, onRemove }) {
  const item = itemOf(ITEMS, device)
  const disks = device.diskSlots?.filter((slot) => slot >= 0) ?? []
  const setDisks = (count, size) => onPatch({ diskSlots: Array.from({ length: DISK_SLOTS }, (_, slot) => (slot < count ? size : -1)) })
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-200">
        <span className="font-medium text-gray-100">{item?.name ?? 'Unknown device'}</span>, {device.sizeInU}U, top at position {device.positionIndex + 1}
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
        <button onClick={() => onMove(device.positionIndex - 1)} disabled={!fits(devices, device.positionIndex - 1, device.sizeInU, index)} className={`${QUIET} disabled:opacity-40`}>Move up</button>
        <button onClick={() => onMove(device.positionIndex + 1)} disabled={!fits(devices, device.positionIndex + 1, device.sizeInU, index)} className={`${QUIET} disabled:opacity-40`}>Move down</button>
        <button onClick={onRemove} className={QUIET}>Remove</button>
      </div>
      <p className="text-xs text-gray-400">With a device selected, click a free position in the rack to move it there.</p>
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
  const [selected, setSelected] = useState(-1)
  const [message, setMessage] = useState('')
  const [copied, setCopied] = useState(false)
  const filePicker = useRef(null)

  useEffect(() => { try { localStorage.setItem(STORED, JSON.stringify(complete(blueprint))) } catch { /* storage full or blocked: the page still works */ } }, [blueprint])
  // A shared link is read once; left in the address it would replace the rack again on every reload.
  useEffect(() => { if (params.has('b')) setParams({}, { replace: true }) }, [params, setParams])

  const { devices } = blueprint
  const extras = blueprint.sfps.length + blueprint.cables.length
  // Modules and cables point at devices by their place in the list and at ports by position, so they cannot
  // survive a change to the layout. Labels, HBA cards and disks leave them alone.
  // `next` works on the devices as they are when the change is applied, so two quick clicks do not undo each other.
  const layout = (next) => setBlueprint((b) => { const changed = next(b.devices); return changed === b.devices ? b : { ...b, devices: changed, sfps: [], cables: [] } })
  const patch = (index, changes) => setBlueprint((b) => ({ ...b, devices: b.devices.map((d, i) => (i === index ? { ...d, ...changes } : d)) }))

  const add = (item) => {
    const position = firstFree(devices, item.sizeU)
    if (position < 0) return setMessage(`The rack has no room left for a ${item.sizeU}U device.`)
    setMessage('')
    layout((now) => { const at = firstFree(now, item.sizeU); return at < 0 ? now : [...now, newDevice(item, at)] })
    setSelected(devices.length)
  }
  const move = (index, position) => layout((now) => (now[index] && fits(now, position, now[index].sizeInU, index) ? now.map((d, i) => (i === index ? { ...d, positionIndex: position } : d)) : now))
  const remove = (index) => { layout((now) => now.filter((_, i) => i !== index)); setSelected(-1) }
  const load = (next) => { setBlueprint(next); setSelected(-1); setMessage('') }

  const share = () => navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#/tools/blueprints?b=${encodeURIComponent(encode(blueprint))}`)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => setMessage('The link could not be copied. Download the blueprint file to share it.'))
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > 1024 * 1024) return setMessage(`${chosen.name} is too large to be a blueprint file.`)
    chosen.text().then((text) => load(fromText(text))).catch((e) => setMessage(`${chosen.name} is not a blueprint file this page can read: ${e.message}`))
  }
  const fileName = `${blueprint.displayName.trim().replace(/[^\w-]+/g, '_') || 'rack'}.blueprint.json`

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="flex-1 w-full max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <a href="#/" className={`text-sm text-gray-400 hover:text-gray-200 rounded ${FOCUS}`}>&larr; Back to tools</a>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">Rack blueprints</h1>
        <p className="text-sm text-gray-400 mt-1 mb-6 max-w-3xl">
          Build a rack, share it, and add it to a save. In the game a blueprint is a rack configuration from the Designer Room: it is sold in the shop and arrives as a finished rack.
        </p>

        {message && <p role="alert" className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">{message}</p>}

        <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)_22rem] items-start">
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
            {extras > 0 && (
              <p className="mb-3 text-sm text-amber-200">This blueprint came from the game with {blueprint.sfps.length} modules and {blueprint.cables.length} cables. Adding, moving or removing a device drops them; names, labels, HBA cards and disks do not.</p>
            )}
            <Rack devices={devices} selected={selected} onSelect={setSelected} onMove={(position) => move(selected, position)} />
            <p className="text-sm text-gray-300 mt-3 tabular-nums">
              {devices.length === 1 ? '1 device' : `${devices.length} devices`}, {usedU(devices)} of {RACK_POSITIONS}U used. In the shop it would cost {coins(priceOf(game, ITEMS, devices))} coins:
              {' '}{game.building.designerRoom.configurationPriceFactor} times its servers, switches and disks. The rack, a storage box and HBA cards are not charged.
            </p>
          </Section>

          <div className="space-y-4">
            <Section title="Selected device">
              {selected >= 0 && devices[selected]
                ? <DevicePanel device={devices[selected]} index={selected} devices={devices} onPatch={(changes) => patch(selected, changes)} onMove={(position) => move(selected, position)} onRemove={() => remove(selected)} />
                : <p className="text-sm text-gray-400">Add a device from the list, or select one in the rack to label, move or remove it.</p>}
            </Section>

            <Section title="Share">
              <input ref={filePicker} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
              <div className="flex flex-wrap gap-2">
                <button disabled={!devices.length} onClick={share} className={`${PRIMARY} disabled:opacity-40`}>{copied ? 'Link copied' : 'Copy share link'}</button>
                <button disabled={!devices.length} onClick={() => download(JSON.stringify(complete(blueprint), null, 2), fileName, 'application/json')} className={`${QUIET} disabled:opacity-40`}>Download file</button>
                <button onClick={() => filePicker.current.click()} className={QUIET}>Open a file</button>
                <button disabled={!devices.length} onClick={() => load(EMPTY)} className={`${QUIET} disabled:opacity-40`}>Start over</button>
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
