// Run with: node --test "src/components/blueprints/*.test.js"
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import { pathToFileURL } from 'node:url'
import { openSave, saveBytes, verify } from '../save-editor/saveModel.js'
import { KINDS, RACK_POSITIONS, cleanBlueprint, listBlueprints, addBlueprint, removeBlueprint, renameBlueprint } from './blueprintModel.js'
import donorSave from './donor.js'

const load = (file) => new Uint8Array(fs.readFileSync(new URL(file, import.meta.url)))
// A new game with two blueprints, the same new game with none, and a save from before the game had blueprints.
const sampleSave = load('../../lib/nrbf/fixtures/blueprint-sample.save')
const baseSave = load('../../../public/base.save')
const oldSave = load('../../lib/nrbf/fixtures/base-pre-1.2.save')
// Another reader of the format, when this machine has a datacenter-mcp checkout. It is only ever read.
const otherReader = path.join(process.env.DATACENTER_MCP_DIR ?? '', 'src', 'nrbf.js')

const [one, two] = listBlueprints(openSave(sampleSave))
// What the sample's blueprints lack: a custom colour, a label, cable waypoints. Every number fits a float32 exactly.
const rich = {
  ...one,
  templateId: '00112233445566778899aabbccddeeff',
  displayName: 'Rich',
  hasCustomColor: true,
  rackColor: { r: 0.5, g: 0.25, b: 1, a: 1 },
  devices: one.devices.map((device, k) => (k === 1 ? { ...device, label: 'Core switch' } : device)),
  cables: [{ ...one.cables[0], waypointRackLocalPos: [{ x: 0.5, y: -0.25, z: 2 }, { x: 1, y: 1, z: 1 }] }],
}

const withoutId = (blueprint) => { const rest = { ...blueprint }; delete rest.templateId; return rest }

// Applies edits to a copy of a save, writes it, and checks what must hold after any edit: the file reads back to
// the same bytes, no id is used twice even with its sign left out (a struct's id is negative), and nothing outside
// the blueprints differs from the original.
function edited(bytes, ...edits) {
  const model = openSave(bytes)
  const reports = edits.map((edit) => edit(model))
  const output = saveBytes(model), again = openSave(output)
  assert.equal(Buffer.compare(saveBytes(again), output), 0, 'the edited save should read back to the same bytes')
  const ids = [...again.byId.keys()].map(Math.abs)
  assert.equal(new Set(ids).size, ids.length, 'an id is used twice')
  const changes = verify(bytes, output)
  assert.deepEqual(changes.filter((change) => !change.path.startsWith('rackTemplates[')), [])
  return { reports, output, changes, blueprints: listBlueprints(again) }
}

test('the donor module is the sample save', () => {
  assert.equal(donorSave, Buffer.from(sampleSave).toString('base64'))
})

test('listBlueprints gives what a save holds', () => {
  assert.deepEqual([one.displayName, two.displayName], ['Sample full rack', 'Sample copy'])
  assert.deepEqual([one.templateId, two.templateId], ['2b5b7df1481c4b129d98b843de659455', 'e6c32b07fa894a45b09cbbb0f23082bf'])
  for (const blueprint of [one, two]) assert.deepEqual([blueprint.devices.length, blueprint.sfps.length, blueprint.cables.length], [5, 2, 1])
  assert.deepEqual(one.devices.map((device) => device.kind), [KINDS.server, KINDS.switch, KINDS.switch, KINDS.server, KINDS.storageBox])
  assert.deepEqual(one.devices[4].diskSlots, [0, 0, ...new Array(14).fill(-1)])
  assert.deepEqual(one.cables[0].waypointRackLocalPos, [])
  assert.deepEqual(listBlueprints(openSave(baseSave)), [])
  assert.deepEqual(listBlueprints(openSave(oldSave)), [])
})

test('a blueprint added to a save without the blueprint classes reads back with every field as it was', () => {
  const { reports, blueprints, changes } = edited(baseSave, (model) => addBlueprint(model, one))
  assert.deepEqual(blueprints, [one])
  assert.deepEqual(changes.map((change) => change.path), ['rackTemplates[0]'])
  assert.deepEqual(reports, [{ edit: 'addBlueprint', text: 'Added blueprint "Sample full rack"', count: 1, templateId: one.templateId }])
})

test('add two, remove one, rename one', () => {
  const { blueprints, reports, output } = edited(baseSave,
    (model) => addBlueprint(model, one),
    (model) => addBlueprint(model, rich),
    (model) => removeBlueprint(model, one.templateId),
    (model) => renameBlueprint(model, rich.templateId, '  Storage row  '),
    (model) => renameBlueprint(model, rich.templateId, 'Storage row'))
  assert.deepEqual(blueprints, [{ ...rich, displayName: 'Storage row' }])
  assert.deepEqual(reports.slice(2), [
    { edit: 'removeBlueprint', text: 'Removed blueprint "Sample full rack"', count: 1 },
    { edit: 'renameBlueprint', text: 'Blueprint renamed from "Rich" to "Storage row"', count: 1 },
    { edit: 'renameBlueprint', text: 'Blueprint renamed from "Storage row" to "Storage row"', count: 0 },
  ])

  const model = openSave(output)
  assert.throws(() => removeBlueprint(model, one.templateId), /no blueprint with the id "2b5b/)
  assert.throws(() => renameBlueprint(model, 'nope', 'Name'), /no blueprint with the id "nope"/)
  assert.throws(() => renameBlueprint(model, rich.templateId, '   '), /name must be 1 to 60 characters/)
  assert.throws(() => addBlueprint(model, { ...one, price: -1 }), /price must be a whole number from 0 to 100000000/)
  assert.equal(Buffer.compare(saveBytes(model), output), 0, 'a refused edit should change nothing')

  // Removing the last one leaves nothing of it behind: the file is as long as it was before any blueprint.
  const emptied = edited(output, (m) => removeBlueprint(m, rich.templateId))
  assert.deepEqual(emptied.blueprints, [])
  assert.equal(emptied.output.length, baseSave.length)
  assert.deepEqual(verify(baseSave, emptied.output), [])
})

test('adding to a save that already has blueprints gives a new id to one it already holds', () => {
  const { blueprints, reports, changes } = edited(sampleSave, (model) => addBlueprint(model, two), (model) => addBlueprint(model, rich))
  assert.match(reports[0].templateId, /^[0-9a-f]{32}$/)
  assert.ok(![one.templateId, two.templateId].includes(reports[0].templateId))
  assert.equal(reports[1].templateId, rich.templateId)
  assert.deepEqual(blueprints, [one, two, { ...two, templateId: reports[0].templateId }, rich])
  assert.deepEqual(changes.map((change) => change.path), ['rackTemplates[2]', 'rackTemplates[3]'])
  // A blueprint without an id gets one as well.
  const [given] = edited(baseSave, (model) => addBlueprint(model, withoutId(one))).blueprints
  assert.match(given.templateId, /^[0-9a-f]{32}$/)
  assert.deepEqual(withoutId(given), withoutId(one))
})

test('a save from before the game had blueprints is refused', () => {
  const model = openSave(oldSave), refusal = /before rack blueprints: it has no SaveData\.rackTemplates/
  assert.throws(() => addBlueprint(model, one), refusal)
  assert.throws(() => removeBlueprint(model, one.templateId), refusal)
  assert.throws(() => renameBlueprint(model, one.templateId, 'Name'), refusal)
  assert.equal(Buffer.compare(saveBytes(model), oldSave), 0)
})

test('cleanBlueprint accepts what a save holds and its own output, and drops what it does not know', () => {
  for (const blueprint of [one, two, rich]) assert.deepEqual(cleanBlueprint(blueprint), blueprint)
  const shared = JSON.parse(JSON.stringify({ ...rich, extra: 1, templateId: 'not an id', devices: rich.devices.map((device) => ({ ...device, extra: 2 })) }))
  assert.deepEqual(cleanBlueprint(shared), withoutId(rich))
  assert.deepEqual(cleanBlueprint(cleanBlueprint(shared)), withoutId(rich))
  const loose = cleanBlueprint({ ...one, displayName: '  Name  ', rackColor: { r: -1, g: 2, b: 0.5, a: 1 } })
  assert.equal(loose.displayName, 'Name')
  assert.deepEqual(loose.rackColor, { r: 0, g: 1, b: 0.5, a: 1 })
})

test('cleanBlueprint says what is wrong with a blueprint', () => {
  const server = { kind: KINDS.server, prefabID: 0, positionIndex: 0, sizeInU: 3, label: null, hasHBA: false, hbaPrefabID: 0, diskSlots: null }
  const empty = { displayName: 'Empty', price: 0, hasCustomColor: false, rackColor: { r: 0, g: 0, b: 0, a: 0 }, devices: [], sfps: [], cables: [] }
  const withDevices = (...devices) => ({ ...empty, devices })
  const cable = { ...one.cables[0], deviceIndexA: 0, deviceIndexB: 0 }
  assert.deepEqual(cleanBlueprint(empty), empty)
  assert.deepEqual(cleanBlueprint(withDevices(server, { ...server, positionIndex: 3, sizeInU: RACK_POSITIONS - 3 })).devices.length, 2)
  const refused = [
    [null, /The blueprint is missing/],
    [[], /The blueprint is missing/],
    [{ ...empty, displayName: ' ' }, /name must be 1 to 60 characters/],
    [{ ...empty, displayName: 'x'.repeat(61) }, /name must be 1 to 60 characters/],
    [{ ...empty, price: 100_000_001 }, /The price must be a whole number/],
    [{ ...empty, price: 1.5 }, /The price must be a whole number/],
    [{ ...empty, hasCustomColor: 1 }, /hasCustomColor must be true or false/],
    [{ ...empty, rackColor: { r: 0, g: 0, b: 0 } }, /The rack colour a must be a number/],
    [{ ...empty, rackColor: { r: 0, g: 0, b: 0, a: Infinity } }, /The rack colour a must be a number/],
    [{ ...empty, sfps: undefined }, /The SFPs must be a list/],
    [withDevices(server, { ...server, positionIndex: 2 }), /Device 2 overlaps device 1/],
    [withDevices({ ...server, positionIndex: 45 }), /Device 1 does not fit in the rack/],
    [withDevices({ ...server, positionIndex: 47 }), /Device 1 positionIndex must be a whole number from 0 to 46/],
    [withDevices({ ...server, sizeInU: 0 }), /Device 1 sizeInU must be a whole number from 1 to 47/],
    [withDevices({ ...server, kind: 7 }), /Device 1 is of a kind the game does not have/],
    [withDevices({ ...server, kind: '0' }), /Device 1 is of a kind the game does not have/],
    [withDevices({ ...server, label: 'x'.repeat(61) }), /Device 1 label must be text of at most 60 characters/],
    [withDevices({ ...server, diskSlots: new Array(15).fill(-1) }), /Device 1 must have 16 disk slots or none/],
    [withDevices({ ...server, diskSlots: new Array(16).fill(101) }), /Device 1 disk slot must be a whole number from -1 to 100/],
    [withDevices(...Array.from({ length: 48 }, (_, k) => ({ ...server, positionIndex: k, sizeInU: 1 }))), /The devices must be a list of at most 47/],
    [{ ...empty, sfps: [{ deviceIndex: 0, portLocalPos: { x: 0, y: 0, z: 0 }, sfpType: 0 }] }, /SFP 1 points at a device the blueprint does not have/],
    [{ ...withDevices(server), sfps: [{ deviceIndex: 0, portLocalPos: { x: 0, y: NaN, z: 0 }, sfpType: 0 }] }, /SFP 1 port position y must be a number/],
    [{ ...withDevices(server), sfps: new Array(401).fill({ deviceIndex: 0, portLocalPos: { x: 0, y: 0, z: 0 }, sfpType: 0 }) }, /The SFPs must be a list of at most 400/],
    [{ ...withDevices(server), cables: [{ ...cable, deviceIndexB: 1 }] }, /Cable 1 end B points at a device the blueprint does not have/],
    [{ ...withDevices(server), cables: [{ ...cable, portLocalPosA: { x: 1e39, y: 0, z: 0 } }] }, /Cable 1 port position A x must be a number/],
    [{ ...withDevices(server), cables: [{ ...cable, waypointRackLocalPos: new Array(65).fill({ x: 0, y: 0, z: 0 }) }] }, /Cable 1 waypoints must be a list of at most 64/],
    [{ ...withDevices(server), cables: new Array(401).fill(cable) }, /The cables must be a list of at most 400/],
  ]
  for (const [raw, message] of refused) assert.throws(() => cleanBlueprint(raw), message)
})

test('another reader of the format sees the added blueprints', { skip: !fs.existsSync(otherReader) && 'DATACENTER_MCP_DIR does not point at a datacenter-mcp checkout' }, async () => {
  const { parse } = await import(pathToFileURL(otherReader))
  for (const [bytes, before] of [[baseSave, []], [sampleSave, [one, two]]]) {
    const { output, reports } = edited(bytes, (model) => addBlueprint(model, one), (model) => addBlueprint(model, rich))
    const seen = parse(Buffer.from(output))
    assert.deepEqual(seen.plain(seen.root.values.rackTemplates, 12), [...before, { ...one, templateId: reports[0].templateId }, rich])
  }
})
