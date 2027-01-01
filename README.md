# DC Tools

Unofficial community toolset for [Data Center](https://store.steampowered.com/app/4170200/Data_Center) by [Waseku](https://waseku.com).

**[Live Site](https://windingduke77.github.io/DC-Tools/)**

## Tools

### Color Palette Generator

Pick a server type or go full custom. Choose a server colour and the rack and cable colours derive automatically via HSL math. Includes an interactive SVG rack diagram and 3D model previews.

- Presets for System, Mainframe, RISC, and GPU servers
- Save/load palettes to localStorage
- Share palettes via URL

### Cable Palette Generator

Generate rack + cable colour combos Coolors-style. Hit spacebar to randomize, lock the colours you like, and keep rolling.

- 1-6 cables per palette
- 3D preview per colour
- Save/load presets, share via URL

### Rack and Network Planner

Pick one customer, or several to plan a whole data centre. The planner works out the servers each app needs, the switches and cabling, storage, a rack layout, a shopping list and the build steps. Its numbers are read from the game files (game 1.2), not typed in.

- Servers per app within the usable IPs of its subnet: cheapest mix, fewest servers, 3U only or 7U only
- Network sized from ports and bandwidth: access switches in the racks, aggregation and core only when needed, LACP links, SFP and QSFP modules
- Service requests worked out from the order you sign customers, the way the game hands them out, with the router, the firewall and the DMZ wall they need
- Storage requests: storage boxes, disks, HBA cards and storage switches by the game's SAN rules
- Cost, upkeep per hour, and the XP and reputation the plan needs
- Floor space: racks per floor, when the second floor is needed, and an estimate of the walls to open
- Racks with the same contents are pointed out, ready to save as one configuration in the Designer Room
- Build steps you can tick off, saved plans and share links

### Save Editor

Open a Data Center `.save` file, change it, and download the result. The editor reads the whole save rather than searching for byte patterns, so it works across game versions and changes only what you ask for.

- Coins, XP, reputation, wall price and the save name
- Shop items one by one or all at once
- Walls all at once, or the ground floor, the second floor and the DMZ on their own
- Command centre: the level, when technicians are sent, and clearing warnings
- Repair broken devices, switch devices on, reset customer downtime timers, clear tutorial objectives
- Before the download it reads its own output back and lists every value that differs from your file
- Runs in your browser. The save is never uploaded

### Rack Blueprints

Build a 47U rack from the game's devices and keep it as a blueprint. In the game a blueprint is a rack configuration from the Designer Room: the shop sells it and it arrives as a finished rack.

- The whole editor fits one screen: the 47U rack scales to the height of the window
- Servers, switches, routers, firewalls, patch panels and storage, placed by rack position, with HBA cards. A card's two storage ports can be cabled like any other
- The rack can be painted any colour, and the game builds it in that colour
- A label on a device shows on the page and travels with a shared blueprint. The game leaves it off the device it builds
- Drives go into a storage box one slot at a time, in any mix of sizes
- Every device shows its real ports. Drag from one port to another to run a cable: the ports that can take it light up, and an empty SFP or QSFP port gets the module the cable needs. Removing a cable takes those modules out again
- The rack has its cable holders on both rails. Cables take a tidy route along a rail, or pass the holders you click
- Drag a device to a free spot, or step it up and down past its neighbours. Modules and cables move with it
- One click cables every server to a switch, and any rack in the planner opens here as a wired blueprint
- The price the game would ask, from what it charged for three blueprints built in the game
- Share a blueprint as a link or a file
- Add blueprints to a save, or pull the ones you built in the game out of a save to share them

## Tech Stack

| Layer | Tech |
|-------|------|
| Framework | React 19 + Vite |
| Styling | Tailwind CSS v4 |
| Routing | React Router v7 (HashRouter) |
| 3D | Three.js + React Three Fiber |
| Deployment | GitHub Pages + GitHub Actions |

## Development

```bash
npm install
npm run dev       # Start dev server
npm run build     # Production build to /dist
npm run preview   # Preview production build
npm run lint      # Run ESLint
npm test          # Planner and save editor tests
```

## Keeping game data in sync

The planner and the save editor read their numbers from `src/data/game.json`. That file is written from an installed copy of the game by [datacenter-mcp](https://github.com/WindingDuke77/datacenter-mcp). After a game update, set `DATACENTER_MCP_DIR` to a checkout of it and run:

```bash
npm run sync-game-data
```

It prints each value that changed. Customer icon names and the usable IPs per app are not in the game files, so the script keeps them from the existing file.

## Deployment

Pushes to `main` auto-deploy to GitHub Pages via the included GitHub Actions workflow.

Manual deploy:

```bash
npm run deploy
```

---

## Creating Your Own Tool

Want to add a tool to DC Tools? Here's how.

### 1. Create your component

Create a new folder under `src/components/` for your tool:

```
src/components/my-tool/
  MyTool.jsx
```

Every tool follows the same page structure. Here's a minimal template:

```jsx
import Navbar from '../layout/Navbar'
import Footer from '../layout/Footer'

export default function MyTool() {
  return (
    <>
      <Navbar />
      <main className="min-h-screen bg-gray-950 text-gray-100 pt-20 pb-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="text-3xl font-bold mb-8">My Tool</h1>
          {/* Your tool UI here */}
        </div>
      </main>
      <Footer />
    </>
  )
}
```

### 2. Add a route

In `src/App.jsx`, import your component and add a route:

```jsx
import MyTool from './components/my-tool/MyTool'

// Inside the <Routes> block:
<Route path="/tools/my-tool" element={<MyTool />} />
```

### 3. Add it to the tools grid

In `src/components/home/ToolsGrid.jsx`, add an entry to the `tools` array:

```jsx
{
  title: 'My Tool',
  description: 'One-line description of what it does.',
  icon: '🔧',
  link: '#/tools/my-tool',
}
```

### 4. Test it

```bash
npm run dev
```

Navigate to `http://localhost:3000/#/tools/my-tool`.

### Conventions to follow

- **Dark theme**: Use `bg-gray-950` / `bg-gray-900` backgrounds and `text-gray-100` text. Accent with `indigo-500`.
- **Responsive**: Use Tailwind breakpoints (`sm:`, `lg:`) so tools work on mobile.
- **Client-side only**: All data stays in the browser. Use `localStorage` for saving user data, never send anything to a server.
- **Shareable state**: If your tool has configurable state, consider encoding it into URL query params so users can share links.
- **Self-contained**: Keep tool-specific logic inside your tool's folder. Shared components live in `src/components/layout/`.

### Available shared resources

| Resource | Location | What it does |
|----------|----------|-------------|
| `Navbar` | `src/components/layout/Navbar.jsx` | Sticky navigation bar |
| `Footer` | `src/components/layout/Footer.jsx` | Page footer with links |
| `RackViewer` | `src/components/color-palette/RackViewer.jsx` | 3D rack/server/cable previews using React Three Fiber |
| Port positions | `src/data/ports.json` | Where each device's ports and the rack's cable holders sit, read from the running game through the datacenter-mcp bridge. A blueprint names a port or a holder by this position |
| Game data | `src/data/game.json` | What the planner knows about the game, read from its files. Refresh it after a game update with `npm run sync-game-data` (needs a checkout of [datacenter-mcp](https://github.com/WindingDuke77/datacenter-mcp) and the game installed) |
| 3D models | `public/models/` | GLTF models for racks, servers, switches, patch panels, cables |
| Customer icons | `public/customer-icons/` | PNG icons for 30+ in-game customers |

### Submitting your tool

1. Fork the repo
2. Create your tool following the steps above
3. Open a pull request against `main`

---

## Community Gallery

The home page shows community screenshots. To submit yours, DM **@dutc** on Discord or open a PR adding your images to `public/gallery/` and updating `public/gallery/manifest.json`.

## License

NonCommercial License. See [LICENSE](LICENSE) for details.

## Disclaimer

This is an unofficial fan project and is not affiliated with or endorsed by Waseku.
