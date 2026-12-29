import { DEVICE_COLOURS, NUM, PANEL, TD, TH } from '../ui.js'

const CABLE = { copper: 'Copper', fibre: 'Fibre', qsfp: 'Four-lane fibre' }

function Tier({ colour, title, detail }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-gray-800 bg-gray-950 px-4 py-3">
      <span aria-hidden="true" className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: colour }} />
      <div>
        <p className="text-sm font-medium text-gray-100">{title}</p>
        {detail && <p className="text-xs text-gray-400">{detail}</p>}
      </div>
    </div>
  )
}

export default function NetworkTab({ result, game }) {
  const { network, services, customers } = result
  const sw = game.switches
  const tiers = [
    { colour: '#94a3b8', title: customers.length === 1 ? `${customers[0].name} base` : `${customers.length} customer bases`, detail: `${network.totalGbit.toFixed(1)} Gbit/s in total` },
    network.core && { colour: DEVICE_COLOURS.core, title: `${network.core} x core switch`, detail: sw.core.name },
    network.aggregation && { colour: DEVICE_COLOURS.aggregation, title: `${network.aggregation} x aggregation switch`, detail: sw.aggregation.name },
    { colour: DEVICE_COLOURS.access, title: `${network.access} x access switch`, detail: `${sw.access.name}, in the server racks` },
    { colour: '#eab308', title: `${result.totals.servers} servers`, detail: `Two ${game.serverPortGbit} Gbit ports each` },
  ].filter(Boolean)
  const explain = {
    direct: 'Small enough to plug the access switches straight into the customer base.',
    aggregated: 'One aggregation switch collects the access switches and feeds the customer bases.',
    core: 'Aggregation switches collect the access switches; core switches join them and feed the customer bases.',
  }[network.mode]

  return (
    <div className="space-y-4">
      <section className={`${PANEL} p-4`}>
        <p className="text-sm text-gray-300 mb-4">{explain}</p>
        <div className="grid gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <ol className="space-y-2">
            {tiers.map((tier, i) => <li key={i}><Tier {...tier} /></li>)}
          </ol>
          {(services.routers > 0 || services.firewalls > 0) && (
            <ul className="space-y-2 content-start">
              {services.routers > 0 && <li><Tier colour={DEVICE_COLOURS.router} title={`${services.routers} x router`} detail={`For ${[...new Set([...services.subnet, ...services.internet])].join(', ')}`} /></li>}
              {services.firewalls > 0 && <li><Tier colour={DEVICE_COLOURS.firewall} title={`${services.firewalls} x firewall`} detail="Between the routed subnet and the Internet device, allowing the app's TCP ports" /></li>}
            </ul>
          )}
        </div>
      </section>

      <section className={`${PANEL} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-800">
                <th className={TH}>From</th><th className={TH}>To</th><th className={`${TH} text-right`}>Cables</th><th className={TH}>Cable</th>
                <th className={`${TH} text-right`}>Speed each</th><th className={TH}>Module</th><th className={`${TH} text-right`}>Load</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800">
              {network.links.map((l, i) => (
                <tr key={i}>
                  <td className={TD}>{l.from}</td>
                  <td className={TD}>{l.to}</td>
                  <td className={`${TD} ${NUM} whitespace-nowrap`}>{l.count}{l.lacp ? ` (LACP ${l.lacp})` : ''}</td>
                  <td className={`${TD} whitespace-nowrap`}>{CABLE[l.medium]}</td>
                  <td className={`${TD} ${NUM} whitespace-nowrap`}>{l.gbit} Gbit</td>
                  <td className={`${TD} whitespace-nowrap`}>{l.module ? game.modules[l.module].name : 'None'}</td>
                  <td className={`${TD} ${NUM} whitespace-nowrap`}>{l.load ? `${l.load.toFixed(1)} of ${l.count * l.gbit} Gbit/s` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 text-xs text-gray-400 border-t border-gray-800">
          Where several cables join the same two devices, select their ports in the switch settings and create an LACP group, so their speeds add up.
        </p>
      </section>
    </div>
  )
}
