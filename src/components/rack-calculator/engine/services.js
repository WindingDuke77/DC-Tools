// What the game asks of the customer signed in a given place (first = 1). Requests follow the order customers are
// signed, not which customer it is. apps: { type: iops }. Storage is the most the game asks: a save shows it skips
// some apps, and why is not known.
export function requestsFor(rules, storageTypes, signUp, apps) {
  const all = signUp >= rules.networkFirstCustomer
  const storageTB = signUp < rules.storageFirstCustomer ? 0 : storageTypes.filter((t) => apps[t] > 0)
    .reduce((sum, t) => sum + Math.max(rules.storageMinTB, Math.ceil(rules.storageTBPerAppValue * apps[t] / 10_000)), 0)
  return {
    subnetRequest: all || (rules.subnetSignUps ?? []).includes(signUp),
    internetRequest: all || (rules.internetSignUps ?? []).includes(signUp),
    storageTB,
  }
}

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
