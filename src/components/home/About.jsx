const TAGS = [
  'Hands-on Building',
  'Visual Networking',
  'Customer Goals',
  'Progression System',
  'Redundancy',
  'Maintenance & Reliability',
]

export default function About() {
  return (
    <section id="about" className="border-t border-gray-800">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center">
        <h2 className="text-3xl sm:text-4xl font-bold tracking-tight mb-4">About the Game</h2>
        <p className="text-gray-400 max-w-2xl mx-auto mb-6">
          Data Center is a game about running a server hall. You fill racks with servers and switches
          and cable them together, so that each customer app gets the capacity it asks for. The data
          they process earns money, and XP and reputation open up new gear and bigger customers.
          Coloured data packets show the traffic moving through your network.
        </p>
        <div className="flex flex-wrap justify-center gap-3 text-sm">
          {TAGS.map((tag) => (
            <span key={tag} className="bg-gray-800 px-3 py-1 rounded-full">{tag}</span>
          ))}
        </div>
      </div>
    </section>
  )
}
