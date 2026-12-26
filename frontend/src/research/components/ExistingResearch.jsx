import { contextLabel, doiUrl, isRetracted, pubmedUrl, relationLabel } from '../labels'

const NOTHING_TO_COMPARE = {
  none_available: 'There is nothing to compare this paper with yet, so its result stands on its own for now.',
  no_match: 'We looked for papers on the same question and found none, so there is nothing to compare this one with yet.',
}

export default function ExistingResearch({ report }) {
  const existing = report.analysis.existing_research
  const retracted = isRetracted(report)
  const compared = !retracted && existing.state === 'compared'

  return (
    <section className="flex flex-col gap-2 rounded-xl bg-slate-badge px-4 py-[1.125rem]">
      <h2 className="text-xl font-medium">What existing research shows</h2>
      <p className="text-[1.0625rem] font-semibold">{retracted ? 'Not compared' : contextLabel(existing)}</p>
      <p className="text-[1.0625rem]/[1.625rem]">
        {retracted
          ? 'Retracted papers are not compared with other research.'
          : existing.text || (NOTHING_TO_COMPARE[existing.state] ?? NOTHING_TO_COMPARE.none_available)}
      </p>
      {compared && existing.sources?.length > 0 && (
        <>
          <h3 className="mt-1 text-sm">Papers it was compared with</h3>
          <ul className="flex flex-col">
            {existing.sources.map((source, i) => <Source key={i} source={source} />)}
          </ul>
        </>
      )}
    </section>
  )
}

// A source holds the same id and title fields as `paper`. Links stay in the text colour here,
// because green on this panel is too hard to read.
function Source({ source }) {
  const url = source.pmid ? pubmedUrl({ paper: source }) : source.doi && doiUrl({ paper: source })
  const title = source.title ?? (source.pmid ? `PubMed ${source.pmid}` : source.doi)
  const relation = relationLabel(source.relation)
  return (
    <li className="flex min-h-11 flex-col justify-center py-1">
      {relation && <span className="text-sm font-semibold">{relation}</span>}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center underline underline-offset-4">
          {title}
        </a>
      ) : title}
    </li>
  )
}
