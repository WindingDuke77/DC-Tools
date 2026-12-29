// ═══════════════════════════════════════════════
//  Constants
// ═══════════════════════════════════════════════
export const RACK_TOTAL_U = 47
export const SWITCH_RESERVED_U = 1
export const AVAILABLE_U = RACK_TOTAL_U - SWITCH_RESERVED_U // 46
export const CORE_SWITCH_U = 1
export const AGG_SWITCH_U = 1

export const SERVER_TYPES = [
  { key: 'system', label: 'System X', color: '#eab308', emoji: '🟡' },
  { key: 'risc', label: 'RISC', color: '#3b82f6', emoji: '🔵' },
  { key: 'mainframe', label: 'Mainframe', color: '#a855f7', emoji: '🟣' },
  { key: 'gpu', label: 'GPU', color: '#22c55e', emoji: '🟢' },
]

export const TOR_PORTS = 16
export const AGG_SFP_PORTS = 16
export const AGG_QSFP_PORTS = 4
export const CORE_QSFP_PORTS = 32
export const QSFP_SPEED = 40

export const GATEWAY_TYPES = [
  { key: 'small', label: '4 SFP Gateway', desc: 'For the starting customers', maxUplinks: 2, corePortType: 'sfp', sfpSlots: 4, qsfpSlots: 0 },
  { key: 'medium', label: '16 SFP + 4 QSFP Gateway', desc: 'For the mid to late game customers', maxUplinks: 4, corePortType: 'qsfp', sfpSlots: 16, qsfpSlots: 4 },
  { key: 'large', label: '32 QSFP Gateway', desc: 'For the late game customers', maxUplinks: 32, corePortType: 'qsfp', sfpSlots: 0, qsfpSlots: 32 },
]

// SFP+/SFP28 modules — fit any SFP slot
export const SFP_MODULE_OPTIONS = [
  { key: 'sfp_10g_eth', label: 'SFP+ RJ45 10Gb',   short: '10G RJ45',  speed: 10, packPrice: 250,  packKey: 'sfp_rj45_10g' },
  { key: 'sfp_10g_smf', label: 'SFP+ Fiber 10Gb',  short: '10G Fiber', speed: 10, packPrice: 350,  packKey: 'sfp_fiber_10g' },
  { key: 'sfp_25g_smf', label: 'SFP28 Fiber 25Gb', short: '25G Fiber', speed: 25, packPrice: 900,  packKey: 'sfp28_fiber_25g' },
]

// QSFP+ modules — fit any QSFP slot
export const QSFP_MODULE_OPTIONS = [
  { key: 'qsfp_40g_mmf', label: 'QSFP+ Fiber 40Gb', short: '40G Fiber', speed: 40, packPrice: 1500, packKey: 'qsfp_fiber_40g' },
]

export const MODULE_PACK_SIZE = 5

// Quick-pick presets for gateway module loadout
export const GATEWAY_MODULE_PRESETS = [
  { key: 'rj45_10g',  label: '10G RJ45',  sfp: 'sfp_10g_eth', qsfp: 'qsfp_40g_mmf' },
  { key: 'fiber_10g', label: '10G Fiber', sfp: 'sfp_10g_smf', qsfp: 'qsfp_40g_mmf' },
  { key: 'fiber_25g', label: '25G Fiber', sfp: 'sfp_25g_smf', qsfp: 'qsfp_40g_mmf' },
]

// ═══════════════════════════════════════════════
//  In-game Prices
// ═══════════════════════════════════════════════
export const SERVER_PRICES = {
  system: { '3u': 400, '7u': 1600 },
  risc:   { '3u': 450, '7u': 1750 },
  mainframe: { '3u': 850, '7u': 2000 },
  gpu:    { '3u': 550, '7u': 2200 },
}
export const SWITCH_PRICES = {
  tor: 250,   // 16 x 10Gbps RJ45
  core: 3800, // 32 x QSFP+
  agg: 3500,  // 4 x QSFP+ 16 x SFP+/SFP28
}
export const RACK_PRICE = 1250
export const GATEWAY_PRICES = { small: 0, medium: 0, large: 0 }
// Legacy fallback (kept for compatibility) — real prices live on each module option
export const MODULE_PRICES = {
  sfp_pack: 250,
  qsfp_pack: 1500,
}

// ═══════════════════════════════════════════════
//  Rack Layout Presets
// ═══════════════════════════════════════════════
export const RACK_PRESETS = [
  { key: 'default',   label: '6×7U + 1×3U',  desc: 'Default — max IOPS density',              per7u: 6, per3u: 1  },
  { key: 'all3u',     label: '15×3U',         desc: 'All 3U — budget servers only',             per7u: 0, per3u: 15 },
  { key: 'balanced',  label: '4×7U + 6×3U',   desc: 'Balanced — perfect 46U fit',               per7u: 4, per3u: 6  },
  { key: 'heavy3u',   label: '3×7U + 8×3U',   desc: '3U heavy — more small servers',            per7u: 3, per3u: 8  },
  { key: 'pure7u',    label: '6×7U',          desc: '7U only — simple layout',                  per7u: 6, per3u: 0  },
  { key: 'full',      label: '5×7U + 4×3U',   desc: 'Full — no switch, all 47U servers',        per7u: 5, per3u: 4, noSwitch: true },
]

// Derived (default preset)
export const RACK_7U_PER = 6
export const RACK_3U_PER = 1
