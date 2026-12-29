import { NUM, PANEL, SERVER_COLOURS, TD, TH, coins } from '../ui.js'

const mix = (s) => [s.n7 && `${s.n7} x 7U`, s.n3 && `${s.n3} x 3U`].filter(Boolean).join(' + ')

export default function PlanTab({ result }) {
  return (
    <div className="space-y-4">
      {result.customers.map((c, i) => (
        <section key={i} className={`${PANEL} overflow-hidden`}>
          <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3 border-b border-gray-800">
            <h3 className="text-base font-semibold text-gray-100">{c.name}</h3>
            <p className="text-sm text-gray-400 tabular-nums">
              {c.basePorts}-port base, {c.gbit.toFixed(1)} Gbit/s
              {c.reputation > 0 && `, ${c.reputation.toLocaleString('en-GB')} reputation to sign`}
              {c.finePerHour > 0 && `, fine ${coins(c.finePerHour)} per hour of downtime`}
            </p>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-800">
                  <th className={TH}>App</th><th className={`${TH} text-right`}>Needs</th><th className={TH}>Servers</th>
                  <th className={`${TH} text-right`}>Delivers</th><th className={`${TH} text-right`}>IPs used</th>
                  <th className={`${TH} text-right`}>Gbit/s</th><th className={`${TH} text-right`}>Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800">
                {c.apps.map((app) => (
                  <tr key={app.type}>
                    <td className={`${TD} whitespace-nowrap`}>
                      <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-sm mr-2" style={{ backgroundColor: SERVER_COLOURS[app.type] }} />
                      {app.label}
                    </td>
                    <td className={`${TD} ${NUM}`}>{app.iops.toLocaleString('en-GB')}</td>
                    <td className={`${TD} whitespace-nowrap`}>{mix(app.servers)}</td>
                    <td className={`${TD} ${NUM}`}>{app.servers.iops.toLocaleString('en-GB')}</td>
                    <td className={`${TD} ${NUM} ${app.servers.overIps ? 'text-red-300' : ''}`}>
                      {app.servers.count} of {app.usableIps}{app.servers.overIps && ' (too many)'}
                    </td>
                    <td className={`${TD} ${NUM}`}>{app.gbit.toFixed(2)}</td>
                    <td className={`${TD} ${NUM}`}>{coins(app.servers.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {c.apps.length > 1 && (
            <p className="px-4 py-2.5 text-xs text-gray-400 border-t border-gray-800">
              Each app has its own subnet and VLAN. Give every server an IP inside its app's subnet.
            </p>
          )}
        </section>
      ))}
    </div>
  )
}
