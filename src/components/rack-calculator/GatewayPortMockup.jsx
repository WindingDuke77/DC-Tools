import { useState } from 'react'
import { SFP_MODULE_OPTIONS, QSFP_MODULE_OPTIONS } from './constants'

// Visual colour per module key — keeps the port grid scannable.
const MODULE_COLORS = {
  empty: { bg: '#0b0f17', border: '#1f2937', text: '#4b5563', dot: '#374151' },
  sfp_10g_eth: { bg: '#082f49', border: '#0284c7', text: '#7dd3fc', dot: '#0ea5e9' },
  sfp_10g_smf: { bg: '#1e1b4b', border: '#6366f1', text: '#a5b4fc', dot: '#6366f1' },
  sfp_25g_smf: { bg: '#3b0764', border: '#a855f7', text: '#d8b4fe', dot: '#a855f7' },
  qsfp_40g_mmf: { bg: '#422006', border: '#f59e0b', text: '#fcd34d', dot: '#f59e0b' },
}

const moduleByKey = (key) =>
  SFP_MODULE_OPTIONS.find(m => m.key === key) ||
  QSFP_MODULE_OPTIONS.find(m => m.key === key) ||
  null

// One port chip
function Port({ index, moduleKey, options, onChange, isUplink }) {
  const mod = moduleByKey(moduleKey)
  const color = MODULE_COLORS[moduleKey] || MODULE_COLORS.empty
  const label = mod ? mod.short : 'empty'

  // Cycle: empty → option[0] → option[1] → ... → empty
  const cycle = () => {
    const keys = [null, ...options.map(o => o.key)]
    const i = keys.indexOf(moduleKey ?? null)
    const next = keys[(i + 1) % keys.length]
    onChange(next)
  }

  return (
    <button
      type="button"
      onClick={cycle}
      title={`Port ${index + 1}${isUplink ? ' (uplink)' : ''}\n${mod ? `${mod.label} — $${mod.packPrice}/pack` : 'Empty — click to fill'}`}
      className="relative flex flex-col items-center justify-center rounded-md border text-[10px] font-medium transition-colors hover:brightness-125 px-1 py-1.5 min-w-[58px]"
      style={{ background: color.bg, borderColor: color.border, color: color.text }}
    >
      <span className="absolute top-0.5 left-1 text-[8px] text-gray-500">{index + 1}</span>
      {isUplink && (
        <span className="absolute top-0.5 right-1 text-[8px] text-emerald-400" title="Uplink port">↑</span>
      )}
      <span
        className="w-2 h-2 rounded-full mt-1.5 mb-0.5"
        style={{ background: color.dot, boxShadow: moduleKey ? `0 0 4px ${color.dot}` : 'none' }}
      />
      <span className="leading-tight">{label}</span>
    </button>
  )
}

// Bank of N ports of the same type (SFP or QSFP)
function PortBank({ title, sub, count, fill, options, onPortChange, onFillAll, uplinkCount }) {
  if (count === 0) return null
  return (
    <div className="bg-gray-950 border border-gray-800 rounded-lg p-3">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <div>
          <p className="text-xs font-semibold text-gray-300">{title}</p>
          <p className="text-[10px] text-gray-500">{sub}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => onFillAll(null)}
            className="text-[10px] px-2 py-0.5 rounded border border-gray-700 text-gray-400 hover:border-gray-500"
          >
            Clear
          </button>
          {options.map(o => (
            <button
              key={o.key}
              type="button"
              onClick={() => onFillAll(o.key)}
              className="text-[10px] px-2 py-0.5 rounded border border-gray-700 text-gray-300 hover:border-indigo-500"
              title={`Fill all with ${o.label} ($${o.packPrice}/pack)`}
            >
              All {o.short}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <Port
            key={i}
            index={i}
            moduleKey={fill[i]}
            options={options}
            isUplink={i < uplinkCount}
            onChange={(next) => onPortChange(i, next)}
          />
        ))}
      </div>
    </div>
  )
}

export default function GatewayPortMockup({ gateway, portFill, setPortFill }) {
  if (!gateway) return null
  const sfpCount = gateway.sfpSlots || 0
  const qsfpCount = gateway.qsfpSlots || 0
  const uplinkCount = gateway.maxUplinks || 0
  const uplinkSfp = gateway.corePortType === 'sfp' ? uplinkCount : 0
  const uplinkQsfp = gateway.corePortType === 'qsfp' ? uplinkCount : 0

  const setSfpPort = (idx, key) => {
    const next = [...(portFill.sfp || [])]
    next[idx] = key
    setPortFill({ ...portFill, sfp: next })
  }
  const setQsfpPort = (idx, key) => {
    const next = [...(portFill.qsfp || [])]
    next[idx] = key
    setPortFill({ ...portFill, qsfp: next })
  }
  const fillAllSfp = (key) => {
    setPortFill({ ...portFill, sfp: Array.from({ length: sfpCount }, () => key) })
  }
  const fillAllQsfp = (key) => {
    setPortFill({ ...portFill, qsfp: Array.from({ length: qsfpCount }, () => key) })
  }

  return (
    <div className="space-y-3">
      <PortBank
        title="SFP+ / SFP28 ports"
        sub={`${sfpCount} slots${uplinkSfp ? ` · first ${uplinkSfp} are uplinks` : ''}`}
        count={sfpCount}
        fill={portFill.sfp || []}
        options={SFP_MODULE_OPTIONS}
        onPortChange={setSfpPort}
        onFillAll={fillAllSfp}
        uplinkCount={uplinkSfp}
      />
      <PortBank
        title="QSFP+ ports"
        sub={`${qsfpCount} slots${uplinkQsfp ? ` · first ${uplinkQsfp} are uplinks` : ''}`}
        count={qsfpCount}
        fill={portFill.qsfp || []}
        options={QSFP_MODULE_OPTIONS}
        onPortChange={setQsfpPort}
        onFillAll={fillAllQsfp}
        uplinkCount={uplinkQsfp}
      />
      <p className="text-[10px] text-gray-500">
        Click a port to cycle through modules. ↑ marks uplink ports — their modules drive uplink speed in the calculations below. All populated ports add to the shopping list.
      </p>
    </div>
  )
}
