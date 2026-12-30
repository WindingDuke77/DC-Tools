// Turns what the page's form asks for into an edited save. Every run starts again from the original bytes, so the
// result never depends on the order the form was filled in, and the outcome is checked by parsing it again.
import * as save from './saveModel.js'

export const NO_EDITS = {
  coins: '', xp: '', reputation: '', wallPrice: '', saveName: '',
  unlockAll: 'keep', unlocks: {}, walls: 'keep', wallAreas: {}, commandLevel: '', autoRepairMode: '', autoClearWarnings: 'keep',
  repairAll: false, powerOnAll: false, resetTimers: false, resolveRequests: false, clearTutorials: false,
}

const NUMBERS = [['coins', save.setCoins], ['xp', save.setXp], ['reputation', save.setReputation], ['wallPrice', save.setWallPrice]]

// original: the save as a Uint8Array. Returns { bytes, notes, changes }: the edited save, one line per edit that
// did something or has something to say, and every value that differs from the original as { path, from, to }.
// areas: [{ name, start, count }], the stretches of the wall list that edits.wallAreas can name.
export function applyEdits(original, edits, wallUids, areas = []) {
  const model = save.openSave(original)
  // An untouched form (the page's starting state and its reset) has nothing to write or to compare.
  if (edits === NO_EDITS) return { bytes: original, notes: [], changes: [] }
  const notes = []
  // left: broken devices that a repair could not fix, which the page says even when nothing else changed.
  const run = (result) => { if (result.count || result.left) notes.push(result.text) }

  for (const [field, apply] of NUMBERS) if (edits[field] !== '') run(apply(model, Number(edits[field])))
  if (edits.saveName.trim()) run(save.setSaveName(model, edits.saveName.trim()))
  if (edits.unlockAll === 'unlock') run(save.unlockAll(model))
  if (edits.unlockAll === 'lock') run(save.lockAll(model))
  for (const [key, unlocked] of Object.entries(edits.unlocks)) run(save.setUnlock(model, key, unlocked))
  if (edits.walls === 'open') run(save.openAllWalls(model, wallUids))
  if (edits.walls === 'close') run(save.closeAllWalls(model, wallUids))
  for (const area of areas) if (['open', 'close'].includes(edits.wallAreas[area.name])) run(save.setWallRange(model, wallUids, area, edits.wallAreas[area.name] === 'open'))
  const centre = {
    ...(edits.commandLevel !== '' ? { level: Number(edits.commandLevel) } : {}),
    ...(edits.autoRepairMode !== '' ? { autoRepairMode: Number(edits.autoRepairMode) } : {}),
    ...(edits.autoClearWarnings !== 'keep' ? { autoClearWarnings: edits.autoClearWarnings === 'on' } : {}),
  }
  if (Object.keys(centre).length) run(save.setCommandCentre(model, centre))
  if (edits.repairAll) run(save.repairAll(model))
  if (edits.powerOnAll) run(save.powerOnAll(model))
  if (edits.resetTimers) run(save.resetCustomerTimers(model))
  if (edits.resolveRequests) run(save.resolveServiceRequests(model))
  if (edits.clearTutorials) run(save.clearTutorials(model))

  const bytes = save.saveBytes(model)
  return { bytes, notes, changes: save.verify(original, bytes) }
}
