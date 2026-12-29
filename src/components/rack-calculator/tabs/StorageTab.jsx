import { PANEL } from '../ui.js'

const Fact = ({ label, value }) => (
  <div>
    <dt className="text-xs text-gray-400">{label}</dt>
    <dd className="text-base font-semibold text-gray-100 tabular-nums">{value}</dd>
  </div>
)

export default function StorageTab({ result, game }) {
  const s = game.storage
  const withStorage = result.customers.filter((c) => c.storage)
  return (
    <div className="space-y-4">
      {withStorage.length === 0 && (
        <section className={`${PANEL} p-4 text-sm text-gray-300`}>
          No storage planned. When a customer sends a storage request, enter the TB it asks for on that customer in the left panel.
          Storage requests are for System X and RISC apps.
        </section>
      )}
      {withStorage.map((c, i) => (
        <section key={i} className={`${PANEL} p-4`}>
          <h3 className="text-base font-semibold text-gray-100 mb-3">{c.name}: {c.storage.tb.toLocaleString('en-GB')} TB</h3>
          <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <Fact label="Storage boxes" value={c.storage.boxes} />
            <Fact label="Disks per box" value={c.storage.disks ? `${c.storage.disks.count} x ${c.storage.disks.disk.name.replace(/^storage disk /i, '')}` : 'None fits'} />
            <Fact label="Servers with an HBA" value={c.storage.hbas} />
            <Fact label="Storage switches" value={c.storage.fabrics > 1 ? `${c.storage.switches} in 2 fabrics` : c.storage.switches} />
            <Fact label="ISL trunks" value={c.storage.islTrunks} />
            <Fact label="Fibre cables" value={c.storage.fibreCables} />
          </dl>
          <p className="text-sm text-gray-300 mt-3">Assign up to {Math.floor(c.storage.perServerTB)} TB to each of those servers in the storage box settings.</p>
        </section>
      ))}
      <section className={`${PANEL} p-4`}>
        <h3 className="text-sm font-semibold text-gray-200 mb-2">The game's storage rules</h3>
        <ul className="text-sm text-gray-300 space-y-1 list-disc pl-5">
          <li>Every assigned TB needs {s.gbitPerTB} Gbit/s. One HBA card ({s.hba.ports} x {s.hba.portGbit} Gbit) carries {s.hba.ports * s.hba.portGbit} TB; one box ({s.box.ports} x {s.box.portGbit} Gbit) carries {s.box.ports * s.box.portGbit} TB.</li>
          <li>With {s.minDisksForRaid} or more disks, the space of {s.parityDisks} disks is kept for parity and the rest counts {s.dataReductionRatio} times. With fewer there is no protection and no data reduction.</li>
          <li>HBA cards fit System X and RISC servers only, one per server. SAN ports take fibre cables with no module, and never connect to the LAN.</li>
        </ul>
      </section>
    </div>
  )
}
