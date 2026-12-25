import { differenceLabel, isRetracted } from '../labels'
import ResultBars from './ResultBars'
import StudyDetails from './StudyDetails'
import { formatValues } from './resultValues'

const NO_FIGURES = {
  full_text: 'The paper gives no figures to show.',
  abstract: 'The abstract gives no figures to show.',
}

// Only the first result gets bars. It is the paper's main outcome, not the most striking one.
export default function PaperFindings({ report }) {
  const { results, compared, measured } = report.reported
  const retracted = isRetracted(report)
  const charted = retracted ? null : results[0]
  const others = retracted ? results : results.slice(1)

  return (
    <section className="flex flex-col gap-3.5 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div>
        <h2 className="text-xl font-medium">What this paper found</h2>
        {charted && <h3 className="mt-1 text-sm text-muted-foreground">{charted.outcome}</h3>}
      </div>

      {charted && (
        <>
          {charted.groups.length > 0 && <ResultBars result={charted} />}
          <div className="flex flex-col gap-1">
            <p className="text-[1.0625rem] font-semibold">{differenceLabel(charted.difference)}</p>
            {charted.text && <p>{charted.text}</p>}
          </div>
        </>
      )}

      {retracted && <p>This paper was retracted. Don't rely on anything it says it found.</p>}
      {results.length === 0 && (
        <div className="flex flex-col gap-2">
          <p>{NO_FIGURES[report.basis] ?? 'There are no figures to show.'}{!retracted && ' What it found is in the summary above.'}</p>
          {compared?.text && <p><span className="text-muted-foreground">Compared:</span> {compared.text}</p>}
          {measured?.text && <p><span className="text-muted-foreground">Measured:</span> {measured.text}</p>}
        </div>
      )}

      {others.map((result, i) => (
        <OtherResult key={i} result={result} retracted={retracted} />
      ))}

      <StudyDetails report={report} />
    </section>
  )
}

function OtherResult({ result, retracted }) {
  const values = formatValues(result)
  return (
    <div className={`flex flex-col gap-1 border-t border-border pt-3.5 ${retracted ? 'text-muted-foreground' : ''}`}>
      <h3 className="text-sm text-muted-foreground">{result.outcome}</h3>
      {values.length > 0 && (
        <ul className="tnum flex flex-wrap gap-x-4">
          {result.groups.map((group, i) => <li key={i}>{group.label}: {values[i]}</li>)}
        </ul>
      )}
      <p>
        {!retracted && <span className="font-semibold">{differenceLabel(result.difference)}. </span>}
        {result.text}
      </p>
    </div>
  )
}
