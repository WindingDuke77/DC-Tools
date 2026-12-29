import { useMemo } from 'react'
import {
  RACK_TOTAL_U, SWITCH_RESERVED_U, CORE_SWITCH_U, AGG_SWITCH_U,
  SERVER_TYPES, TOR_PORTS, AGG_SFP_PORTS, AGG_QSFP_PORTS,
  CORE_QSFP_PORTS, QSFP_SPEED, GATEWAY_TYPES, SFP_MODULE_OPTIONS,
  QSFP_MODULE_OPTIONS,
  MODULE_PACK_SIZE, SERVER_PRICES, SWITCH_PRICES, RACK_PRICE,
  GATEWAY_PRICES, MODULE_PRICES, RACK_7U_PER, RACK_3U_PER, RACK_PRESETS,
} from './constants'
import { num, ceilToPack, getSfpSpeed, getQsfpSpeed, findModule, buildRack } from './helpers'

// Pull the uplink-port module list from the per-port fill (first N ports of the gateway's corePortType).
const gwUplinkPortModules = (gw, gwPortFill, moduleTypes) => {
  if (!gw) return []
  const fallback = gw.corePortType === 'sfp' ? (moduleTypes.gwSfp || 'sfp_10g_eth') : (moduleTypes.gwQsfp || 'qsfp_40g_mmf')
  const slots = gw.corePortType === 'sfp' ? (gwPortFill?.sfp || []) : (gwPortFill?.qsfp || [])
  const n = gw.maxUplinks || 0
  return Array.from({ length: n }, (_, i) => slots[i] !== undefined ? slots[i] : fallback)
}
const moduleSpeed = (key) => {
  if (!key) return 0
  const sfp = SFP_MODULE_OPTIONS.find(m => m.key === key)
  if (sfp) return sfp.speed
  const qsfp = QSFP_MODULE_OPTIONS.find(m => m.key === key)
  if (qsfp) return qsfp.speed
  return 0
}
// Average uplink speed (Gb per port). Used as a single-value proxy for legacy code paths.
const gwUplinkSpeed = (gw, gwPortFill, moduleTypes) => {
  const mods = gwUplinkPortModules(gw, gwPortFill, moduleTypes)
  if (mods.length === 0) return 0
  const total = mods.reduce((s, k) => s + moduleSpeed(k), 0)
  return total / mods.length
}

export default function useRackCalculator({ iopsInputs, gatewayType, redundancyEnabled, skipCoreSwitch, mixedRacks, dedicatedNetworkRack, moduleTypes, rackPreset, gwPortFill }) {
  return useMemo(() => {
    // Resolve rack preset
    const preset = RACK_PRESETS.find(p => p.key === rackPreset) || RACK_PRESETS[0]
    const per7u = preset.per7u
    const per3u = preset.per3u

    // Parse gateway
    const selectedGw = gatewayType ? GATEWAY_TYPES.find(g => g.key === gatewayType) : null
    const totalGateways = selectedGw ? 1 : 0

    // Check if any IOPS requested
    let totalIOPSRequested = 0
    for (const t of SERVER_TYPES) totalIOPSRequested += num(iopsInputs[t.key])
    if (totalIOPSRequested === 0) return null

    // ── Pack servers into racks by following the preset pattern ──
    // Each rack fills: per7u × 7U servers, then per3u × 3U servers.
    // Servers are placed until that type's IOPS target is met, then move on.
    const torU = preset.noSwitch ? 0 : (redundancyEnabled ? 2 : SWITCH_RESERVED_U)
    const serverU = RACK_TOTAL_U - torU
    const rackList = []

    const typeQueue = SERVER_TYPES.map(t => ({
      key: t.key,
      iopsLeft: num(iopsInputs[t.key]),
    })).filter(g => g.iopsLeft > 0)

    let currentRack = null
    let uLeft = 0
    let rack7Count = 0
    let rack3Count = 0

    const pushRack = () => {
      if (currentRack && currentRack.length > 0) {
        const types = [...new Set(currentRack.map(s => s.type))]
        const label = types.length > 1 ? 'Mixed' : (SERVER_TYPES.find(t => t.key === types[0])?.label ?? 'Mixed')
        rackList.push(buildRack(currentRack, label, torU))
      }
    }

    const newRack = () => {
      pushRack()
      currentRack = []
      uLeft = serverU
      rack7Count = 0
      rack3Count = 0
    }

    for (const g of typeQueue) {
      // Not mixed → new rack per type. Mixed → continue current rack.
      if (!mixedRacks || currentRack === null) newRack()

      while (g.iopsLeft > 0) {
        // Follow the pattern: 7U slots first
        while (g.iopsLeft > 0 && rack7Count < per7u && uLeft >= 7) {
          currentRack.push({ type: g.key, size: 7 })
          g.iopsLeft -= 12000
          uLeft -= 7
          rack7Count++
        }
        // Then 3U slots
        while (g.iopsLeft > 0 && rack3Count < per3u && uLeft >= 3) {
          currentRack.push({ type: g.key, size: 3 })
          g.iopsLeft -= 5000
          uLeft -= 3
          rack3Count++
        }
        // Pattern full → next rack
        if (g.iopsLeft > 0) {
          newRack()
          if (per7u === 0 && per3u === 0) break
        }
      }
    }
    pushRack()

    // ── Derive totals from packed racks ──
    const servers = {}
    for (const t of SERVER_TYPES) {
      servers[t.key] = { count7u: 0, count3u: 0, total: 0, iopsRequested: num(iopsInputs[t.key]) }
    }
    let totalServers = 0, total3u = 0, total7u = 0
    for (const rack of rackList) {
      for (const sv of rack.servers) {
        if (sv.size === 7) { total7u++; servers[sv.type].count7u++ }
        else { total3u++; servers[sv.type].count3u++ }
        totalServers++
        servers[sv.type].total++
      }
    }

    // Required throughput from servers
    const totalBandwidth = total7u * 0.6 + total3u * 0.25

    // ── Link & redundancy model ──
    let coreToAggLinks = 1
    let gwToCoreLinks = 1
    let gwMaxThroughput = 0
    let gwInsufficient = false
    if (!redundancyEnabled) {
      coreToAggLinks = Math.max(1, Math.ceil(totalBandwidth / QSFP_SPEED))
      if (selectedGw) {
        const gwSpd = gwUplinkSpeed(selectedGw, gwPortFill, moduleTypes)
        gwToCoreLinks = Math.min(Math.max(1, Math.ceil(totalBandwidth / gwSpd)), selectedGw.maxUplinks)
      }
    }
    if (selectedGw) {
      const gwSpd = gwUplinkSpeed(selectedGw, gwPortFill, moduleTypes)
      gwMaxThroughput = selectedGw.maxUplinks * gwSpd
      gwInsufficient = gwMaxThroughput < totalBandwidth
    }

    // ── ToR Switches ──
    const torServerPorts = TOR_PORTS - 1
    const serversPerTor = torServerPorts > 0 ? torServerPorts : 1
    const baseTorsPerRack = rackList.map(r => serversPerTor > 0 ? Math.max(1, Math.ceil(r.totalServers / serversPerTor)) : 1)
    const torsPerRack = redundancyEnabled ? baseTorsPerRack.map(t => t * 2) : baseTorsPerRack
    const totalTors = torsPerRack.reduce((s, t) => s + t, 0)

    // ── Aggregation Switches ──
    let torsPerAgg, totalAggs, aggsPerPath = 0
    if (redundancyEnabled) {
      torsPerAgg = AGG_SFP_PORTS
      const torsPerPath = Math.ceil(totalTors / 2)
      aggsPerPath = Math.max(1, Math.ceil(torsPerPath / torsPerAgg))
      totalAggs = aggsPerPath * 2
    } else {
      torsPerAgg = AGG_SFP_PORTS
      totalAggs = torsPerAgg > 0 ? Math.ceil(totalTors / torsPerAgg) : 0
    }

    // ── Core Switches ──
    let totalCores
    let eff_gwToAgg = 0
    if (skipCoreSwitch) {
      totalCores = 0
      if (selectedGw) {
        const gwSpd = gwUplinkSpeed(selectedGw, gwPortFill, moduleTypes)
        gwToCoreLinks = 0
        const gwToAggLinks = Math.min(Math.max(1, Math.ceil(totalBandwidth / gwSpd)), selectedGw.maxUplinks)
        gwMaxThroughput = selectedGw.maxUplinks * gwSpd
        gwInsufficient = gwMaxThroughput < totalBandwidth
        eff_gwToAgg = gwToAggLinks
      }
    } else if (redundancyEnabled) {
      const aggsPerPath2 = Math.ceil(totalAggs / 2)
      const gwPortsPerCore = selectedGw ? 1 : 0
      const portsPerPath = aggsPerPath2 + gwPortsPerCore
      totalCores = Math.max(2, Math.ceil(portsPerPath / CORE_QSFP_PORTS) * 2)
      gwToCoreLinks = selectedGw ? totalCores : 0
    } else {
      const corePortsForAggs = totalAggs * coreToAggLinks
      const corePortsForGw = selectedGw ? Math.min(gwToCoreLinks, selectedGw.maxUplinks) : 0
      const totalCorePortsNeeded = corePortsForAggs + corePortsForGw
      totalCores = totalCorePortsNeeded > 0 ? Math.ceil(totalCorePortsNeeded / CORE_QSFP_PORTS) : 1
    }

    // Effective link counts
    const eff = {
      torToServer: 1,
      aggToTor: 1,
      coreToAgg: redundancyEnabled ? 1 : coreToAggLinks,
      gwToCore: skipCoreSwitch ? 0 : gwToCoreLinks,
    }

    if (redundancyEnabled && selectedGw && selectedGw.maxUplinks < totalCores) {
      gwInsufficient = true
    }

    // ── Assign ToR counts ──
    if (preset.noSwitch) {
      rackList.forEach(r => { r.torCount = 0 })
    } else {
      rackList.forEach((r, i) => { r.torCount = torsPerRack[i] })
    }

    // ── Place Core & Agg switches into racks ──
    const switchesToPlace = []
    for (let i = 0; i < totalCores; i++) switchesToPlace.push({ kind: 'core', u: CORE_SWITCH_U })
    for (let i = 0; i < totalAggs; i++) switchesToPlace.push({ kind: 'agg', u: AGG_SWITCH_U })
    if (preset.noSwitch) {
      for (let i = 0; i < totalTors; i++) switchesToPlace.push({ kind: 'tor', u: SWITCH_RESERVED_U })
    }

    if (dedicatedNetworkRack || preset.noSwitch) {
      const makeNetRack = () => ({
        label: 'Network', servers: [], count7u: 0, count3u: 0,
        totalServers: 0, usedU: 0, freeU: RACK_TOTAL_U,
        torCount: 0, torU: 0, coreSwitches: 0, aggSwitches: 0, torSwitches: 0,
      })
      const netRacks = [makeNetRack()]
      for (const sw of switchesToPlace) {
        let nr = netRacks[netRacks.length - 1]
        if (nr.freeU < sw.u) { netRacks.push(makeNetRack()); nr = netRacks[netRacks.length - 1] }
        if (sw.kind === 'core') nr.coreSwitches++
        else if (sw.kind === 'tor') nr.torSwitches++
        else nr.aggSwitches++
        nr.usedU += sw.u
        nr.freeU -= sw.u
      }
      rackList.unshift(...netRacks)
    } else {
      let swIdx = 0
      for (const rack of rackList) {
        while (swIdx < switchesToPlace.length && rack.freeU >= switchesToPlace[swIdx].u) {
          if (switchesToPlace[swIdx].kind === 'core') rack.coreSwitches++; else rack.aggSwitches++
          rack.usedU += switchesToPlace[swIdx].u
          rack.freeU -= switchesToPlace[swIdx].u
          swIdx++
        }
        if (swIdx >= switchesToPlace.length) break
      }
    }
    const totalRacks = rackList.length

    // ── Module Calculations ──
    const modules = { sfp_10g_smf: 0, sfp_25g_smf: 0, sfp_10g_eth: 0, qsfp_40g_mmf: 0 }
    const aggToTorTotalLinks = totalTors * eff.aggToTor
    modules.sfp_10g_eth += aggToTorTotalLinks
    if (!skipCoreSwitch) {
      const coreToAggTotalLinks = totalAggs * eff.coreToAgg
      modules.qsfp_40g_mmf += coreToAggTotalLinks * 2
    }
    if (selectedGw) {
      // 1) Count every populated port on the gateway (full loadout — not just uplinks).
      const populated = [
        ...(gwPortFill?.sfp || []).slice(0, selectedGw.sfpSlots || 0),
        ...(gwPortFill?.qsfp || []).slice(0, selectedGw.qsfpSlots || 0),
      ]
      for (const k of populated) {
        if (k) modules[k] = (modules[k] || 0) + 1
      }
      // 2) Far-end (Core or Aggregation) needs a QSFP fiber per uplink when uplink port is QSFP.
      const uplinkMods = gwUplinkPortModules(selectedGw, gwPortFill, moduleTypes)
      const usedUplinks = skipCoreSwitch
        ? Math.min(eff_gwToAgg, selectedGw.maxUplinks)
        : Math.min(eff.gwToCore, selectedGw.maxUplinks)
      for (let i = 0; i < usedUplinks; i++) {
        const k = uplinkMods[i]
        if (k && k.startsWith('qsfp')) {
          modules.qsfp_40g_mmf += 1
        }
      }
    }

    // ── Throughput / LAG ──
    const maxRackBandwidth = per7u * 0.6 + per3u * 0.25
    const lagSummary = {
      torToServer: { links: eff.torToServer, speed: 'Ethernet', throughput: 'Ethernet (fixed per link)', required: maxRackBandwidth },
      aggToTor: { links: eff.aggToTor, speed: 10, throughput: `${eff.aggToTor} x 10Gb = ${eff.aggToTor * 10}Gb`, required: maxRackBandwidth },
    }
    if (!skipCoreSwitch) {
      lagSummary.coreToAgg = { links: eff.coreToAgg, speed: QSFP_SPEED, throughput: `${eff.coreToAgg} x ${QSFP_SPEED}Gb = ${eff.coreToAgg * QSFP_SPEED}Gb`, required: totalBandwidth }
    }
    if (selectedGw) {
      const gwSpd = gwUplinkSpeed(selectedGw, gwPortFill, moduleTypes)
      if (skipCoreSwitch) {
        lagSummary.gwToAgg = { links: eff_gwToAgg, speed: gwSpd, throughput: `${eff_gwToAgg} x ${gwSpd}Gb = ${eff_gwToAgg * gwSpd}Gb`, required: totalBandwidth }
      } else {
        lagSummary.gwToCore = { links: eff.gwToCore, speed: gwSpd, throughput: `${eff.gwToCore} x ${gwSpd}Gb = ${eff.gwToCore * gwSpd}Gb`, required: totalBandwidth }
      }
    }

    // ── IOPS ──
    const totalIOPS = total7u * 12000 + total3u * 5000

    // ── Shopping List ──
    const shoppingList = []
    for (const t of SERVER_TYPES) {
      if (servers[t.key].count7u > 0) shoppingList.push({ item: `${t.label} 7U`, qty: servers[t.key].count7u, purchase: servers[t.key].count7u, unitPrice: SERVER_PRICES[t.key]['7u'] })
      if (servers[t.key].count3u > 0) shoppingList.push({ item: `${t.label} 3U`, qty: servers[t.key].count3u, purchase: servers[t.key].count3u, unitPrice: SERVER_PRICES[t.key]['3u'] })
    }
    shoppingList.push({ item: 'Lanberg Rack Cabinet 19" 47U', qty: totalRacks, purchase: totalRacks, unitPrice: RACK_PRICE })
    if (!skipCoreSwitch) {
      shoppingList.push({ item: '32 x QSFP+', qty: totalCores, purchase: totalCores, unitPrice: SWITCH_PRICES.core })
    }
    shoppingList.push({ item: '4 x QSFP+ 16 x SFP+/SFP28', qty: totalAggs, purchase: totalAggs, unitPrice: SWITCH_PRICES.agg })
    shoppingList.push({ item: '16 x 10Gbps RJ45', qty: totalTors, purchase: totalTors, unitPrice: SWITCH_PRICES.tor })
    for (const mod of [...SFP_MODULE_OPTIONS, ...QSFP_MODULE_OPTIONS]) {
      const qty = modules[mod.key] || 0
      if (qty > 0) {
        const packs = Math.ceil(qty / MODULE_PACK_SIZE)
        shoppingList.push({
          item: `5x ${mod.label}`,
          qty,
          purchase: ceilToPack(qty),
          unitPrice: mod.packPrice,
          packQty: packs,
          isModule: true,
        })
      }
    }
    const totalCost = shoppingList.reduce((s, r) => s + (r.isModule ? (r.packQty * r.unitPrice) : (r.purchase * r.unitPrice)), 0)

    // ── Topology data ──
    const topoCols = []
    const topoEdges = []
    const topoLagLabels = []

    if (selectedGw) {
      topoCols.push({
        key: 'gw', label: 'Gateway', color: '#06b6d4', bg: '#083344',
        nodes: [{ id: 'gw_1', label: selectedGw.label }]
      })
    }
    if (!skipCoreSwitch) {
      topoCols.push({
        key: 'core', label: 'Core Switches', color: '#ef4444', bg: '#450a0a',
        nodes: Array.from({ length: totalCores }, (_, i) => ({
          id: `core_${i}`, label: `Core ${i + 1}`, sub: `${CORE_QSFP_PORTS} QSFP`
        }))
      })
    }
    topoCols.push({
      key: 'agg', label: 'Aggregation  Switches', color: '#f97316', bg: '#431407',
      nodes: Array.from({ length: totalAggs }, (_, i) => ({
        id: `agg_${i}`, label: `Agg ${i + 1}`, sub: `${AGG_SFP_PORTS} SFP + ${AGG_QSFP_PORTS} QSFP`
      }))
    })
    const torGroupNodes = []
    if (redundancyEnabled && aggsPerPath > 0) {
      const torsPerPath = Math.ceil(totalTors / 2)
      let pathAssigned = 0
      for (let p = 0; p < aggsPerPath; p++) {
        const pathCount = Math.min(torsPerAgg, torsPerPath - pathAssigned)
        if (pathCount > 0) {
          const rackCount = pathCount
          torGroupNodes.push({ id: `tg_${p}`, label: `${rackCount}\u00d72 Racks`, sub: `2 Top of Rack Switches per rack`, aggA: p, aggB: p + aggsPerPath })
          pathAssigned += pathCount
        }
      }
    } else {
      let torAssigned = 0
      for (let ai = 0; ai < totalAggs; ai++) {
        const count = Math.min(torsPerAgg, totalTors - torAssigned)
        if (count > 0) {
          torGroupNodes.push({ id: `tg_${ai}`, label: `${count}\u00d7 Switches`, sub: `${TOR_PORTS} Ethernet ports each`, aggA: ai })
          torAssigned += count
        }
      }
    }
    topoCols.push({ key: 'tor', label: 'Top of Rack Switches', color: '#6b7280', bg: '#1f2937', nodes: torGroupNodes })

    if (selectedGw) {
      if (skipCoreSwitch) {
        for (let ai = 0; ai < totalAggs; ai++) topoEdges.push({ from: 'gw_1', to: `agg_${ai}`, color: '#06b6d4' })
      } else {
        for (let ci = 0; ci < totalCores; ci++) topoEdges.push({ from: 'gw_1', to: `core_${ci}`, color: '#06b6d4' })
      }
    }
    if (!skipCoreSwitch) {
      if (redundancyEnabled && aggsPerPath > 0) {
        const coresPerPath = Math.ceil(totalCores / 2)
        for (let ai = 0; ai < aggsPerPath; ai++) {
          topoEdges.push({ from: `core_${ai % coresPerPath}`, to: `agg_${ai}`, color: '#ef4444' })
        }
        for (let ai = 0; ai < aggsPerPath; ai++) {
          topoEdges.push({ from: `core_${coresPerPath + (ai % coresPerPath)}`, to: `agg_${ai + aggsPerPath}`, color: '#ef4444' })
        }
      } else {
        for (let ai = 0; ai < totalAggs; ai++) topoEdges.push({ from: `core_${ai % totalCores}`, to: `agg_${ai}`, color: '#ef4444' })
      }
    }
    for (const tg of torGroupNodes) {
      topoEdges.push({ from: `agg_${tg.aggA}`, to: tg.id, color: '#f97316' })
      if (tg.aggB !== undefined) topoEdges.push({ from: `agg_${tg.aggB}`, to: tg.id, color: '#f97316' })
    }

    if (selectedGw) {
      const gwSpd = gwUplinkSpeed(selectedGw, gwPortFill, moduleTypes)
      if (skipCoreSwitch) {
        topoLagLabels.push({ label: `${eff_gwToAgg}\u00d7 ${gwSpd}Gb = ${eff_gwToAgg * gwSpd}Gb`, color: '#06b6d4' })
      } else {
        topoLagLabels.push({ label: `${eff.gwToCore}\u00d7 ${gwSpd}Gb = ${eff.gwToCore * gwSpd}Gb`, color: '#06b6d4' })
      }
    }
    if (!skipCoreSwitch) {
      topoLagLabels.push({ label: `${eff.coreToAgg}\u00d7 ${QSFP_SPEED}Gb = ${eff.coreToAgg * QSFP_SPEED}Gb`, color: '#ef4444' })
    }
    topoLagLabels.push({ label: `${eff.aggToTor}\u00d7 10Gb = ${eff.aggToTor * 10}Gb`, color: '#f97316' })

    return {
      servers, totalServers, total3u, total7u, totalIOPS, totalIOPSReq: totalIOPSRequested, totalBandwidth,
      selectedGateway: selectedGw, totalGateways, gwMaxThroughput, gwInsufficient,
      effectiveUplinks: eff,
      rackList, totalRacks,
      torsPerRack, totalTors, serversPerTor,
      totalAggs, torsPerAgg,
      totalCores,
      modules, lagSummary,
      shoppingList, totalCost,
      topoData: { columns: topoCols, edges: topoEdges, lagLabels: topoLagLabels },
    }
  }, [iopsInputs, gatewayType, redundancyEnabled, skipCoreSwitch, mixedRacks, dedicatedNetworkRack, moduleTypes, rackPreset, gwPortFill])
}
