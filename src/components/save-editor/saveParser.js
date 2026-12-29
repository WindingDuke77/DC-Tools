// Save file parser for Data Center (.save files)
// Format: .NET BinaryFormatter serialization (Unity/C#)
//
// Editable fields:
//   PlayerData  { coins: float, xp: float, reputation: float }
//   SaveData    { wallPrice: float, isWallOpened: int[], saveComplete: bool }
//   shopItemUnlockStates: Dictionary<string, bool> (GUID keys)
//
// Every class record in the file lists its fields by name, so fields are found
// by name. The game adds fields between versions (1.2 put openedWallUIDs in the
// middle of SaveData), which breaks anything that counts bytes instead.

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

// BinaryFormatter record tags, member types and primitive types used below.
const REC_SYSTEM_CLASS = 0x04 // SystemClassWithMembersAndTypes
const REC_CLASS = 0x05        // ClassWithMembersAndTypes
const REC_STRING = 0x06       // BinaryObjectString
const REC_REF = 0x09          // MemberReference
const REC_NULL = 0x0A         // ObjectNull
const REC_NULLS_256 = 0x0D    // ObjectNullMultiple256
const REC_NULLS = 0x0E        // ObjectNullMultiple
const REC_PRIM_ARRAY = 0x0F   // ArraySinglePrimitive
const TYPE_PRIMITIVE = 0
const TYPE_SYSTEM_CLASS = 3
const TYPE_CLASS = 4
const TYPE_PRIM_ARRAY = 7
const PRIM_INT32 = 8
// Byte size of an inline primitive value, by PrimitiveTypeEnumeration.
const PRIM_SIZE = { 1: 1, 2: 1, 6: 8, 7: 2, 8: 4, 9: 8, 10: 1, 11: 4, 12: 8, 13: 8, 14: 2, 15: 4, 16: 8 }

function textView(buf) {
  const chars = []
  for (let i = 0; i < buf.length; i++) chars.push(String.fromCharCode(buf[i]))
  return chars.join('')
}

// .NET BinaryFormatter strings are prefixed with a 7-bit encoded varint length.
function readVarInt(buf, offset) {
  let val = 0, shift = 0
  for (let i = 0; i < 5; i++) {
    const b = buf[offset + i]
    val |= (b & 0x7f) << shift
    if ((b & 0x80) === 0) return { value: val, bytesUsed: i + 1 }
    shift += 7
  }
  return { value: val, bytesUsed: 5 }
}

function readString(buf, offset) {
  const len = readVarInt(buf, offset)
  const start = offset + len.bytesUsed
  if (start + len.value > buf.length) throw new RangeError('string runs past end of file')
  return {
    value: new TextDecoder().decode(buf.subarray(start, start + len.value)),
    bytesUsed: len.bytesUsed + len.value,
  }
}

// Finds the class record named `className` and returns where each field's value sits:
//   names:  every field name, in file order
//   fields: name -> { offset, ref?, string? } for the fields that could be reached.
// Reading stops at the first value stored as a nested record, so later fields are
// absent from `fields`; callers treat an absent field as "not found".
// `requiredField` rejects look-alike byte sequences that are not the real record.
function readClassFields(buf, view, className, requiredField) {
  const nameLen = className.length
  for (let i = 0; i < buf.length - nameLen - 16; i++) {
    if (buf[i] !== REC_CLASS || buf[i + 5] !== nameLen) continue
    let match = true
    for (let k = 0; k < nameLen; k++) {
      if (buf[i + 6 + k] !== className.charCodeAt(k)) { match = false; break }
    }
    if (!match) continue
    try {
      let p = i + 6 + nameLen
      const count = view.getInt32(p, true); p += 4
      if (count < 1 || count > 256) continue
      const names = []
      for (let m = 0; m < count; m++) {
        const s = readString(buf, p)
        names.push(s.value); p += s.bytesUsed
      }
      if (!names.includes(requiredField)) continue
      const types = buf.subarray(p, p + count); p += count
      const prims = []
      for (let m = 0; m < count; m++) {
        const t = types[m]
        if (t === TYPE_PRIMITIVE || t === TYPE_PRIM_ARRAY) { prims.push(buf[p]); p += 1; continue }
        prims.push(0)
        if (t === TYPE_SYSTEM_CLASS) p += readString(buf, p).bytesUsed
        else if (t === TYPE_CLASS) p += readString(buf, p).bytesUsed + 4
      }
      p += 4 // library id

      const fields = {}
      let nulls = 0
      for (let m = 0; m < count; m++) {
        const name = names[m]
        if (nulls > 0) { nulls--; fields[name] = { offset: -1, ref: null }; continue }
        if (types[m] === TYPE_PRIMITIVE) {
          const size = PRIM_SIZE[prims[m]]
          if (!size) break
          fields[name] = { offset: p }; p += size
          continue
        }
        const tag = buf[p]
        if (tag === REC_REF) { fields[name] = { offset: p, ref: view.getInt32(p + 1, true) }; p += 5 }
        else if (tag === REC_NULL) { fields[name] = { offset: p, ref: null }; p += 1 }
        else if (tag === REC_NULLS_256) { nulls = buf[p + 1] - 1; fields[name] = { offset: p, ref: null }; p += 2 }
        else if (tag === REC_NULLS) { nulls = view.getInt32(p + 1, true) - 1; fields[name] = { offset: p, ref: null }; p += 5 }
        else if (tag === REC_STRING) {
          const s = readString(buf, p + 5)
          fields[name] = { offset: p, string: s.value }; p += 5 + s.bytesUsed
        }
        else break
      }
      if (p > buf.length) continue
      return { names, fields }
    } catch {
      continue // ran off the end: not a real record
    }
  }
  return null
}

// A List<int> is a record with members [_items: int[], _size: int, _version: int].
// Setting _size to 0 empties the list without resizing the file: the game only
// reads the first _size items of the backing array.
function findListSize(buf, view, listObjId) {
  for (let i = 0; i < buf.length - 100; i++) {
    if (buf[i] !== REC_SYSTEM_CLASS) continue
    if (view.getInt32(i + 1, true) !== listObjId) continue
    let p = i + 5
    const nameLen = readVarInt(buf, p)
    p += nameLen.bytesUsed + nameLen.value
    if (p + 4 > buf.length) continue
    const memberCount = view.getInt32(p, true)
    p += 4
    if (memberCount !== 3) continue
    for (let m = 0; m < 3; m++) {
      const len = readVarInt(buf, p)
      p += len.bytesUsed + len.value
    }
    // BinaryTypeEnums (3 bytes) + AdditionalInfo (3 bytes for List<Int32>:
    // PrimitiveArray + Primitive + Primitive, each Int32) + _items ref (5 bytes)
    p += 3 + 3 + 5
    if (p + 4 > buf.length) return null
    return { sizeOffset: p, size: view.getInt32(p, true) }
  }
  return null
}

function findShopUnlockEntries(buf) {
  const text = textView(buf)
  const entries = []
  UUID_REGEX.lastIndex = 0
  let match
  while ((match = UUID_REGEX.exec(text)) !== null) {
    const guidStart = match.index
    const guidEnd = guidStart + 36
    if (buf[guidStart - 1] !== 0x24) continue
    entries.push({
      guid: match[0],
      boolOffset: guidEnd,
      unlocked: buf[guidEnd] === 1,
    })
  }
  return entries
}

// The int[] record with this object id:
// 0F [4-byte objId] [4-byte length] [1-byte primType=0x08] [length * 4 bytes]
function findInt32Array(buf, view, objId) {
  for (let i = 0; i < buf.length - 10; i++) {
    if (buf[i] !== REC_PRIM_ARRAY || buf[i + 9] !== PRIM_INT32) continue
    if (view.getInt32(i + 1, true) !== objId) continue
    const length = view.getInt32(i + 5, true)
    if (length < 0 || i + 10 + length * 4 > buf.length) continue
    return { offset: i + 10, length, objId }
  }
  return null
}

function readSaveName(buf, view, field) {
  if (!field) return ''
  if (field.string != null) return field.string
  if (field.ref == null) return ''
  // Stored once elsewhere and referenced here: find that string record.
  for (let i = 0; i < buf.length - 6; i++) {
    if (buf[i] !== REC_STRING || view.getInt32(i + 1, true) !== field.ref) continue
    try { return readString(buf, i + 5).value } catch { return '' }
  }
  return ''
}

export function parseSave(arrayBuffer) {
  const buf = new Uint8Array(arrayBuffer)
  const view = new DataView(arrayBuffer)

  const player = readClassFields(buf, view, 'PlayerData', 'coins')?.fields
  if (!player?.coins || !player.xp || !player.reputation) {
    throw new Error('Could not find PlayerData in save file')
  }
  const playerOffsets = { coins: player.coins.offset, xp: player.xp.offset, reputation: player.reputation.offset }

  const saveRecord = readClassFields(buf, view, 'SaveData', 'playerData')
  const save = saveRecord?.fields ?? {}

  // From game 1.2 walls live in openedWallUIDs and the old array is no longer
  // what the game reads, so wall edits are switched off for those saves.
  const wallsSupported = !!saveRecord && !saveRecord.names.includes('openedWallUIDs')
  const wallArray = wallsSupported && save.isWallOpened?.ref != null
    ? findInt32Array(buf, view, save.isWallOpened.ref)
    : null
  let wallsOpened = 0, wallsTotal = 0
  if (wallArray) {
    wallsTotal = wallArray.length
    for (let i = 0; i < wallArray.length; i++) {
      if (view.getInt32(wallArray.offset + i * 4, true) === 1) wallsOpened++
    }
  }

  const saveFields = save.wallPrice && save.saveComplete
    ? {
        wallPriceOffset: save.wallPrice.offset,
        saveCompleteOffset: save.saveComplete.offset,
        wallPrice: view.getFloat32(save.wallPrice.offset, true),
        saveComplete: buf[save.saveComplete.offset] === 1,
      }
    : null

  // Active tutorial objectives: a List<int> of in-progress step IDs.
  const objectives = player.activeObjectives?.ref != null
    ? findListSize(buf, view, player.activeObjectives.ref)
    : null

  return {
    coins: view.getFloat32(playerOffsets.coins, true),
    xp: view.getFloat32(playerOffsets.xp, true),
    reputation: view.getFloat32(playerOffsets.reputation, true),
    shopItems: findShopUnlockEntries(buf),
    saveName: readSaveName(buf, view, save.nameOfSave),
    wallsOpened,
    wallsTotal,
    wallsSupported,
    wallPrice: saveFields?.wallPrice ?? 0,
    saveComplete: saveFields?.saveComplete ?? false,
    activeObjectives: objectives?.size ?? 0,
    _player: playerOffsets,
    _wallArray: wallArray,
    _saveFields: saveFields,
    _objectives: objectives,
    _raw: arrayBuffer,
  }
}

export function modifySave(parsed, changes) {
  const buf = new Uint8Array(parsed._raw.slice(0))
  const view = new DataView(buf.buffer)
  const player = parsed._player

  if (changes.coins != null) view.setFloat32(player.coins, changes.coins, true)
  if (changes.xp != null) view.setFloat32(player.xp, changes.xp, true)
  if (changes.reputation != null) view.setFloat32(player.reputation, changes.reputation, true)

  // Shop unlocks
  if (changes.unlockAll || changes.lockAll) {
    const entries = findShopUnlockEntries(buf)
    const val = changes.unlockAll ? 1 : 0
    for (const entry of entries) buf[entry.boolOffset] = val
  }

  // Walls (same offsets as the original: edits never change the file length)
  if ((changes.openAllWalls || changes.closeAllWalls) && parsed._wallArray) {
    const wallArray = parsed._wallArray
    const val = changes.openAllWalls ? 1 : 0
    for (let i = 0; i < wallArray.length; i++) {
      view.setInt32(wallArray.offset + i * 4, val, true)
    }
  }

  // wallPrice
  if (changes.wallPrice != null && parsed._saveFields) {
    view.setFloat32(parsed._saveFields.wallPriceOffset, changes.wallPrice, true)
  }

  // saveComplete
  if (changes.saveComplete != null && parsed._saveFields) {
    buf[parsed._saveFields.saveCompleteOffset] = changes.saveComplete ? 1 : 0
  }

  // Tutorial objectives
  if (changes.completeTutorials && parsed._objectives) {
    view.setInt32(parsed._objectives.sizeOffset, 0, true)
  }

  return buf.buffer
}

export function parseMeta(jsonString) {
  try { return JSON.parse(jsonString) } catch { return null }
}

export function formatNumber(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M'
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K'
  return Math.round(n).toLocaleString()
}

export const PRESETS = {
  starterBoost: {
    label: 'Starter Boost',
    description: '30K money, all items unlocked',
    coins: 30_000, xp: null, reputation: null,
    unlockAll: true,
  },
  fullUnlock: {
    label: 'Full Unlock',
    description: 'All items unlocked, all walls opened',
    coins: null, xp: null, reputation: null,
    unlockAll: true, openAllWalls: true,
  },
  richStart: {
    label: 'Rich Start',
    description: '1M money, 100K XP, 10K rep, all unlocked',
    coins: 1_000_000, xp: 100_000, reputation: 10_000,
    unlockAll: true,
  },
  endgame: {
    label: 'Endgame',
    description: '10M money, 5M XP, 500K rep, everything open',
    coins: 10_000_000, xp: 5_000_000, reputation: 500_000,
    unlockAll: true, openAllWalls: true, completeTutorials: true,
  },
  skipTutorials: {
    label: 'Skip Tutorials',
    description: 'Mark all tutorial objectives as complete',
    coins: null, xp: null, reputation: null,
    completeTutorials: true,
  },
  openWalls: {
    label: 'Open All Walls',
    description: 'Open every wall (keep everything else)',
    coins: null, xp: null, reputation: null,
    openAllWalls: true,
  },
  closeWalls: {
    label: 'Close All Walls',
    description: 'Close every wall',
    coins: null, xp: null, reputation: null,
    closeAllWalls: true,
  },
  lockAll: {
    label: 'Lock All Items',
    description: 'Lock all shop items',
    coins: null, xp: null, reputation: null,
    lockAll: true,
  },
}
