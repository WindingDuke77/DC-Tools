import { useMemo } from 'react'
import {
  RACK_TOTAL_U, SWITCH_RESERVED_U, CORE_SWITCH_U, AGG_SWITCH_U,
  SERVER_TYPES, TOR_PORTS, AGG_SFP_PORTS, AGG_QSFP_PORTS,
  CORE_QSFP_PORTS, QSFP_SPEED, GATEWAY_TYPES, SFP_MODULE_OPTIONS,
  MODULE_PACK_SIZE, SERVER_PRICES, SWITCH_PRICES, RACK_PRICE,
  GATEWAY_PRICES, MODULE_PRICES, RACK_7U_PER, RACK_3U_PER, RACK_PRESETS,
  ROUTER_PRICE, FIREWALL_PRICE, SAN_PRICES,
} from './constants'
import { planSan, SAN_DISKS } from './san'
import { num, ceilToPack, getSfpSpeed, buildRack } from './helpers'

export default function useRackCalculator({ iopsInputs, gatewayType, redundancyEnabled, skipCoreSwitch, directToTor, mixedRacks, dedicatedNetworkRack, moduleTypes, rackPreset, extras }) {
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
        const gwSpd = selectedGw.corePortType === 'sfp' ? getSfpSpeed(moduleTypes.gwToCore) : QSFP_SPEED
        gwToCoreLinks = Math.min(Math.max(1, Math.ceil(totalBandwidth / gwSpd)), selectedGw.maxUplinks)
      }
    }
    if (selectedGw) {
      const gwSpd = selectedGw.corePortType === 'sfp' ? getSfpSpeed(moduleTypes.gwToCore) : QSFP_SPEED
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
    if (directToTor) {
      torsPerAgg = 0
      totalAggs = 0
    } else if (redundancyEnabled) {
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
    if (directToTor) {
      // Gateway SFP ports (RJ45 modules) cable straight into the 16 x RJ45 switches, one 10Gb uplink each.
      totalCores = 0
      gwToCoreLinks = 0
      if (selectedGw) {
        gwMaxThroughput = selectedGw.sfpPorts * 10
        gwInsufficient = totalTors > selectedGw.sfpPorts
      }
    } else if (skipCoreSwitch) {
      totalCores = 0
      if (selectedGw) {
        const gwSpd = selectedGw.corePortType === 'sfp' ? getSfpSpeed(moduleTypes.gwToCore) : QSFP_SPEED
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
      gwToCore: skipCoreSwitch || directToTor ? 0 : gwToCoreLinks,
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

    // ── Extras: routers, firewalls and SAN storage (service requests) ──
    const routers = num(extras?.routers)
    const firewalls = num(extras?.firewalls)
    const sanDisk = SAN_DISKS.find(d => d.key === extras?.disk) || SAN_DISKS[SAN_DISKS.length - 1]
    const san = planSan(num(extras?.sanTB), sanDisk.tb)
    // HBA cards only fit System X and RISC servers, one per server.
    const sanWarning = !!san && san.hbaCards > servers.system.total + servers.risc.total

    // ── Place switches and extras into racks ──
    const devicesToPlace = []
    const add = (field, count, u = 1) => { for (let i = 0; i < count; i++) devicesToPlace.push({ field, u }) }
    add('coreSwitches', totalCores, CORE_SWITCH_U)
    add('aggSwitches', totalAggs, AGG_SWITCH_U)
    if (preset.noSwitch) add('torSwitches', totalTors, SWITCH_RESERVED_U)
    add('routers', routers)
    add('firewalls', firewalls)
    if (san) {
      add('sanSwitches', san.sanSwitches)
      add('storageBoxes', san.boxes, 3)
    }

    const place = (rack, dev) => {
      rack[dev.field] = (rack[dev.field] || 0) + 1
      rack.usedU += dev.u
      rack.freeU -= dev.u
    }
    const netRacks = []
    const placeInNetRack = (dev) => {
      let nr = netRacks[netRacks.length - 1]
      if (!nr || nr.freeU < dev.u) {
        nr = {
          label: 'Network', servers: [], count7u: 0, count3u: 0,
          totalServers: 0, usedU: 0, freeU: RACK_TOTAL_U,
          torCount: 0, torU: 0, coreSwitches: 0, aggSwitches: 0, torSwitches: 0,
        }
        netRacks.push(nr)
      }
      place(nr, dev)
    }
    if (dedicatedNetworkRack || preset.noSwitch) {
      devicesToPlace.forEach(placeInNetRack)
    } else {
      // Fill free space in the server racks first; whatever is left gets a network rack.
      let idx = 0
      for (const rack of rackList) {
        while (idx < devicesToPlace.length && rack.freeU >= devicesToPlace[idx].u) place(rack, devicesToPlace[idx++])
        if (idx >= devicesToPlace.length) break
      }
      devicesToPlace.slice(idx).forEach(placeInNetRack)
    }
    rackList.unshift(...netRacks)
    const totalRacks = rackList.length

    // ── Module Calculations ──
    const modules = { sfp_10g_smf: 0, sfp_25g_smf: 0, sfp_10g_eth: 0, qsfp_40g_mmf: 0 }
    // One RJ45 SFP per switch uplink: in the Aggregation switches, or in the gateway when it connects directly.
    modules.sfp_10g_eth += totalTors * eff.aggToTor
    if (!skipCoreSwitch && !directToTor) {
      const coreToAggTotalLinks = totalAggs * eff.coreToAgg
      modules.qsfp_40g_mmf += coreToAggTotalLinks * 2
    }
    if (selectedGw && !directToTor) {
      if (skipCoreSwitch) {
        const gwUp = Math.min(eff_gwToAgg, selectedGw.maxUplinks)
        if (selectedGw.corePortType === 'sfp') {
          modules[moduleTypes.gwToCore] = (modules[moduleTypes.gwToCore] || 0) + gwUp
        } else {
          modules.qsfp_40g_mmf += gwUp * 2
        }
      } else {
        const gwUp = Math.min(eff.gwToCore, selectedGw.maxUplinks)
        if (selectedGw.corePortType === 'sfp') {
          modules[moduleTypes.gwToCore] = (modules[moduleTypes.gwToCore] || 0) + gwUp
          modules.qsfp_40g_mmf += gwUp
        } else {
          modules.qsfp_40g_mmf += gwUp * 2
        }
      }
    }

    // ── Throughput / LAG ──
    const maxRackBandwidth = per7u * 0.6 + per3u * 0.25
    const lagSummary = {
      torToServer: { links: eff.torToServer, speed: 'Ethernet', throughput: 'Ethernet (fixed per link)', required: maxRackBandwidth },
      aggToTor: { links: eff.aggToTor, speed: 10, throughput: `${eff.aggToTor} x 10Gb = ${eff.aggToTor * 10}Gb`, required: maxRackBandwidth },
    }
    if (!skipCoreSwitch && !directToTor) {
      lagSummary.coreToAgg = { links: eff.coreToAgg, speed: QSFP_SPEED, throughput: `${eff.coreToAgg} x ${QSFP_SPEED}Gb = ${eff.coreToAgg * QSFP_SPEED}Gb`, required: totalBandwidth }
    }
    if (selectedGw && !directToTor) {
      const gwSpd = selectedGw.corePortType === 'sfp' ? getSfpSpeed(moduleTypes.gwToCore) : QSFP_SPEED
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
    if (!skipCoreSwitch && !directToTor) {
      shoppingList.push({ item: '32 x QSFP+', qty: totalCores, purchase: totalCores, unitPrice: SWITCH_PRICES.core })
    }
    if (!directToTor) shoppingList.push({ item: '4 x QSFP+ 16 x SFP+/SFP28', qty: totalAggs, purchase: totalAggs, unitPrice: SWITCH_PRICES.agg })
    shoppingList.push({ item: '16 x 10Gbps RJ45', qty: totalTors, purchase: totalTors, unitPrice: SWITCH_PRICES.tor })
    if (routers > 0) shoppingList.push({ item: 'Router', qty: routers, purchase: routers, unitPrice: ROUTER_PRICE })
    if (firewalls > 0) shoppingList.push({ item: 'Firewall', qty: firewalls, purchase: firewalls, unitPrice: FIREWALL_PRICE })
    if (san) {
      shoppingList.push({ item: 'Storage Box 3U', qty: san.boxes, purchase: san.boxes, unitPrice: SAN_PRICES.storageBox })
      shoppingList.push({ item: `Storage Disk ${sanDisk.label}`, qty: san.disks, purchase: san.disks, unitPrice: sanDisk.price })
      shoppingList.push({ item: 'Storage Switch 16 x Fiber', qty: san.sanSwitches, purchase: san.sanSwitches, unitPrice: SAN_PRICES.sanSwitch })
      shoppingList.push({ item: 'Storage HBA Card', qty: san.hbaCards, purchase: san.hbaCards, unitPrice: SAN_PRICES.hba })
    }
    for (const mod of SFP_MODULE_OPTIONS) {
      if (modules[mod.key] > 0) {
        const packs = Math.ceil(modules[mod.key] / MODULE_PACK_SIZE)
        shoppingList.push({ item: '5x SFP+ Modules RJ45 10Gbps', qty: modules[mod.key], purchase: ceilToPack(modules[mod.key]), unitPrice: MODULE_PRICES.sfp_pack, packQty: packs, isModule: true })
      }
    }
    if (modules.qsfp_40g_mmf > 0) {
      const packs = Math.ceil(modules.qsfp_40g_mmf / MODULE_PACK_SIZE)
      shoppingList.push({ item: '5x QSFP+ Module Fiber', qty: modules.qsfp_40g_mmf, purchase: ceilToPack(modules.qsfp_40g_mmf), unitPrice: MODULE_PRICES.qsfp_pack, packQty: packs, isModule: true })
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
    if (!skipCoreSwitch && !directToTor) {
      topoCols.push({
        key: 'core', label: 'Core Switches', color: '#ef4444', bg: '#450a0a',
        nodes: Array.from({ length: totalCores }, (_, i) => ({
          id: `core_${i}`, label: `Core ${i + 1}`, sub: `${CORE_QSFP_PORTS} QSFP`
        }))
      })
    }
    if (!directToTor) topoCols.push({
      key: 'agg', label: 'Aggregation  Switches', color: '#f97316', bg: '#431407',
      nodes: Array.from({ length: totalAggs }, (_, i) => ({
        id: `agg_${i}`, label: `Agg ${i + 1}`, sub: `${AGG_SFP_PORTS} SFP + ${AGG_QSFP_PORTS} QSFP`
      }))
    })
    const torGroupNodes = []
    if (directToTor) {
      torGroupNodes.push({ id: 'tg_0', label: `${totalTors}\u00d7 Switches`, sub: `${TOR_PORTS} Ethernet ports each` })
    } else if (redundancyEnabled && aggsPerPath > 0) {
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

    if (selectedGw && directToTor) {
      topoEdges.push({ from: 'gw_1', to: 'tg_0', color: '#06b6d4' })
    } else if (selectedGw) {
      if (skipCoreSwitch) {
        for (let ai = 0; ai < totalAggs; ai++) topoEdges.push({ from: 'gw_1', to: `agg_${ai}`, color: '#06b6d4' })
      } else {
        for (let ci = 0; ci < totalCores; ci++) topoEdges.push({ from: 'gw_1', to: `core_${ci}`, color: '#06b6d4' })
      }
    }
    if (!skipCoreSwitch && !directToTor) {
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
      if (tg.aggA !== undefined) topoEdges.push({ from: `agg_${tg.aggA}`, to: tg.id, color: '#f97316' })
      if (tg.aggB !== undefined) topoEdges.push({ from: `agg_${tg.aggB}`, to: tg.id, color: '#f97316' })
    }

    if (selectedGw && !directToTor) {
      const gwSpd = selectedGw.corePortType === 'sfp' ? getSfpSpeed(moduleTypes.gwToCore) : QSFP_SPEED
      if (skipCoreSwitch) {
        topoLagLabels.push({ label: `${eff_gwToAgg}\u00d7 ${gwSpd}Gb = ${eff_gwToAgg * gwSpd}Gb`, color: '#06b6d4' })
      } else {
        topoLagLabels.push({ label: `${eff.gwToCore}\u00d7 ${gwSpd}Gb = ${eff.gwToCore * gwSpd}Gb`, color: '#06b6d4' })
      }
    }
    if (!skipCoreSwitch && !directToTor) {
      topoLagLabels.push({ label: `${eff.coreToAgg}\u00d7 ${QSFP_SPEED}Gb = ${eff.coreToAgg * QSFP_SPEED}Gb`, color: '#ef4444' })
    }
    topoLagLabels.push({ label: `${eff.aggToTor}\u00d7 10Gb = ${eff.aggToTor * 10}Gb`, color: '#f97316' })

    return {
      servers, totalServers, total3u, total7u, totalIOPS, totalIOPSReq: totalIOPSRequested, totalBandwidth,
      selectedGateway: selectedGw, totalGateways, gwMaxThroughput, gwInsufficient,
      effectiveUplinks: eff,
      rackList, totalRacks,
      // rackList gained the network racks at the front; keep this list lined up with it
      torsPerRack: [...netRacks.map(() => 0), ...torsPerRack], totalTors, serversPerTor,
      directToTor: !!directToTor, routers, firewalls, san, sanDisk, sanWarning,
      totalAggs, torsPerAgg,
      totalCores,
      modules, lagSummary,
      shoppingList, totalCost,
      topoData: { columns: topoCols, edges: topoEdges, lagLabels: topoLagLabels },
    }
  }, [iopsInputs, gatewayType, redundancyEnabled, skipCoreSwitch, directToTor, mixedRacks, dedicatedNetworkRack, moduleTypes, rackPreset, extras])
}
