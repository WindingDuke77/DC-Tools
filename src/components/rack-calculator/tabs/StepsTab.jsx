import { FOCUS, PANEL, QUIET } from '../ui.js'

export default function StepsTab({ result, done, onToggle, onClear }) {
  const groups = [...new Set(result.steps.map((s) => s.group))]
  const finished = result.steps.filter((s) => done.includes(s.text)).length
  return (
    <section className={`${PANEL} p-4`}>
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-300 tabular-nums">{finished} of {result.steps.length} steps done. Ticks are remembered in this browser.</p>
        <button onClick={onClear} disabled={!finished} className={`${QUIET} disabled:opacity-40`}>Untick all</button>
      </div>
      {groups.map((group) => (
        <div key={group} className="mb-4 last:mb-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-1.5">{group}</h3>
          <ul>
            {result.steps.filter((s) => s.group === group).map((step) => (
              <li key={step.id}>
                <label className="flex items-start gap-3 py-1.5 cursor-pointer">
                  <input type="checkbox" checked={done.includes(step.text)} onChange={() => onToggle(step.text)} className={`mt-1 w-4 h-4 rounded accent-indigo-500 shrink-0 ${FOCUS}`} />
                  <span className={`text-sm ${done.includes(step.text) ? 'text-gray-500 line-through' : 'text-gray-200'}`}>{step.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}
