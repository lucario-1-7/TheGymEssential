import { ChevronDown } from 'lucide-react'
import { missingLabel } from '../labels'
import { paperDate } from './paperDate'

const FIELDS = [
  ['question', 'Question'],
  ['design', 'Design'],
  ['people', 'People'],
  ['duration', 'Length'],
  ['compared', 'Compared'],
  ['measured', 'Measured'],
  ['limitations', 'Limitations'],
  ['funding', 'Funding'],
  ['conflicts', 'Conflicts of interest'],
]

// The last row of the "What this paper found" card. Every field is listed, also when it is
// missing, because a gap the reader can't see looks like nothing was wrong.
export default function StudyDetails({ report: { paper, reported } }) {
  return (
    <details className="group -mx-4 -mb-4 border-t border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-b-xl px-4 py-2 font-medium [&::-webkit-details-marker]:hidden">
        Study details
        <ChevronDown aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <dl className="flex flex-col gap-3.5 px-4 pb-4 pt-1">
        {FIELDS.map(([name, label]) => (
          <Row key={name} label={label} missing={reported[name]?.missing}>{fieldValue(reported[name])}</Row>
        ))}
        <Row label="Original title">{paper.title}</Row>
        <Row label="Authors">{paper.authors?.join(', ')}</Row>
        <Row label="Journal">{paper.journal}</Row>
        <Row label="Published">{paper.published && paperDate(paper.published)}</Row>
      </dl>
    </details>
  )
}

// Limitations come as a list, everything else as text.
function fieldValue(field) {
  if (!field?.items?.length) return field?.text
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5">
      {field.items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  )
}

function Row({ label, missing, children }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={children ? '' : 'italic text-foreground/80'}>{children || missingLabel(missing)}</dd>
    </div>
  )
}
