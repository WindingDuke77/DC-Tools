import { useState } from 'react'
import { NUM, PANEL, QUIET, TD, TH, coins } from '../ui.js'

const asText = (result) => [
  ...result.shopping.map((r) => `${r.packs ? `${r.packs} pack${r.packs === 1 ? '' : 's'}` : r.qty} x ${r.name}: ${coins(r.total)}`),
  `Total: ${coins(result.totals.cost)}`,
].join('\n')

export default function ShoppingTab({ result }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(asText(result)).then(() => {
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }).catch(() => {})
  const { cables } = result
  return (
    <section className={`${PANEL} overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-800">
        <p className="text-sm text-gray-300">Modules come in packs of five; the list buys whole packs.</p>
        <button onClick={copy} className={QUIET}>{copied ? 'Copied' : 'Copy as text'}</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-800">
              <th className={TH}>Item</th><th className={`${TH} text-right`}>Needed</th><th className={`${TH} text-right`}>Buy</th>
              <th className={`${TH} text-right`}>Price</th><th className={`${TH} text-right`}>Total</th><th className={`${TH} text-right`}>Unlocks at</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800">
            {result.shopping.map((r) => (
              <tr key={r.key}>
                <td className={TD}>{r.name}</td>
                <td className={`${TD} ${NUM}`}>{r.qty}</td>
                <td className={`${TD} ${NUM} whitespace-nowrap`}>{r.packs ? `${r.packs} pack${r.packs === 1 ? '' : 's'}` : r.buy}</td>
                <td className={`${TD} ${NUM}`}>{coins(r.unitPrice)}</td>
                <td className={`${TD} ${NUM} font-semibold`}>{coins(r.total)}</td>
                <td className={`${TD} ${NUM} whitespace-nowrap text-gray-400`}>{r.unlockXp ? `${r.unlockXp.toLocaleString('en-GB')} XP` : 'Start'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-gray-700 bg-gray-800/40">
              <td className={`${TD} font-semibold`} colSpan={4}>Total</td>
              <td className={`${TD} ${NUM} font-bold text-base text-emerald-300`}>{coins(result.totals.cost)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="px-4 py-2.5 text-xs text-gray-400 border-t border-gray-800 tabular-nums">
        Cables are sold by the spool and are not priced here. This plan runs {cables.copper ?? 0} copper, {cables.fibre ?? 0} fibre and {cables.qsfp ?? 0} four-lane fibre cables.
      </p>
    </section>
  )
}
