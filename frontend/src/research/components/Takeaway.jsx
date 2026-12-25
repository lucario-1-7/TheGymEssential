import { isRetracted } from '../labels'

// Finds "no reason to change your program" or "isn't enough to change how you train", so the line
// below doesn't say it twice. Kept narrow: saying it twice is better than leaving it out.
const PLAN = "(your (plan|program|routine|training)|how you (train|eat))"
const SAYS_SO = new RegExp(`\\b(no reason|not enough|isn['\u2019]t enough) to change ${PLAN}\\b`, 'i')

export default function Takeaway({ report }) {
  const { text, enough_to_change_training } = report.analysis.takeaway
  const retracted = isRetracted(report)

  return (
    <section
      className={`flex flex-col gap-2 rounded-xl border-2 p-4 ${
        retracted ? 'border-destructive bg-destructive/15' : 'border-primary bg-primary/15'
      }`}
    >
      <h2 className={`text-[1.375rem] font-semibold ${retracted ? 'text-destructive' : 'text-primary'}`}>
        For your training
      </h2>
      <p className="text-lg/7">{retracted ? 'Ignore this result.' : text}</p>
      {!retracted && !enough_to_change_training && !SAYS_SO.test(text) && (
        <p className="text-lg/7">This paper alone is no reason to change your plan.</p>
      )}
    </section>
  )
}
