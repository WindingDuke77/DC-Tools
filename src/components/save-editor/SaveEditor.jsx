import { useDeferredValue, useMemo, useRef, useState } from 'react'
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'
import game from '../../data/game.json'
import { SERVER_LABELS } from '../rack-calculator/engine/plan.js'
import { FOCUS, INPUT, LABEL, PANEL, PRIMARY, QUIET } from '../rack-calculator/ui.js'
import { describe, openSave } from './saveModel.js'
import { NO_EDITS, applyEdits } from './applyEdits.js'

const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-GB', { maximumFractionDigits: 2 }) : String(n))

// What the shop calls each unlock key. Servers and switches have no stored name, so theirs come from the planner's data.
// The wall list in the order saves store it: one stretch per floor, then the single DMZ wall.
const AREAS = game.building.floors.reduce((list, floor) => [...list, { name: floor.name.toLowerCase(), label: floor.name, start: list.reduce((n, a) => n + a.count, 0), count: floor.walls }], [])
AREAS.push({ name: 'DMZ', label: 'DMZ, the room with the Internet device', start: AREAS.reduce((n, a) => n + a.count, 0), count: 1 })

const UNLOCK_NAMES = (() => {
  const names = new Map(game.shopUnlocks.map((u) => [u.guid, u.name]))
  const byKey = new Map(game.shopUnlocks.map((u) => [u.key, u.guid]))
  for (const [type, sizes] of Object.entries(game.servers)) for (const [size, item] of Object.entries(sizes)) names.set(byKey.get(item.key), `${SERVER_LABELS[type]} server ${size.toUpperCase()}`)
  for (const item of Object.values(game.switches)) names.set(byKey.get(item.key), item.name)
  names.set('designer-room-unlock', 'Designer room')
  return names
})()

// How far each "send a technician" setting reaches, and the command centre level the game asks for it.
const REPAIR_MODES = [
  { value: -1, level: 0, label: 'Off' },
  { value: 1, level: 1, label: 'When a device breaks' },
  { value: 2, level: 2, label: 'Also 4 hours before a device wears out' },
  { value: 3, level: 3, label: 'Also 2 hours before a device wears out' },
]

function CommandCentre({ now, edits, set }) {
  const { reputation, levels } = game.commandCentre
  const level = edits.commandLevel === '' ? now.level : Number(edits.commandLevel)
  const mode = REPAIR_MODES.find((m) => m.value === (edits.autoRepairMode === '' ? now.autoRepairMode : Number(edits.autoRepairMode)))
  const describe = (l) => `Level ${l.level}: ${l.operators} operators, ${l.costPerHour.toLocaleString('en-GB')} coins an hour`
  const select = `${INPUT} w-full mt-1`
  return (
    <>
      <p className="text-sm text-gray-300 mb-3">
        Operators who send technicians for you, so you do not have to. In the game it opens at {reputation.toLocaleString('en-GB')} reputation
        and each level costs XP once ({levels.map((l) => l.xp.toLocaleString('en-GB')).join(', ')}). Setting the level here skips the XP, but the hourly cost still applies.
      </p>
      <div className="grid sm:grid-cols-3 gap-3">
        <label className="block text-sm text-gray-200">
          Level
          <select value={edits.commandLevel} onChange={(e) => set({ commandLevel: e.target.value })} className={select}>
            <option value="">Leave at level {now.level}</option>
            <option value={0}>Level 0: closed, no cost</option>
            {levels.map((l) => <option key={l.level} value={l.level}>{describe(l)}</option>)}
          </select>
        </label>
        <label className="block text-sm text-gray-200">
          Send a technician
          <select value={edits.autoRepairMode} onChange={(e) => set({ autoRepairMode: e.target.value })} className={select}>
            <option value="">Leave as it is{mode ? ` (${mode.label.toLowerCase()})` : ''}</option>
            {REPAIR_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}{m.level > 1 ? `, level ${m.level}` : ''}</option>)}
          </select>
        </label>
        <label className="block text-sm text-gray-200">
          Clear warnings by itself
          <select value={edits.autoClearWarnings} onChange={(e) => set({ autoClearWarnings: e.target.value })} className={select}>
            <option value="keep">Leave {now.autoClearWarnings ? 'on' : 'off'}</option>
            <option value="on">On</option>
            <option value="off">Off</option>
          </select>
        </label>
      </div>
      {mode && mode.level > level && (
        <p className="text-sm text-amber-300 mt-3">Problem: "{mode.label}" needs command centre level {mode.level}, and the level is set to {level}.</p>
      )}
    </>
  )
}

// The largest save seen so far is under 5 MB; anything far beyond that is not one and is not read into memory.
const MAX_FILE_BYTES = 64 * 1024 * 1024

const PRESETS = [
  { label: 'Starter boost', hint: '30,000 coins, every item unlocked', edits: { coins: '30000', unlockAll: 'unlock' } },
  { label: 'Rich start', hint: '1,000,000 coins, 100,000 XP, 10,000 reputation, every item unlocked', edits: { coins: '1000000', xp: '100000', reputation: '10000', unlockAll: 'unlock' } },
  { label: 'Everything open', hint: 'Every item unlocked and every wall open', edits: { unlockAll: 'unlock', walls: 'open' } },
  { label: 'Fix my data centre', hint: 'Repair broken devices, switch racked devices on, reset downtime timers', edits: { repairAll: true, powerOnAll: true, resetTimers: true } },
]

function download(bytes, name) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

function Section({ title, hint, children }) {
  return (
    <section className={`${PANEL} p-4`}>
      <h2 className={LABEL}>{title}</h2>
      {hint && <p className="text-sm text-gray-400 mt-1">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Tick({ label, checked, onChange, disabled }) {
  return (
    <label className={`flex items-start gap-2.5 py-1 text-sm ${disabled ? 'text-gray-500' : 'text-gray-200 cursor-pointer'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className={`mt-0.5 w-4 h-4 rounded accent-indigo-500 shrink-0 ${FOCUS}`} />
      <span>{label}</span>
    </label>
  )
}

function Choice({ name, value, onChange, options }) {
  return (
    <div role="radiogroup" className="flex flex-wrap gap-x-5 gap-y-1">
      {options.map(([key, label]) => (
        <label key={key} className="flex items-center gap-2 py-1 text-sm text-gray-200 cursor-pointer">
          <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} className={`w-4 h-4 accent-indigo-500 ${FOCUS}`} />
          {label}
        </label>
      ))}
    </div>
  )
}

function NumberField({ label, current, value, onChange }) {
  return (
    <label className="block text-sm text-gray-200">
      {label}
      <input type="text" inputMode="decimal" value={value} placeholder={`Now ${fmt(current)}`}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 12))}
        className={`${INPUT} w-full mt-1 tabular-nums`} />
    </label>
  )
}

function Editor({ file, onClose }) {
  const [edits, setEdits] = useState(NO_EDITS)
  const set = (changes) => setEdits((e) => ({ ...e, ...changes }))
  const info = file.info
  const deferred = useDeferredValue(edits)
  const outcome = useMemo(() => {
    try { return applyEdits(file.bytes, deferred, game.wallUids, AREAS) } catch (e) { return { error: e.message } }
  }, [file, deferred])

  const base = file.name.replace(/\.save$/i, '')
  const unlockState = (u) => edits.unlocks[u.key] ?? (edits.unlockAll === 'unlock' ? true : edits.unlockAll === 'lock' ? false : u.unlocked)
  const broken = info.devices.reduce((n, d) => n + (d.broken ?? 0), 0)
  const off = info.devices.reduce((n, d) => n + (d.off ?? 0), 0)
  const openRequests = (info.serviceRequests ?? []).filter((r) => !r.resolved).length
  const changes = outcome.changes ?? []

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] items-start">
      <div className="space-y-4 min-w-0">
        <section className={`${PANEL} p-4 flex flex-wrap items-center justify-between gap-3`}>
          <div className="min-w-0">
            <p className="text-base font-semibold text-gray-100 [overflow-wrap:anywhere]">{file.name}</p>
            <p className="text-sm text-gray-400 tabular-nums">
              {info.saveName ? `"${info.saveName}", ` : 'No name stored (an autosave), '}save version {info.version}, {(file.bytes.length / 1024).toFixed(0)} KB
            </p>
            {!info.knownVersion && <p className="text-sm text-amber-300 mt-1">Warning: this save version is newer than the editor was tested with. Keep the backup.</p>}
          </div>
          <button onClick={onClose} className={QUIET}>Open another save</button>
        </section>

        <Section title="Quick edits" hint="Each fills in the form below; nothing is written until you download.">
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => <button key={p.label} title={p.hint} onClick={() => set(p.edits)} className={QUIET}>{p.label}</button>)}
            <button onClick={() => setEdits(NO_EDITS)} className={QUIET}>Reset form</button>
          </div>
        </Section>

        <Section title="Player">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <NumberField label="Coins" current={info.coins} value={edits.coins} onChange={(v) => set({ coins: v })} />
            <NumberField label="XP" current={info.xp} value={edits.xp} onChange={(v) => set({ xp: v })} />
            <NumberField label="Reputation" current={info.reputation} value={edits.reputation} onChange={(v) => set({ reputation: v })} />
            <NumberField label="Price of the next wall" current={info.wallPrice} value={edits.wallPrice} onChange={(v) => set({ wallPrice: v })} />
          </div>
          <label className="block text-sm text-gray-200 mt-3">
            Save name
            <input value={edits.saveName} onChange={(e) => set({ saveName: e.target.value.slice(0, 60) })} placeholder={info.saveName ? `Now ${info.saveName}` : 'None stored'} className={`${INPUT} w-full mt-1`} />
          </label>
        </Section>

        <Section title="Shop" hint={`${info.unlocks.filter((u) => u.unlocked).length} of ${info.unlocks.length} items unlocked in this save.`}>
          <Choice name="unlockAll" value={edits.unlockAll} onChange={(v) => set({ unlockAll: v, unlocks: {} })}
            options={[['keep', 'Leave as they are'], ['unlock', 'Unlock everything'], ['lock', 'Lock everything']]} />
          <div className="grid sm:grid-cols-2 gap-x-6 mt-2">
            {info.unlocks.map((u) => (
              <Tick key={u.key} label={UNLOCK_NAMES.get(u.key) ?? u.key} checked={unlockState(u)}
                onChange={(v) => set({ unlocks: { ...edits.unlocks, [u.key]: v } })} />
            ))}
          </div>
        </Section>

        <Section title="Walls" hint={`${info.walls.open} of ${info.walls.total} walls open in this save.`}>
          <Choice name="walls" value={edits.walls} onChange={(v) => set({ walls: v })}
            options={[['keep', 'Leave as they are'], ['open', 'Open every wall'], ['close', 'Close every wall']]} />
          {info.walls.total === game.wallUids.length && AREAS.map((area) => (
            <div key={area.name} className="mt-3">
              <p className="text-sm text-gray-200 mb-1">{area.label}, {area.count === 1 ? '1 wall' : `${area.count} walls`}</p>
              <Choice name={`walls-${area.name}`} value={edits.wallAreas[area.name] ?? 'keep'} onChange={(v) => set({ wallAreas: { ...edits.wallAreas, [area.name]: v } })}
                options={[['keep', 'Leave'], ['open', 'Open'], ['close', 'Close']]} />
            </div>
          ))}
          {info.walls.total === game.wallUids.length && (
            <p className="text-xs text-gray-400 mt-2">A choice for one area wins over the choice for every wall. In the game the DMZ wall costs {game.building.dmz.price.toLocaleString('en-GB')} coins.</p>
          )}
        </Section>

        <Section title="Command centre">
          {info.commandCentre ? (
            <CommandCentre now={info.commandCentre} edits={edits} set={set} />
          ) : <p className="text-sm text-gray-400">This save is from before the command centre existed.</p>}
        </Section>

        <Section title="Devices and customers">
          <Tick label={`Repair every broken device (${broken} broken)`} checked={edits.repairAll} onChange={(v) => set({ repairAll: v })} disabled={!broken} />
          <Tick label={`Switch on every racked, working device (${off} off)`} checked={edits.powerOnAll} onChange={(v) => set({ powerOnAll: v })} disabled={!off} />
          <Tick label={`Reset the downtime timers of all ${info.customers.length} customers`} checked={edits.resetTimers} onChange={(v) => set({ resetTimers: v })} disabled={!info.customers.length} />
          <Tick label={`Mark service requests as resolved (${openRequests} open). No reward is paid.`} checked={edits.resolveRequests} onChange={(v) => set({ resolveRequests: v })} disabled={!openRequests} />
          <Tick label={`Clear tutorial objectives (${info.objectives.tutorial.length} active). Customer objectives stay.`} checked={edits.clearTutorials} onChange={(v) => set({ clearTutorials: v })} disabled={!info.objectives.tutorial.length} />
        </Section>
      </div>

      <aside className={`${PANEL} p-4 lg:sticky lg:top-20`}>
        <h2 className={LABEL}>What will change</h2>
        {outcome.error ? (
          <p className="text-sm text-red-300 mt-3">This edit cannot be made: {outcome.error}.</p>
        ) : changes.length === 0 && outcome.notes.length === 0 ? (
          <p className="text-sm text-gray-400 mt-3">Nothing yet. The edited save is checked by reading it back, and every value that differs from your file is listed here.</p>
        ) : (
          <>
            <ul className="mt-3 space-y-1">
              {outcome.notes.map((note) => <li key={note} className="text-sm text-gray-200">{note}.</li>)}
            </ul>
            <p className="text-xs text-gray-400 mt-3 tabular-nums">{changes.length.toLocaleString('en-GB')} stored value{changes.length === 1 ? ' differs' : 's differ'} from the original{changes.length ? ':' : '.'}</p>
            <ul className="mt-1 max-h-64 overflow-y-auto text-xs text-gray-400 space-y-0.5 [font-variant-numeric:slashed-zero_tabular-nums]">
              {changes.slice(0, 40).map((c) => <li key={c.path} className="[overflow-wrap:anywhere]"><span className="text-gray-300">{c.path}</span>: {fmt(c.from ?? 'none')} to {fmt(c.to ?? 'none')}</li>)}
              {changes.length > 40 && <li>and {(changes.length - 40).toLocaleString('en-GB')} more</li>}
            </ul>
          </>
        )}
        <div className="flex flex-col gap-2 mt-4">
          {/* While the list above is still catching up with the form, its bytes are not what the form asks for. */}
          <button disabled={Boolean(outcome.error) || changes.length === 0 || deferred !== edits} onClick={() => download(outcome.bytes, `Edited_${base}.save`)} className={`${PRIMARY} disabled:opacity-40`}>Download edited save</button>
          <button onClick={() => download(file.bytes, `Backup_${base}.save`)} className={QUIET}>Download original as backup</button>
        </div>
        <p className="text-xs text-gray-400 mt-3">
          Put the edited file in the game's saves folder under a new name. Everything happens in your browser; the file is never uploaded.
        </p>
      </aside>
    </div>
  )
}

export default function SaveEditor() {
  const [file, setFile] = useState(null)
  const [error, setError] = useState(null)
  const [dragging, setDragging] = useState(false)
  const picker = useRef(null)

  const open = (name, buffer) => {
    try {
      const bytes = new Uint8Array(buffer)
      setFile({ name, bytes, info: describe(openSave(bytes)) })
      setError(null)
    } catch (e) { setError(`${name} could not be read: ${e.message}.`) }
  }
  const openFile = (chosen) => {
    if (!chosen) return
    if (chosen.size > MAX_FILE_BYTES) { setError(`${chosen.name} is too large to be a save: it is over 64 MB.`); return }
    chosen.arrayBuffer().then((buffer) => open(chosen.name, buffer)).catch((e) => setError(`${chosen.name} could not be read: ${e.message}.`))
  }
  const openBase = () => fetch(`${import.meta.env.BASE_URL}base.save`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`the server answered ${r.status}`))))
    .then((buffer) => open('base.save', buffer))
    .catch((e) => setError(`The base save could not be loaded: ${e.message}.`))

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 flex flex-col [color-scheme:dark]">
      <Navbar />
      <main className="flex-1 w-full max-w-[96rem] mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <a href="#/" className={`text-sm text-gray-400 hover:text-gray-200 rounded ${FOCUS}`}>&larr; Back to tools</a>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mt-1">Save editor</h1>
        <p className="text-sm text-gray-400 mt-1 mb-6">Reads the whole save, changes only what you ask for, and shows you every changed value before you download.</p>

        {error && <p role="alert" className="mb-4 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</p>}

        {file ? <Editor key={file.name + file.bytes.length} file={file} onClose={() => setFile(null)} /> : (
          <div className={`${PANEL} p-6 sm:p-10 text-center border-dashed ${dragging ? 'border-indigo-400 bg-indigo-500/10' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); openFile(e.dataTransfer.files[0]) }}>
            <h2 className="text-xl font-semibold text-gray-100">Drop a .save file here</h2>
            <p className="text-base text-gray-300 mt-2 max-w-xl mx-auto">
              Saves are in <span className="[overflow-wrap:anywhere] text-gray-100">%USERPROFILE%\AppData\LocalLow\Waseku\Data Center\saves</span>. Your file stays on your computer.
            </p>
            <input ref={picker} type="file" accept=".save" className="hidden" onChange={(e) => { openFile(e.target.files[0]); e.target.value = '' }} />
            <div className="flex flex-wrap justify-center gap-2 mt-5">
              <button onClick={() => picker.current.click()} className={PRIMARY}>Choose a save</button>
              <button onClick={openBase} className={QUIET}>Start from the base save</button>
            </div>
            <p className="text-xs text-gray-400 mt-3">The base save is a new game from version 1.2.</p>
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}
