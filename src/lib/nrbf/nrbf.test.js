// Run with: node --test src/lib/nrbf src/components/save-editor
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import {
  read, write, root, classOf, has, get, set, setString, items, listItems, dictEntries, values, setValues,
  setPrimitiveArray, objectsOf, objectsByClass, plain,
} from './nrbf.js'

const baseSave = new Uint8Array(fs.readFileSync(new URL('./fixtures/base-pre-1.2.save', import.meta.url)))
// The game's own saves, when this machine has them. They are only ever read.
const savesDir = process.env.DATACENTER_SAVES ?? path.join(os.homedir(), 'AppData', 'LocalLow', 'Waseku', 'Data Center', 'saves')

// ---- A small stream written by hand, holding every record kind the reader knows ----

const int32 = (value) => { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setInt32(0, value, true); return [...bytes] }
const int64 = (value) => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigInt64(0, value, true); return [...bytes] }
const text = (value) => { const bytes = new TextEncoder().encode(value); return [bytes.length, ...bytes] }
const LIST = 'System.Collections.Generic.List`1[[System.Int32, mscorlib]]'
const NEGATIVE_NAN = [0x00, 0x00, 0xc0, 0xff]

const handBuilt = new Uint8Array([
  0, ...int32(1), ...int32(-1), ...int32(1), ...int32(0), // header
  12, ...int32(2), ...text('Lib'), // library
  5, ...int32(1), ...text('Root'), ...int32(12), // class with members and types
  ...['flag', 'count', 'ratio', 'big', 'name', 'other', 'nums', 'things', 'texts', 'list', 'nothing', 'again'].flatMap(text),
  0, 0, 0, 0, 1, 4, 7, 5, 6, 3, 2, 1, // member kinds
  1, 8, 11, 9, ...text('Child'), ...int32(2), 8, ...text(LIST), // their details
  ...int32(2), // the class's library
  1, ...int32(-5), ...NEGATIVE_NAN, ...int64(2n ** 40n),
  6, ...int32(3), ...text('héllo'), // string
  9, ...int32(4), 9, ...int32(5), 9, ...int32(6), 9, ...int32(7), 9, ...int32(8), // references
  10, // null
  9, ...int32(3), // the same string again
  5, ...int32(4), ...text('Child'), ...int32(1), ...text('value'), 0, 8, ...int32(2), ...int32(7),
  15, ...int32(5), ...int32(3), 8, ...int32(1), ...int32(2), ...int32(3), // array of primitives
  16, ...int32(6), ...int32(260), // array of objects
  1, ...int32(9), ...int32(4), ...int32(8), // class by id
  8, 8, ...int32(42), // boxed primitive
  9, ...int32(3), 10, 14, ...int32(256), // reference, null, wide run of nulls
  17, ...int32(7), ...int32(4), 6, ...int32(10), ...text('a'), 9, ...int32(10), 13, 2, // array of strings, short run of nulls
  4, ...int32(8), ...text(LIST), ...int32(3), ...text('_items'), ...text('_size'), ...text('_version'), // system class
  7, 0, 0, 8, 8, 8, 9, ...int32(11), ...int32(2), ...int32(5),
  15, ...int32(11), ...int32(4), 8, ...int32(10), ...int32(20), ...int32(0), ...int32(0),
  7, ...int32(12), 0, ...int32(1), ...int32(2), 4, ...text('Child'), ...int32(2), // general array, of a class
  1, ...int32(13), ...int32(4), ...int32(1), 10,
  11, // end
])

test('a hand-built stream with every record kind reads and writes back unchanged', () => {
  const model = read(handBuilt)
  assert.deepEqual(write(model), handBuilt)
  const top = root(model)
  assert.equal(classOf(top), 'Root')
  assert.equal(get(model, top, 'flag'), true)
  assert.equal(get(model, top, 'count'), -5)
  assert.ok(Number.isNaN(get(model, top, 'ratio')))
  assert.equal(get(model, top, 'big'), 2n ** 40n)
  assert.equal(get(model, top, 'name'), 'héllo')
  assert.equal(get(model, top, 'again'), 'héllo')
  assert.equal(get(model, top, 'nothing'), null)
  assert.equal(get(model, get(model, top, 'other'), 'value'), 7)
  assert.deepEqual(values(get(model, top, 'nums')), [1, 2, 3])
  const things = items(model, get(model, top, 'things'))
  assert.equal(things.length, 260)
  assert.equal(classOf(things[0]), 'Child')
  assert.deepEqual(things.slice(1, 5), [42, 'héllo', null, null])
  assert.deepEqual(items(model, get(model, top, 'texts')), ['a', 'a', null, null])
  assert.deepEqual(listItems(model, get(model, top, 'list')), [10, 20])
  // Object 13 sits in an array nothing refers to, so the root does not reach it.
  assert.deepEqual(objectsOf(model, 'Child').map((child) => child.id), [4, 9])
  assert.deepEqual(plain(model, top).list, [10, 20])
})

test('set checks the stored type and names a missing member', () => {
  const model = read(handBuilt), top = root(model)
  set(top, 'count', 12)
  set(top, 'flag', false)
  set(top, 'ratio', 0.1)
  set(top, 'big', 5)
  assert.equal(get(model, top, 'ratio'), Math.fround(0.1))
  assert.equal(get(model, top, 'big'), 5n)
  assert.throws(() => set(top, 'count', 2 ** 31), /Root\.count must be a whole number/)
  assert.throws(() => set(top, 'count', 1.5), /whole number/)
  assert.throws(() => set(top, 'flag', 1), /true or false/)
  assert.throws(() => set(top, 'ratio', NaN), /finite/)
  assert.throws(() => set(top, 'ratio', 1e39), /finite/)
  assert.throws(() => set(top, 'name', 'x'), /not a plain value/)
  assert.throws(() => set(top, 'missing', 1), /Root has no member "missing"/)
  assert.throws(() => get(model, top, 'missing'), /Root has no member "missing"/)
  assert.equal(has(top, 'missing'), false)
  const again = read(write(model))
  assert.equal(get(again, root(again), 'count'), 12)
  assert.equal(get(again, root(again), 'flag'), false)
})

test('setString changes one member and leaves the others that share the string', () => {
  const viaReference = read(handBuilt)
  setString(viaReference, root(viaReference), 'again', 'changed')
  let after = read(write(viaReference))
  assert.equal(get(after, root(after), 'again'), 'changed')
  assert.equal(get(after, root(after), 'name'), 'héllo')

  const atTheStoredString = read(handBuilt)
  setString(atTheStoredString, root(atTheStoredString), 'name', 'changed')
  after = read(write(atTheStoredString))
  assert.equal(get(after, root(after), 'name'), 'changed')
  assert.equal(get(after, root(after), 'again'), 'héllo')
  assert.equal(items(after, get(after, root(after), 'things'))[2], 'héllo')

  const fromNull = read(handBuilt)
  setString(fromNull, root(fromNull), 'nothing', 'now text')
  after = read(write(fromNull))
  assert.equal(get(after, root(after), 'nothing'), 'now text')
  assert.throws(() => setString(fromNull, root(fromNull), 'count', 'x'), /not text/)
  assert.throws(() => setString(fromNull, root(fromNull), 'other', 'x'), /not text|does not hold text/)
})

test('arrays of primitives can be rewritten, resized and created', () => {
  const model = read(handBuilt), top = root(model)
  setValues(get(model, top, 'nums'), [9, 8, 7, 6, 5])
  assert.throws(() => setValues(get(model, top, 'nums'), [1.5]), /whole number/)
  setPrimitiveArray(model, top, 'nothing', 8, [4, 5])
  const after = read(write(model))
  assert.deepEqual(values(get(after, root(after), 'nums')), [9, 8, 7, 6, 5])
  assert.deepEqual(values(get(after, root(after), 'nothing')), [4, 5])
})

// ---- The save shipped with the site ----

test('base.save round-trips byte for byte', () => {
  const model = read(baseSave)
  assert.deepEqual(write(model), baseSave)
  assert.equal(classOf(root(model)), 'SaveData')
  assert.equal(get(model, get(model, root(model), 'playerData'), 'coins'), 20000)
  const unlocks = dictEntries(model, get(model, root(model), 'shopItemUnlockStates'))
  assert.equal(unlocks.length, 29)
  assert.ok(unlocks.every((entry) => entry.value === false))
  assert.ok(objectsByClass(model).has('PlayerData'))
})

test('a text that starts with U+FEFF keeps it and is written back byte for byte', () => {
  const model = read(baseSave)
  setString(model, root(model), 'nameOfSave', '\uFEFFBase')
  const bytes = write(model), again = read(bytes)
  assert.equal(get(again, root(again), 'nameOfSave'), '\uFEFFBase')
  assert.deepEqual(write(again), bytes)
})

test('plain refuses a save whose objects are shared so often that walking them would not end', () => {
  const model = read(baseSave), top = root(model)
  const meta = { name: 'Pair', sys: true, lib: null, members: [{ name: 'a', kind: 2, detail: null }, { name: 'b', kind: 2, detail: null }] }
  let chain = { t: 'obj', id: ++model.lastId, meta, vals: [{ t: 'null' }, { t: 'null' }] }
  // Each object holds the next one twice, so 40 of them are 2 to the power 40 values to a walk that follows both.
  for (let level = 0; level < 40; level++) chain = { t: 'obj', id: ++model.lastId, meta, vals: [chain, chain] }
  top.vals[top.meta.members.findIndex((member) => member.name === 'modItemData')] = chain
  const start = performance.now()
  assert.throws(() => plain(model, top), /too many linked values/)
  assert.ok(performance.now() - start < 5000, 'took too long')
  assert.equal(plain(read(baseSave), root(read(baseSave))).nameOfSave, 'Base')
})

test('an ArrayBuffer is accepted as well as bytes', () => {
  const copy = baseSave.slice()
  assert.deepEqual(write(read(copy.buffer)), baseSave)
})

// ---- Input that is not a save ----

const readable = /Not a readable save: /
const quickly = (work) => { const start = performance.now(); work(); assert.ok(performance.now() - start < 5000, 'took too long') }

test('truncated input throws', () => quickly(() => {
  for (let length = 0; length < baseSave.length; length += length < 300 ? 1 : 37) {
    assert.throws(() => read(baseSave.subarray(0, length)), readable, `cut at ${length}`)
  }
}))

test('garbage throws', () => quickly(() => {
  let seed = 12345
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >>> 16 & 0xff }
  const noise = Uint8Array.from({ length: 50_000 }, random)
  const inputs = [new Uint8Array(0), noise, noise.map((byte, k) => (k === 0 ? 0 : byte)), new Uint8Array(4096), new Uint8Array(4096).fill(0xff),
    new TextEncoder().encode('{"version":7,"nameOfSave":"Base"}'), Uint8Array.from([...baseSave, 0])]
  for (const input of inputs) assert.throws(() => read(input), readable)
  // A length of two thousand million items must be refused, not allocated.
  assert.throws(() => read(Uint8Array.from([0, ...int32(1), ...int32(-1), ...int32(1), ...int32(0), 15, ...int32(1), ...int32(0x7fffffff), 8])), readable)
}))

test('a corrupted save either reads or throws a clear Error, and never hangs', () => quickly(() => {
  let seed = 99
  const random = (below) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % below }
  for (let round = 0; round < 400; round++) {
    const damaged = baseSave.slice()
    for (let k = 0; k <= round % 3; k++) damaged[random(damaged.length)] = random(256)
    try { write(read(damaged)) } catch (error) { assert.match(error.message, readable) }
  }
}))

// ---- The game's own saves ----

test('every save in the saves folder round-trips byte for byte', { skip: !fs.existsSync(savesDir) && 'no saves folder on this machine' }, () => {
  const files = fs.readdirSync(savesDir).filter((file) => file.toLowerCase().endsWith('.save'))
  for (const file of files) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(savesDir, file)))
    assert.ok(Buffer.compare(write(read(bytes)), bytes) === 0, `${file} came back different`)
  }
  console.log(`      ${files.length} saves round-trip`)
})
