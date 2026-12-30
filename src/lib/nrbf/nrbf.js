// Reads and writes the game's save format, a .NET BinaryFormatter stream (MS-NRBF), in the browser.
// read() keeps the stream as its records, so write() gives an unedited save back byte for byte. Nothing in a file is
// executed or instantiated, and every length is checked against the file before it is used.
//
// The model is { header, records, byId, lastId }:
//   records  the top-level records in stored order, the last one being { t: 'end' }
//   byId     object id -> record, for every record that has an id
//   lastId   the highest id in use, so that new records get fresh ones. A struct stored inside its owner has a
//            negative id from the same counter, and no save uses one number with both signs, so the sign is left out
// Records, by their kind t:
//   obj    { id, meta: { name, sys, lib, members: [{ name, kind, detail }] }, vals }
//          a class instance. vals[k] is a plain value where member k is a primitive, otherwise a record, or SKIPPED
//          where a run of nulls stored before it covers it
//   str    { id, v }                      a string, stored where it is first used
//   ref    { id }                         a reference to an object, array or string stored elsewhere
//   null   {}                             one null
//   nulls  { n, wide }                    a run of n nulls kept as the one record it was
//   parr   { id, pt, raw }                an array of primitives, kept as its bytes
//   oarr   { id, n, strings, items }      an array of objects or of strings
//   barr   { id, shape, lens, lows, kind, detail, items | prims }   any other array; Lists of classes use it
//   typed  { pt, v }                      a boxed primitive
//   end    {}                             the end of the stream
// Any record may carry libs, the library records stored right before it.
//
// Edit through the functions below rather than by changing records, so that types and shared strings stay right.

export const SKIPPED = Symbol('covered by a run of nulls')

// A NaN keeps the bits it was stored with: JavaScript would write every NaN back as the same one.
class NaNBits { constructor(bits) { this.bits = bits } }

// Primitive type -> [size in bytes, DataView accessor]. 1 Boolean, 2 Byte, 6 Double, 7 Int16, 8 Int32, 9 Int64,
// 10 SByte, 11 Single, 12 TimeSpan, 13 DateTime, 14 UInt16, 15 UInt32, 16 UInt64.
const FIXED = {
  1: [1, 'Uint8'], 2: [1, 'Uint8'], 6: [8, 'Float64'], 7: [2, 'Int16'], 8: [4, 'Int32'], 9: [8, 'BigInt64'],
  10: [1, 'Int8'], 11: [4, 'Float32'], 12: [8, 'BigInt64'], 13: [8, 'BigInt64'], 14: [2, 'Uint16'], 15: [4, 'Uint32'],
  16: [8, 'BigUint64'],
}
const NAN_BITS = { 6: 'BigUint64', 11: 'Uint32' }
const INTEGER_RANGE = { 2: [0, 255], 7: [-32768, 32767], 8: [-2147483648, 2147483647], 10: [-128, 127], 14: [0, 65535], 15: [0, 4294967295] }
const CHAR = 3, DECIMAL = 5, NULL = 17, STRING = 18
const MAX_DEPTH = 100
const MAX_ITEMS = 5_000_000
// plain() follows an object again each time it is reached, so a save built to share objects many times over
// could keep it busy for ever. Real saves stay far below this.
const MAX_PLAIN_VALUES = 2_000_000

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function readFixed(view, at, type) {
  const value = view[`get${FIXED[type][1]}`](at, true)
  if (type === 1) return value === 1
  return NAN_BITS[type] && Number.isNaN(value) ? new NaNBits(view[`get${NAN_BITS[type]}`](at, true)) : value
}

function writeFixed(view, at, type, value) {
  if (value instanceof NaNBits) view[`set${NAN_BITS[type]}`](at, value.bits, true)
  else view[`set${FIXED[type][1]}`](at, type === 1 ? Number(value) : value, true)
}

// Parses a save. Throws an Error on anything that is not a complete, well-formed stream.
export function read(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const view = viewOf(bytes)
  // ignoreBOM: without it a text that starts with U+FEFF would lose that character and be written back shorter.
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let p = 0, depth = 0, lastId = 0
  const byId = new Map(), metas = new Map()
  const fail = (why) => { throw new Error(`Not a readable save: ${why} at byte ${p}`) }
  const need = (n) => { if (!(n >= 0) || p + n > bytes.length) fail('the file ends early') }
  const u8 = () => { need(1); return bytes[p++] }
  const i32 = () => { need(4); p += 4; return view.getInt32(p - 4, true) }
  const id = () => { const value = i32(); if (Math.abs(value) > lastId) lastId = Math.abs(value); return value }
  const count = (what) => { const n = i32(); if (n < 0) fail(`${what} is negative`); return n }
  const text = (length) => {
    need(length)
    p += length
    try { return decoder.decode(bytes.subarray(p - length, p)) } catch { return fail('text is not valid UTF-8') }
  }
  const str = () => {
    let length = 0
    for (let shift = 0; shift < 35; shift += 7) {
      const byte = u8()
      // .NET writes the shortest form; anything else could not be written back as it was.
      if (byte === 0 && shift > 0) fail('a text length is not in its shortest form')
      length += (byte & 0x7f) * 2 ** shift
      if (!(byte & 0x80)) return text(length)
    }
    return fail('a text length is too long')
  }

  function primitive(type) {
    if (FIXED[type]) {
      need(FIXED[type][0])
      p += FIXED[type][0]
      const value = readFixed(view, p - FIXED[type][0], type)
      if (type === 1 && bytes[p - 1] > 1) fail('a true/false value is neither')
      return value
    }
    if (type === DECIMAL || type === STRING) return str()
    if (type === NULL) return null
    if (type === CHAR) { const lead = u8(); p--; return text(lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4) }
    return fail(`unknown primitive type ${type}`)
  }

  // Extra type information that follows a member or element kind.
  function typeDetail(kind) {
    if (kind === 0 || kind === 7) return u8()
    if (kind === 3) return str()
    if (kind === 4) return { name: str(), lib: i32() }
    if (kind > 7) fail(`unknown member type ${kind}`)
    return null
  }

  // Values that fill `total` places; a run of nulls fills several with one record.
  function elements(total) {
    const items = []
    for (let filled = 0; filled < total;) {
      const item = record()
      if (item.t === 'end') fail('the stream ends inside an array')
      filled += item.t === 'nulls' ? item.n : 1
      if (filled > total) fail('a run of nulls is longer than its array')
      items.push(item)
    }
    return items
  }

  function instance(objectId, meta) {
    const object = { t: 'obj', id: objectId, meta, vals: [] }
    let skip = 0
    for (const [k, member] of meta.members.entries()) {
      if (skip > 0) { skip--; object.vals.push(SKIPPED); continue }
      const value = member.kind === 0 ? primitive(member.detail) : record()
      if (member.kind !== 0 && value.t === 'end') fail('the stream ends inside an object')
      if (member.kind !== 0 && value.t === 'nulls') {
        if (value.n > meta.members.length - k) fail('a run of nulls is longer than its object')
        skip = value.n - 1
      }
      object.vals.push(value)
    }
    return object
  }

  function classRecord(type) {
    const objectId = id(), name = str(), memberCount = count('a member count')
    need(memberCount)
    const names = Array.from({ length: memberCount }, str)
    const members = names.map((member) => ({ name: member, kind: u8() }))
    for (const member of members) member.detail = typeDetail(member.kind)
    const meta = { name, members, sys: type === 4, lib: type === 5 ? i32() : null }
    metas.set(objectId, meta)
    return instance(objectId, meta)
  }

  function binaryArray() {
    const array = { t: 'barr', id: id(), shape: u8() }
    const rank = count('an array rank')
    if (rank < 1 || rank > 32) fail(`array rank ${rank}`)
    array.lens = Array.from({ length: rank }, () => count('an array length'))
    array.lows = array.shape >= 3 ? Array.from({ length: rank }, i32) : null
    array.kind = u8()
    array.detail = typeDetail(array.kind)
    const total = array.lens.reduce((a, b) => a * b, 1)
    if (total > Number.MAX_SAFE_INTEGER) fail('an array is too large')
    if (array.kind !== 0) array.items = elements(total)
    else {
      need(total * (FIXED[array.detail]?.[0] ?? 1))
      array.prims = Array.from({ length: total }, () => primitive(array.detail))
    }
    return array
  }

  function primitiveArray() {
    const array = { t: 'parr', id: id() }
    const length = count('an array length')
    array.pt = u8()
    if (!FIXED[array.pt]) fail(`an array of primitive type ${array.pt}`)
    const size = length * FIXED[array.pt][0]
    need(size)
    array.raw = new Uint8Array(bytes.subarray(p, p + size))
    p += size
    return array
  }

  function oneRecord(type) {
    switch (type) {
      case 1: { const objectId = id(), meta = metas.get(i32()); return meta ? instance(objectId, meta) : fail('an object refers to a class that was not declared') }
      case 4: case 5: return classRecord(type)
      case 6: return { t: 'str', id: id(), v: str() }
      case 7: return binaryArray()
      case 8: { const pt = u8(); return { t: 'typed', pt, v: primitive(pt) } }
      case 9: return { t: 'ref', id: i32() }
      case 10: return { t: 'null' }
      case 11: return { t: 'end' }
      case 13: case 14: { const n = type === 13 ? u8() : i32(); return n < 1 ? fail('an empty run of nulls') : { t: 'nulls', n, wide: type === 14 } }
      case 15: return primitiveArray()
      case 16: case 17: { const arrayId = id(), n = count('an array length'); return { t: 'oarr', id: arrayId, n, strings: type === 17, items: elements(n) } }
      default: return fail(`unsupported record type ${type}`)
    }
  }

  function record() {
    if (++depth > MAX_DEPTH) fail('nesting too deep')
    const libs = []
    let type = u8()
    for (; type === 12; type = u8()) libs.push({ id: id(), name: str() })
    const found = oneRecord(type)
    if (libs.length) found.libs = libs
    if (found.id !== undefined && found.t !== 'ref') {
      if (byId.has(found.id)) fail(`object id ${found.id} is used twice`)
      byId.set(found.id, found)
    }
    depth--
    return found
  }

  if (u8() !== 0) fail('no BinaryFormatter header')
  const header = { rootId: i32(), headerId: i32(), major: i32(), minor: i32() }
  const records = []
  do records.push(record()); while (records.at(-1).t !== 'end')
  if (p !== bytes.length) fail('there is data after the end of the save')
  if (byId.get(header.rootId)?.t !== 'obj') fail('there is no root object')
  return { header, records, byId, lastId }
}

// Serialises a model. An unedited model gives the bytes it was read from.
export function write(model) {
  let out = new Uint8Array(1 << 16), view = viewOf(out), n = 0
  const encoder = new TextEncoder()
  const room = (size) => {
    if (n + size <= out.length) return
    const grown = new Uint8Array(Math.max(out.length * 2, n + size))
    grown.set(out)
    out = grown
    view = viewOf(out)
  }
  const u8 = (value) => { room(1); out[n++] = value }
  const i32 = (value) => { room(4); view.setInt32(n, value, true); n += 4 }
  const raw = (bytes) => { room(bytes.length); out.set(bytes, n); n += bytes.length }
  const str = (value) => {
    const bytes = encoder.encode(value)
    let length = bytes.length
    do { const low = length & 0x7f; length >>>= 7; u8(length ? low | 0x80 : low) } while (length)
    raw(bytes)
  }
  const primitive = (type, value) => {
    if (FIXED[type]) { room(8); writeFixed(view, n, type, value); n += FIXED[type][0] } else if (type === DECIMAL || type === STRING) str(value)
    else if (type === CHAR) raw(encoder.encode(value))
  }
  const typeDetail = (kind, detail) => {
    if (kind === 0 || kind === 7) u8(detail)
    else if (kind === 3) str(detail)
    else if (kind === 4) { str(detail.name); i32(detail.lib) }
  }

  // A class is declared by the first object of it in the stream; later ones point at that object.
  const declaredBy = new Map()
  function object(found) {
    const { meta } = found
    if (declaredBy.has(meta)) { u8(1); i32(found.id); i32(declaredBy.get(meta)) } else {
      declaredBy.set(meta, found.id)
      u8(meta.sys ? 4 : 5); i32(found.id); str(meta.name); i32(meta.members.length)
      for (const member of meta.members) str(member.name)
      for (const member of meta.members) u8(member.kind)
      for (const member of meta.members) typeDetail(member.kind, member.detail)
      if (!meta.sys) i32(meta.lib)
    }
    meta.members.forEach((member, k) => {
      if (found.vals[k] === SKIPPED) return
      if (member.kind === 0) primitive(member.detail, found.vals[k]); else record(found.vals[k])
    })
  }

  function record(found) {
    for (const lib of found.libs ?? []) { u8(12); i32(lib.id); str(lib.name) }
    switch (found.t) {
      case 'obj': object(found); break
      case 'str': u8(6); i32(found.id); str(found.v); break
      case 'barr':
        u8(7); i32(found.id); u8(found.shape); i32(found.lens.length); found.lens.forEach(i32); found.lows?.forEach(i32)
        u8(found.kind); typeDetail(found.kind, found.detail)
        if (found.prims) found.prims.forEach((value) => primitive(found.detail, value)); else found.items.forEach(record)
        break
      case 'typed': u8(8); u8(found.pt); primitive(found.pt, found.v); break
      case 'ref': u8(9); i32(found.id); break
      case 'null': u8(10); break
      case 'end': u8(11); break
      case 'nulls': if (found.wide) { u8(14); i32(found.n) } else { u8(13); u8(found.n) } break
      case 'parr': u8(15); i32(found.id); i32(found.raw.length / FIXED[found.pt][0]); u8(found.pt); raw(found.raw); break
      case 'oarr': u8(found.strings ? 17 : 16); i32(found.id); i32(found.n); found.items.forEach(record); break
      default: throw new Error(`Cannot write a record of kind ${found.t}`)
    }
  }

  u8(0); i32(model.header.rootId); i32(model.header.headerId); i32(model.header.major); i32(model.header.minor)
  model.records.forEach(record)
  return out.slice(0, n)
}

// ---- Access ----

export const root = (model) => model.byId.get(model.header.rootId)
export const classOf = (record) => (record?.t === 'obj' ? record.meta.name : null)
const LIST = 'System.Collections.Generic.List`1'
export const isList = (record) => classOf(record)?.startsWith(LIST) ?? false
export const isDictionary = (record) => classOf(record)?.startsWith('System.Collections.Generic.Dictionary`2') ?? false
export const has = (object, name) => object.meta.members.some((member) => member.name === name)

function memberIndex(object, name) {
  const k = object.meta.members.findIndex((member) => member.name === name)
  if (k < 0) throw new Error(`${object.meta.name} has no member "${name}"`)
  return k
}

// What a stored value stands for: null, a string, a primitive, or the object or array record it points at.
function resolve(model, value) {
  if (value === SKIPPED || value.t === 'null' || value.t === 'nulls') return null
  if (value.t === 'ref') {
    const target = model.byId.get(value.id)
    if (!target) throw new Error(`The save refers to object ${value.id}, which it does not hold`)
    return resolve(model, target)
  }
  if (value.t === 'str') return value.v
  if (value.t === 'typed') return plainNumber(value.v)
  return value
}
const plainNumber = (value) => (value instanceof NaNBits ? NaN : value)

// A member's value: a primitive, a string, null, or the object or array record it holds or refers to.
export function get(model, object, name) {
  const k = memberIndex(object, name)
  return object.meta.members[k].kind === 0 ? plainNumber(object.vals[k]) : resolve(model, object.vals[k])
}

function checked(type, value, what) {
  const wrong = (expected) => { throw new Error(`${what} must be ${expected}, not ${String(value)}`) }
  if (type === 1) return typeof value === 'boolean' ? value : wrong('true or false')
  if (INTEGER_RANGE[type]) {
    const [low, high] = INTEGER_RANGE[type]
    return Number.isInteger(value) && value >= low && value <= high ? value : wrong(`a whole number from ${low} to ${high}`)
  }
  if (type === 11 || type === 6) {
    const stored = type === 11 ? Math.fround(value) : value
    return typeof value === 'number' && Number.isFinite(stored) ? stored : wrong('a finite number')
  }
  if (FIXED[type]) {
    const big = typeof value === 'bigint' ? value : Number.isSafeInteger(value) ? BigInt(value) : wrong('a whole number')
    const fits = type === 16 ? BigInt.asUintN(64, big) === big : BigInt.asIntN(64, big) === big
    return fits ? big : wrong('a 64-bit whole number')
  }
  return wrong('a value this editor can store')
}

// Sets a primitive member. The value must fit the member's stored type; a float32 member stores Math.fround(value).
export function set(object, name, value) {
  const k = memberIndex(object, name), member = object.meta.members[k]
  if (member.kind !== 0) throw new Error(`${object.meta.name}.${name} is not a plain value`)
  object.vals[k] = checked(member.detail, value, `${object.meta.name}.${name}`)
}

// An array record's elements: numbers and true/false for arrays of primitives, otherwise what each place stands for
// (see get). `limit` stops early, which is how a List leaves out its spare capacity.
export function items(model, array, limit = Infinity) {
  if (array?.t === 'parr' || array?.prims) return values(array).slice(0, limit)
  if (!array?.items) throw new Error('Not an array')
  const total = array.t === 'oarr' ? array.n : array.lens.reduce((a, b) => a * b, 1)
  const wanted = Math.min(total, limit)
  if (wanted > MAX_ITEMS) throw new Error(`An array of ${wanted} items is too large to read`)
  const out = []
  for (const item of array.items) {
    if (out.length >= wanted) break
    if (item.t === 'nulls') for (let k = 0; k < item.n && out.length < wanted; k++) out.push(null)
    else out.push(resolve(model, item))
  }
  return out
}

// The items of a List object, without its spare capacity.
export function listItems(model, list) {
  if (!isList(list)) throw new Error(`${classOf(list) ?? 'This value'} is not a List`)
  const array = get(model, list, '_items'), size = get(model, list, '_size')
  return array === null ? [] : items(model, array, size)
}

// The entries of a Dictionary object as { key, value, pair }. To change a primitive value: set(pair, 'value', v).
export function dictEntries(model, dictionary) {
  if (!isDictionary(dictionary)) throw new Error(`${classOf(dictionary) ?? 'This value'} is not a Dictionary`)
  // An empty Dictionary is stored without its entries member.
  if (!has(dictionary, 'KeyValuePairs')) return []
  const pairs = get(model, dictionary, 'KeyValuePairs')
  return pairs === null ? [] : items(model, pairs).map((pair) => ({ key: get(model, pair, 'key'), value: get(model, pair, 'value'), pair }))
}

// The elements of an array of primitives.
export function values(array) {
  if (array?.prims) return array.prims.map(plainNumber)
  if (array?.t !== 'parr') throw new Error('Not an array of primitives')
  const size = FIXED[array.pt][0], view = viewOf(array.raw)
  return Array.from({ length: array.raw.length / size }, (_, k) => plainNumber(readFixed(view, k * size, array.pt)))
}

// Replaces the elements of an array of primitives (records of kind parr). A different count resizes the array.
export function setValues(array, list) {
  if (array?.t !== 'parr') throw new Error('Not an array of primitives')
  const size = FIXED[array.pt][0], rawBytes = new Uint8Array(list.length * size), view = viewOf(rawBytes)
  list.forEach((value, k) => writeFixed(view, k * size, array.pt, checked(array.pt, value, `Array item ${k}`)))
  array.raw = rawBytes
}

// sign is -1 for a struct stored inside its owner.
function addRecord(model, record, sign = 1) {
  record.id = sign * ++model.lastId
  model.byId.set(record.id, record)
  return record
}

// Gives a null member an array of primitives (type as in FIXED, 8 being Int32), or replaces the one it has.
export function setPrimitiveArray(model, object, name, type, list) {
  const current = get(model, object, name)
  if (current !== null) return setValues(current, list)
  if (!FIXED[type]) throw new Error(`Primitive type ${type} cannot be stored in an array`)
  const k = memberIndex(object, name), array = { t: 'parr', pt: type, raw: new Uint8Array(0) }
  setValues(array, list)
  splitNullRun(object, k)
  object.vals[k] = addRecord(model, array)
}

// A run of nulls covering several members is stored as one record; give each member its own before changing one.
function splitNullRun(object, k) {
  let start = k
  while (object.vals[start] === SKIPPED) start--
  const run = object.vals[start]
  if (run.t !== 'nulls') return
  for (let j = 0; j < run.n; j++) object.vals[start + j] = { t: 'null' }
  if (run.libs) object.vals[start].libs = run.libs
}

// Every place in the model that holds a record, as [holder array, index], in stored order.
function* slots(holder) {
  for (let k = 0; k < holder.length; k++) {
    const value = holder[k]
    if (value === null || typeof value !== 'object' || !value.t) continue
    yield [holder, k]
    if (value.t === 'obj') yield* slots(value.vals)
    else if (value.items) yield* slots(value.items)
  }
}

// The places that refer to the record with this id, as [holder array, index], in stored order.
function* refsTo(model, id) {
  for (const slot of slots(model.records)) if (slot[0][slot[1]].t === 'ref' && slot[0][slot[1]].id === id) yield slot
}

// Sets a string member, which may be null. Strings are shared: a string is stored once and other members refer to
// it, so only this member is changed, never the text the others see.
export function setString(model, object, name, text) {
  if (typeof text !== 'string') throw new Error(`${object.meta.name}.${name} must be text`)
  const k = memberIndex(object, name), kind = object.meta.members[k].kind
  if (kind !== 1 && kind !== 2) throw new Error(`${object.meta.name}.${name} is not text`)
  splitNullRun(object, k)
  const current = object.vals[k]
  if (current.t !== 'null' && typeof resolve(model, current) !== 'string') throw new Error(`${object.meta.name}.${name} does not hold text`)
  const fresh = { t: 'str', v: text }
  if (current.t === 'str') {
    const [sharer] = refsTo(model, current.id)
    if (!sharer) { current.v = text; return }
    // Other members refer to the string stored here: the first of them takes it over, text unchanged.
    sharer[0][sharer[1]] = current
  }
  if (current.libs) { fresh.libs = current.libs; delete current.libs }
  object.vals[k] = addRecord(model, fresh)
}

// ---- Adding and removing objects ----

// Class name -> the first object of it in stored order, and library id -> name, for the whole stream.
function census(model) {
  const classes = new Map(), libraries = new Map()
  for (const [holder, k] of slots(model.records)) {
    const record = holder[k]
    for (const library of record.libs ?? []) libraries.set(library.id, library.name)
    if (record.t === 'obj' && !classes.has(record.meta.name)) classes.set(record.meta.name, record)
  }
  return { classes, libraries }
}

// Makes an object of a class from plain data, the reverse of plain(): a number or true/false for a primitive,
// text, null, an array for a List or an array, an object by member name for a class or a struct. The class and
// the classes of its members are taken from `donor`, another model that holds an object of each: a class this
// model already declares keeps that declaration, the others are declared as the donor has them, with the
// libraries this model lacks. Objects are stored the way the game's saves have them: each on its own with a
// reference where it is used, a struct inside its owner. The new records go at the end of the stream and the
// object is returned; nothing refers to it until the caller stores it somewhere (see setListItems).
// A value of the wrong type throws. That may leave ids used up, which changes nothing that is written.
export function create(model, donor, className, value) {
  const ours = census(model), theirs = census(donor)
  const libraryIds = new Map([...ours.libraries].map(([id, name]) => [name, id]))
  const metas = new Map(), added = [], libs = []

  const library = (theirId) => {
    if (theirId === null) return null
    const name = theirs.libraries.get(theirId)
    if (name === undefined) throw new Error(`The donor save uses library ${theirId}, which it does not declare`)
    if (!libraryIds.has(name)) {
      libraryIds.set(name, ++model.lastId)
      libs.push({ id: model.lastId, name })
    }
    return libraryIds.get(name)
  }

  const declared = (name) => {
    if (metas.has(name)) return metas.get(name)
    const theirMeta = theirs.classes.get(name)?.meta, ourMeta = ours.classes.get(name)?.meta
    if (!theirMeta) throw new Error(`The donor save holds no object of class ${name}`)
    const meta = ourMeta && ours.libraries.get(ourMeta.lib) === theirs.libraries.get(theirMeta.lib) ? ourMeta : {
      name, sys: theirMeta.sys, lib: library(theirMeta.lib),
      members: theirMeta.members.map((member) => ({ ...member, detail: member.kind === 4 ? { name: member.detail.name, lib: library(member.detail.lib) } : member.detail })),
    }
    metas.set(name, meta)
    return meta
  }

  const store = (record) => { added.push(addRecord(model, record)); return { t: 'ref', id: record.id } }

  // What a member or array element of this type stores for `data`.
  function make(kind, detail, data, what) {
    const wrong = (expected) => { throw new Error(`${what} must be ${expected}`) }
    if (kind === 0) return checked(detail, data, what)
    const name = kind === 3 ? detail : kind === 4 ? detail.name : ''
    const struct = theirs.classes.get(name)?.id < 0
    if (data === null && !struct) return { t: 'null' }
    if (kind === 1) return typeof data === 'string' ? addRecord(model, { t: 'str', v: data }) : wrong('text or null')
    if (kind === 7 && FIXED[detail]) {
      const array = { t: 'parr', pt: detail }
      setValues(array, Array.isArray(data) ? data : wrong('a list of numbers or null'))
      return store(array)
    }
    if (!name) throw new Error(`${what} is of a type this editor cannot make`)
    if (kind === 4 && name.endsWith('[]')) {
      if (!Array.isArray(data)) wrong('a list')
      const element = { name: name.slice(0, -2), lib: detail.lib }
      const items = data.map((item, k) => make(4, element, item, `${what}[${k}]`))
      return store({ t: 'barr', shape: 0, lens: [data.length], lows: null, kind: 4, detail: element, items })
    }
    const list = name.startsWith(LIST)
    if (list ? !Array.isArray(data) : data === null || typeof data !== 'object' || Array.isArray(data)) wrong(list ? 'a list' : 'an object')
    const fields = list ? { _items: data, _size: data.length, _version: data.length } : data
    const object = { t: 'obj', meta: declared(name), vals: [] }
    const stored = struct ? addRecord(model, object, -1) : store(object)
    object.vals = object.meta.members.map((member) => make(member.kind, member.detail, fields[member.name], `${what}.${member.name}`))
    return stored
  }

  const made = make(4, { name: className }, value, className)
  if (made.t !== 'ref') throw new Error(`${className} must be an object of a class, not null or a struct`)
  // The object was stored before its members, so it is the first new record: a new library declared in front of it
  // comes before every record that uses it.
  if (libs.length) added[0].libs = libs
  model.records.splice(-1, 0, ...added)
  return model.byId.get(made.id)
}

// Replaces what a List of objects holds with the given object records of this model, each stored on its own in
// the stream, as create() leaves them. The List's array is written at exactly that length, as .NET has it for a
// List made from a collection. An object left out stays in the stream: see drop.
export function setListItems(model, list, records) {
  if (!isList(list)) throw new Error(`${classOf(list) ?? 'This value'} is not a List`)
  const k = memberIndex(list, '_items'), own = list.vals[k]
  let array = resolve(model, own)
  if (own.t !== 'ref' || array?.t !== 'barr' || !array.items || array.lens.length !== 1 || array.items.some((item) => item.t === 'obj')) {
    throw new Error(`${classOf(list)} is not a List of objects`)
  }
  // Empty Lists of one type share a single empty array, so a shared array is left to the others.
  if ([...refsTo(model, array.id)].length > 1) {
    array = addRecord(model, { ...array })
    delete array.libs
    model.records.splice(-1, 0, array)
    list.vals[k] = { t: 'ref', id: array.id }
  }
  array.lens = [records.length]
  array.items = records.map((record) => ({ t: 'ref', id: record.id }))
  set(list, '_size', records.length)
  set(list, '_version', (get(model, list, '_version') + 1) | 0)
}

// Takes an object that nothing refers to any more out of the stream, with every record only it led to. A record
// that others refer to stays. A library declared in front of a removed record moves to the record after it.
export function drop(model, record) {
  const reach = (from) => {
    const seen = new Set(), stack = [...from]
    while (stack.length) {
      const value = stack.pop()
      if (!value?.t || seen.has(value)) continue
      seen.add(value)
      if (value.t === 'ref') stack.push(model.byId.get(value.id))
      for (const child of value.vals ?? value.items ?? []) stack.push(child)
    }
    return seen
  }
  // The root counts as kept even when the object leads back to it.
  const gone = reach([record]), kept = reach([root(model), ...model.records.filter((top) => !gone.has(top))])
  const removed = new Set(model.records.filter((top) => gone.has(top) && !kept.has(top)))
  // Text is stored where it is first used, so text inside a removed record may be in use elsewhere.
  const shared = [...slots([...removed])].map(([holder, k]) => holder[k]).filter((inner) => kept.has(inner))
  // shortcut: only text is moved out of a removed record. The game never stores a shared object inside another.
  if (shared.some((inner) => inner.t !== 'str')) throw new Error('A record to remove holds an object that others refer to')
  let libs = []
  model.records = model.records.filter((top) => {
    if (!removed.has(top)) {
      if (libs.length) top.libs = [...libs, ...(top.libs ?? [])]
      libs = []
      return true
    }
    for (const [holder, k] of slots([top])) {
      const inner = holder[k]
      if (inner.libs) { libs.push(...inner.libs); delete inner.libs }
      if (inner.id !== undefined && inner.t !== 'ref' && !kept.has(inner)) model.byId.delete(inner.id)
    }
    return false
  })
  // As in setString: the first place that refers to the text takes it over.
  for (const text of shared) { const [[holder, k]] = refsTo(model, text.id); holder[k] = text }
}

// Class name -> the objects of it that the save's root reaches, in stored order. A List's spare capacity is left
// out: for a List of structs it holds default values that are not part of the save's content.
export function objectsByClass(model) {
  const found = new Map(), seen = new Set(), stack = [root(model)]
  while (stack.length) {
    const value = stack.pop()
    if (value === null || typeof value !== 'object' || !value.t || seen.has(value)) continue
    seen.add(value)
    let children
    if (value.t !== 'obj') children = value.items ? items(model, value) : []
    else if (isList(value)) children = listItems(model, value)
    else {
      if (!found.has(value.meta.name)) found.set(value.meta.name, [])
      found.get(value.meta.name).push(value)
      children = value.meta.members.map((member, k) => (member.kind === 0 ? null : resolve(model, value.vals[k])))
    }
    // Last first, so that they come off the stack in stored order.
    for (let k = children.length - 1; k >= 0; k--) stack.push(children[k])
  }
  return found
}

export const objectsOf = (model, className) => objectsByClass(model).get(className) ?? []

// A value as plain data for showing or comparing: references followed, Lists as arrays of their items,
// Dictionaries as objects by key, enums as their number. Throws on a save too tangled to walk (MAX_PLAIN_VALUES).
export function plain(model, value, open = new Set(), budget = { left: MAX_PLAIN_VALUES }) {
  if (value === null || typeof value !== 'object' || !value.t) return value
  if (budget.left-- <= 0) throw new Error('The save holds too many linked values to be checked')
  if (value.t === 'parr' || value.prims) return values(value)
  if (open.has(value)) return '<cycle>'
  open.add(value)
  const inner = (item) => plain(model, item, open, budget)
  let out
  if (value.t !== 'obj') out = items(model, value).map(inner)
  else if (isList(value)) out = listItems(model, value).map(inner)
  else if (isDictionary(value)) out = Object.fromEntries(dictEntries(model, value).map((entry) => [String(entry.key), inner(entry.value)]))
  else if (value.meta.members.length === 1 && value.meta.members[0].name === 'value__') out = get(model, value, 'value__')
  else out = Object.fromEntries(value.meta.members.map((member) => [member.name, inner(get(model, value, member.name))]))
  open.delete(value)
  return out
}
