// Refreshes src/data/game.json from the installed game, through datacenter-mcp's export
// (https://github.com/WindingDuke77/datacenter-mcp). Run it after a game update:
//
//   DATACENTER_MCP_DIR=/path/to/datacenter-mcp npm run sync-game-data
//
// Two things are not in the game files and are kept from the existing file: each customer's icon file name and
// the usable IPs of each app's subnet.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../src/data/game.json', import.meta.url))
const mcp = process.env.DATACENTER_MCP_DIR
if (!mcp || !fs.existsSync(path.join(mcp, 'src', 'export.js'))) {
  console.error('Set DATACENTER_MCP_DIR to a checkout of datacenter-mcp (the folder that holds src/export.js).')
  process.exit(1)
}

const fresh = JSON.parse(execFileSync(process.execPath, [path.join(mcp, 'src', 'export.js')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
if (!Array.isArray(fresh.customers) || !fresh.customers.length || !fresh.servers || !fresh.switches) {
  console.error('The export does not look like game data; nothing written.')
  process.exit(1)
}

const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { customers: [] }
for (const customer of fresh.customers) {
  const kept = old.customers.find((c) => c.id === customer.id)
  customer.icon = kept?.icon ?? null
  for (const [type, app] of Object.entries(customer.apps)) app.usableIps = kept?.apps?.[type]?.usableIps ?? null
}

// One line per leaf value that changed, so a game update shows up as a readable list.
const changes = []
const brief = (value) => { const text = JSON.stringify(value) ?? 'nothing'; return text.length > 80 ? `${text.slice(0, 77)}...` : text }
const walk = (a, b, where) => {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[key], b[key], where ? `${where}.${key}` : key)
  } else if (JSON.stringify(a) !== JSON.stringify(b)) changes.push(`${where}: ${brief(a)} -> ${brief(b)}`)
}
walk(old, fresh, '')

fs.mkdirSync(path.dirname(file), { recursive: true })
fs.writeFileSync(file, `${JSON.stringify(fresh, null, 1)}\n`)
console.log(`Wrote ${path.relative(process.cwd(), file)} from game build ${fresh.source?.buildId}: ${changes.length} value${changes.length === 1 ? '' : 's'} changed.`)
for (const line of changes.slice(0, 60)) console.log(`  ${line}`)
if (changes.length > 60) console.log(`  and ${changes.length - 60} more`)
const blank = fresh.customers.flatMap((c) => Object.entries(c.apps).filter(([, app]) => !app.usableIps).map(([type]) => `${c.name} ${type}`))
if (blank.length) console.log(`No usable IP count for: ${blank.join(', ')}. The planner estimates these from the app's size.`)
