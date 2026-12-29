// Shared look of the calculator: one place for the class strings and colours its parts repeat.
export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400'
export const PANEL = 'bg-gray-900 border border-gray-800 rounded-xl'
// For controls flush against a clipping edge, where a ring drawn outside would be cut off.
export const FOCUS_INSET = 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-400'
export const INPUT = `bg-gray-950 border border-gray-700 rounded-lg px-3 py-2 text-sm text-gray-100 placeholder-gray-500 focus:border-indigo-500 ${FOCUS}`
export const BUTTON = `whitespace-nowrap text-sm font-medium px-3 py-2 rounded-lg transition-colors ${FOCUS}`
export const PRIMARY = `${BUTTON} bg-indigo-600 hover:bg-indigo-500 text-white`
export const QUIET = `${BUTTON} bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200`
export const LABEL = 'text-xs font-semibold uppercase tracking-wider text-gray-400'
export const TH = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-400 whitespace-nowrap'
export const TD = 'px-3 py-2 text-sm text-gray-200'
export const NUM = 'tabular-nums text-right'

export const SERVER_COLOURS = { system: '#eab308', risc: '#3b82f6', mainframe: '#a855f7', gpu: '#22c55e' }
export const DEVICE_COLOURS = {
  access: '#6366f1', aggregation: '#f97316', core: '#ef4444', router: '#06b6d4', firewall: '#f43f5e',
  storageBox: '#14b8a6', storageSwitch: '#0ea5e9',
}

export const coins = (n) => Math.round(n).toLocaleString('en-GB')
export const iconUrl = (icon) => (icon ? `${import.meta.env.BASE_URL}customer-icons/${encodeURIComponent(icon)}` : null)
