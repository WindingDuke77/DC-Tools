// Devices the 1.2 service requests need. One router and one firewall serve the whole data centre; redundancy
// doubles them (routers sharing an ASN, firewalls sharing a cluster IP).
export function planServices(customers, redundancy) {
  const subnet = customers.filter((c) => c.subnetRequest).map((c) => c.name)
  const internet = customers.filter((c) => c.internetRequest).map((c) => c.name)
  const each = redundancy ? 2 : 1
  return {
    subnet, internet,
    routers: subnet.length || internet.length ? each : 0,
    firewalls: internet.length ? each : 0,
  }
}
