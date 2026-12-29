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
  { key: 'small', label: '4 SFP Gateway', desc: 'For the starting customers', maxUplinks: 2, corePortType: 'sfp', sfpPorts: 4 },
  { key: 'medium', label: '16 SFP + 4 QSFP Gateway', desc: 'For the mid to late game customers', maxUplinks: 4, corePortType: 'qsfp', sfpPorts: 16 },
  { key: 'large', label: '32 QSFP Gateway', desc: 'For the late game customers', maxUplinks: 32, corePortType: 'qsfp', sfpPorts: 0 },
]

// What the gateway plugs into. 'tor' is the early-game setup: no Aggregation or Core layer.
export const GATEWAY_TARGETS = [
  { key: 'core', label: '32 × QSFP+', desc: 'Core switches, then Aggregation. For large builds.' },
  { key: 'agg', label: '4 × QSFP+ 16 × SFP+', desc: 'Aggregation switches, no Core layer.' },
  { key: 'tor', label: '16 × 10Gbps RJ45', desc: 'Straight into the server switches. Cheapest, for early customers.' },
]

export const SFP_MODULE_OPTIONS = [

  { key: 'sfp_10g_eth', label: '10Gb Ethernet', speed: 10 },
]

export const MODULE_PACK_SIZE = 5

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
export const ROUTER_PRICE = 12000
export const FIREWALL_PRICE = 12000
export const SAN_PRICES = { hba: 1500, sanSwitch: 12000, storageBox: 15000 }

// Devices a rack can hold besides servers and its own switch space, drawn top to bottom.
// Router and Firewall use the same chassis as the 4 x QSFP+ 16 x SFP+ switch, taken as 1U.
export const RACK_DEVICES = [
  { field: 'torSwitches', u: 1, label: 'Top of Rack Switch', color: '#6366f1' },
  { field: 'coreSwitches', u: 1, label: 'Core Switch', color: '#ef4444' },
  { field: 'aggSwitches', u: 1, label: 'Aggregation Switch', color: '#f97316' },
  { field: 'routers', u: 1, label: 'Router', color: '#06b6d4' },
  { field: 'firewalls', u: 1, label: 'Firewall', color: '#f43f5e' },
  { field: 'sanSwitches', u: 1, label: 'Storage Switch', color: '#14b8a6' },
  { field: 'storageBoxes', u: 3, label: 'Storage Box', color: '#84cc16' },
]
export const GATEWAY_PRICES = { small: 0, medium: 0, large: 0 }
export const MODULE_PRICES = {
  sfp_pack: 250,  // 5x SFP+ Modules RJ45 10Gbps
  qsfp_pack: 1500, // 5x QSFP+ Module Fiber 40Gbps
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
