// SAN storage sizing, from the in-game SAN tutorial (game 1.2):
//   1 TB assigned needs 1 Gbit/s. One HBA card = 2 x 16 Gbit = 32 TB per server, one card per server.
//   Storage box: 8 ports x 32 Gbit = 256 TB max, 16 disk slots, 3U.
//   6+ disks: the 2 largest are parity (N+2), and data reduction counts usable space 2.5 times.
//   Storage switch: 16 ports x 32 Gbit, 1U.
export const HBA_MAX_TB = 32
export const BOX_MAX_TB = 256
export const BOX_PORTS = 8
export const BOX_PORT_TB = 32
export const BOX_DISK_SLOTS = 16
export const PARITY_DISKS = 2
export const MIN_PROTECTED_DISKS = 6
export const DATA_REDUCTION = 2.5
export const SAN_SWITCH_PORTS = 16

export const SAN_DISKS = [
  { key: '480gb', label: '480GB', tb: 0.48, price: 400 },
  { key: '960gb', label: '960GB', tb: 0.96, price: 900 },
  { key: '1.92tb', label: '1.92TB', tb: 1.92, price: 2000 },
  { key: '3.84tb', label: '3.84TB', tb: 3.84, price: 4500 },
  { key: '7.68tb', label: '7.68TB', tb: 7.68, price: 11000 },
]

// Hardware for `tb` TB of assigned storage using one disk size, always with N+2 protection.
// shortcut: counts ports only (no ISL trunks, no second fabric); extend when the planner draws SAN cabling.
export function planSan(tb, diskTb) {
  if (!(tb > 0) || !(diskTb > 0)) return null
  const perBoxTb = Math.min(BOX_MAX_TB, (BOX_DISK_SLOTS - PARITY_DISKS) * diskTb * DATA_REDUCTION)
  const boxes = Math.ceil(tb / perBoxTb)
  const tbPerBox = tb / boxes
  const disksPerBox = Math.max(MIN_PROTECTED_DISKS, Math.ceil(tbPerBox / (diskTb * DATA_REDUCTION)) + PARITY_DISKS)
  const hbaCards = Math.ceil(tb / HBA_MAX_TB)
  const boxPorts = boxes * Math.min(BOX_PORTS, Math.ceil(tbPerBox / BOX_PORT_TB))
  return {
    hbaCards,
    boxes,
    disks: boxes * disksPerBox,
    sanSwitches: Math.ceil((hbaCards * 2 + boxPorts) / SAN_SWITCH_PORTS),
  }
}
