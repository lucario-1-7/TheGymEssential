import { factorLabel, isRetracted, ratingLabel } from '../labels'

export default function EvidenceWeight({ report }) {
  const { main_reason, main_caveat, factors } = report.analysis.weight
  const retracted = isRetracted(report)

  return (
    <section className="flex flex-col gap-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="flex-1 basis-40 text-balance text-xl font-medium">How much weight to give it</h2>
        <p className={`ml-auto text-right text-[1.0625rem] font-semibold ${retracted ? 'text-destructive' : ''}`}>{ratingLabel(report)}</p>
      </div>
      {retracted ? (
        <p>None, because the paper was retracted.</p>
      ) : (
        <>
          <p>{main_reason}</p>
          <p>{main_caveat}</p>
        </>
      )}
      <dl className={`flex flex-col gap-3 ${retracted ? 'text-muted-foreground' : ''}`}>
        {factors.map(({ factor, text }) => (
          // The text drops below its label when large letters leave no room beside it.
          <div key={factor} className="flex flex-wrap gap-x-3">
            <dt className="w-[4.5rem] shrink-0 text-muted-foreground">{factorLabel(factor)}</dt>
            <dd className="flex-1 basis-40">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
