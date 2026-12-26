import PrBar from './PrBar'

const FIRST = 250
const NEXT = 450

// The PRs of one workout, each bar filling after the one before. `prs` holds
// { exercise_id, name, weight_kg, before_kg }.
export default function PrRecap({ prs }) {
  return (
    <div className="mb-6 text-left">
      <p className="mb-3 text-base font-semibold">{prs.length === 1 ? '1 new PR' : `${prs.length} new PRs`} today</p>
      <ul className="space-y-2.5">
        {prs.map((pr, i) => {
          const delay = FIRST + i * NEXT
          return (
            <li key={pr.exercise_id} className="set-in relative px-3 py-2 text-sm text-white" style={{ animationDelay: `${delay}ms` }}>
              <PrBar stay delay={delay} />
              <span className="relative block">{pr.name}</span>
              <span className="relative block"><b className="font-semibold">{pr.weight_kg}kg</b>, up from {pr.before_kg}kg</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
