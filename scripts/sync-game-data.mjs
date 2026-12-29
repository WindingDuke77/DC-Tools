// Checks DC-Tools' game data against an installed copy of Data Center, through the
// datacenter-mcp server (https://github.com/WindingDuke77/datacenter-mcp).
//
//   npm run sync-game-data            report differences, exit 1 if there are any
//   npm run sync-game-data -- --write also update public/companies.json
//
// Prices live in code (constants.js, san.js), so those are reported, not rewritten.
// Server location: env DATACENTER_MCP, or ../datacenter-mcp next to this repo.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import * as constants from '../src/components/rack-calculator/constants.js'
import { SAN_DISKS } from '../src/components/rack-calculator/san.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const server = process.env.DATACENTER_MCP || path.join(root, '..', 'datacenter-mcp', 'src', 'index.js')
const write = process.argv.includes('--write')
if (!fs.existsSync(server)) {
  console.error(`datacenter-mcp not found at ${server}. Clone it next to this repo or set DATACENTER_MCP.`)
  process.exit(2)
}

// MCP over stdio is one JSON-RPC message per line.
async function callTool(name) {
  const child = spawn(process.execPath, [server], { stdio: ['pipe', 'pipe', 'inherit'] })
  const pending = new Map()
  let buffer = '', nextId = 0
  child.stdout.on('data', (chunk) => {
    buffer += chunk
    for (let i; (i = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, i).trim()
      buffer = buffer.slice(i + 1)
      if (!line) continue
      const message = JSON.parse(line)
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    }
  })
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, resolve)
    child.once('exit', () => reject(new Error('datacenter-mcp exited before answering')))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  try {
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dc-tools-sync', version: '1' } })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    const reply = await request('tools/call', { name, arguments: {} })
    if (reply.error || reply.result.isError) throw new Error(reply.error?.message || reply.result.content[0].text)
    return JSON.parse(reply.result.content[0].text)
  } finally {
    child.kill()
  }
}

const game = await callTool('export_dc_tools_data')
const diffs = []

// ── Customers: IOPS per server type and reputation, matched by id ──
const companiesFile = path.join(root, 'public', 'companies.json')
const companies = JSON.parse(fs.readFileSync(companiesFile, 'utf8'))
if (companies.length !== game.customers.length) diffs.push(`customer count: tool ${companies.length}, game ${game.customers.length}`)
let customerEdits = 0
for (const g of game.customers) {
  const c = companies.find((x) => x.id === g.id)
  if (!c) { diffs.push(`customer ${g.id} "${g.name}" is missing from companies.json`); continue }
  if (c.rep !== g.rep) {
    diffs.push(`${c.name}: reputation tool ${c.rep}, game ${g.rep}`)
    if (write) { c.rep = g.rep; customerEdits++ }
  }
  for (const type of Object.keys(g.requirements)) {
    const have = c.requirements[type]?.iops, want = g.requirements[type].iops
    if (have !== want) {
      diffs.push(`${c.name}: ${type} IOPS tool ${have}, game ${want}`)
      if (write && c.requirements[type]) { c.requirements[type].iops = want; customerEdits++ }
    }
  }
}
if (customerEdits > 0) fs.writeFileSync(companiesFile, JSON.stringify(companies, null, 2) + '\n')

// ── Prices: [what, value in the tool, value in the game] ──
const p = game.prices
const prices = [
  ['RACK_PRICE', constants.RACK_PRICE, p.RACK_PRICE],
  ['ROUTER_PRICE', constants.ROUTER_PRICE, p.ROUTER_PRICE],
  ['FIREWALL_PRICE', constants.FIREWALL_PRICE, p.FIREWALL_PRICE],
  ['SWITCH_PRICES.tor', constants.SWITCH_PRICES.tor, p.SWITCH_PRICES.tor],
  ['SWITCH_PRICES.core', constants.SWITCH_PRICES.core, p.SWITCH_PRICES.core],
  ['SWITCH_PRICES.agg', constants.SWITCH_PRICES.agg, p.SWITCH_PRICES.agg],
  ['MODULE_PRICES.sfp_pack', constants.MODULE_PRICES.sfp_pack, p.MODULE_PRICES.sfp_pack],
  ['MODULE_PRICES.qsfp_pack', constants.MODULE_PRICES.qsfp_pack, p.MODULE_PRICES.qsfp_pack],
  ['SAN_PRICES.storageBox', constants.SAN_PRICES.storageBox, p.STORAGE_PRICES.box],
  ['SAN_PRICES.hba', constants.SAN_PRICES.hba, p.STORAGE_PRICES.hba],
  ['SAN_PRICES.sanSwitch', constants.SAN_PRICES.sanSwitch, p.STORAGE_PRICES.switch],
  ...Object.entries(constants.SERVER_PRICES).flatMap(([type, sizes]) =>
    Object.entries(sizes).map(([size, price]) => [`SERVER_PRICES.${type}.${size}`, price, p.SERVER_PRICES[type]?.[size]])),
  ...SAN_DISKS.map((d) => [`SAN_DISKS ${d.label}`, d.price, p.STORAGE_PRICES.disks[d.label]]),
]
let priceDiffs = 0
for (const [what, tool, inGame] of prices) {
  if (tool !== inGame) { diffs.push(`${what}: tool ${tool}, game ${inGame}`); priceDiffs++ }
}

console.log(`Checked ${game.customers.length} customers and ${prices.length} prices against the game.`)
for (const d of diffs) console.log('  - ' + d)
if (customerEdits > 0) console.log(`Updated ${customerEdits} value${customerEdits !== 1 ? 's' : ''} in public/companies.json.`)
if (priceDiffs > 0) console.log('Prices are in constants.js and san.js: change them by hand.')
if (diffs.length === 0) console.log('Everything matches.')
// With --write, customer values are fixed in place, so only price differences still count as a failure.
process.exit((write ? priceDiffs : diffs.length) > 0 ? 1 : 0)
