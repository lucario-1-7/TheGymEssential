import { useContext, useEffect, useState } from 'react'
import { get } from '../api/index.js'
import { nameMatcher } from '../lib/exerciseGroups.js'
import { useUserId } from '../auth/AuthContext'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import ExerciseImage from '../components/ExerciseImage'
import Page, { Loading } from '../components/Page'
import TrendChart from '../components/TrendChart'
import { Input } from '../components/ui/input'
import { Button } from '../components/ui/button'
import { PageTransitionContext, useFirstRows } from '../lib/pageTransition.js'
import { loadTrendChart } from '../lib/trendChart.js'

const METRICS = [
  { key: 'e1rm',         label: 'Est. 1RM',   unit: 'kg', color: '#8b5cf6' },
  { key: 'top_weight',   label: 'Top weight', unit: 'kg', color: '#34d399' },
  { key: 'total_volume', label: 'Volume',     unit: 'kg', color: '#f59e0b' },
]

export default function Progress() {
  const USER_ID = useUserId()
  const [loading, setLoading] = useState(true)
  const [exercises, setExercises] = useState([])
  const [selected, setSelected] = useState(null)
  const [loaded, setLoaded] = useState(null) // { id, data } of the exercise loaded last
  const [metric, setMetric] = useState('e1rm')
  const [search, setSearch] = useState('')

  useEffect(() => {
    get('/exercises').then(setExercises, () => {}).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!selected) return
    get(`/progress/${USER_ID}/exercise/${selected}`)
      .then(data => setLoaded({ id: selected, data }))
      .catch(() => setSelected(null)) // back to the list, instead of a spinner for good
  }, [USER_ID, selected])

  // So that opening an exercise doesn't have to wait for the chart's code.
  const { settled } = useContext(PageTransitionContext)
  useEffect(() => {
    if (settled) loadTrendChart().catch(() => {})
  }, [settled])

  const data = loaded?.id === selected ? loaded.data : null

  const activeMetric = METRICS.find(m => m.key === metric)
  const hasData = data && data.series.length > 0

  const filtered = exercises.filter(nameMatcher(search))
  const visible = useFirstRows(filtered)

  return (
    <Page loading={loading}>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-medium">Progress</h2>
          {selected && (
            <Button variant="outline" size="sm" onClick={() => setSelected(null)}>
              Back to search
            </Button>
          )}
        </div>

        {!selected ? (
          <>
            <Input
              placeholder="Search exercises..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="bg-secondary border-border"
            />
            <div className="space-y-2">
              {visible.map(ex => (
                <div
                  key={ex.id}
                  onClick={() => setSelected(ex.id)}
                  className="lazy-row flex items-center justify-between px-4 py-3 bg-card border border-border rounded-lg cursor-pointer hover:bg-secondary transition-colors"
                >
                  <div className="flex items-center gap-4">
                    <ExerciseImage exercise={ex} />
                    <p className="text-sm font-medium">{ex.name}</p>
                  </div>
                </div>
              ))}
              {filtered.length === 0 && (
                <p className="text-sm text-muted-foreground">No exercises match this search.</p>
              )}
            </div>
          </>
        ) : (
          <>
            <h3 className="text-lg font-medium">{exercises.find(e => e.id === selected)?.name}</h3>

            {!data && <Loading className="min-h-[40vh]" />}

            {data && !hasData && (
              <p className="text-sm text-muted-foreground">No sets logged for this exercise yet.</p>
            )}

            {hasData && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Card>
                    <CardContent className="pt-4">
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">Best e1RM</p>
                  <p className="text-2xl font-medium">{data.best_e1rm ?? '-'}{data.best_e1rm != null && <span className="text-sm text-muted-foreground"> kg</span>}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-4">
                  <p className="text-xs text-muted-foreground uppercase tracking-wide">PR</p>
                  {data.pr
                    ? <p className="text-2xl font-medium">{data.pr.weight_kg}<span className="text-sm text-muted-foreground">kg × {data.pr.reps}</span></p>
                    : <p className="text-muted-foreground">-</p>}
                  {data.pr && <p className="text-[11px] text-muted-foreground mt-0.5">{data.pr.date}</p>}
                </CardContent>
              </Card>
              <PlateauCard plateau={data.plateau} />
            </div>

            <div className="flex gap-2">
              {METRICS.map(m => (
                <button
                  key={m.key}
                  onClick={() => setMetric(m.key)}
                  className={`px-3 py-1.5 rounded-md text-xs transition-colors ${
                    metric === m.key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-secondary'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">{activeMetric.label} over time</CardTitle>
              </CardHeader>
              <CardContent>
                <TrendChart
                  data={data.series}
                  yKey={activeMetric.key}
                  color={activeMetric.color}
                  unit={activeMetric.unit}
                  highlight="best"
                />
                </CardContent>
              </Card>
            </>
          )}
          </>
        )}
      </div>
    </Page>
  )
}

function PlateauCard({ plateau }) {
  const tone = plateau.status === 'insufficient_data'
    ? 'border-border text-muted-foreground'
    : plateau.is_plateaued
      ? 'border-red-900/40 text-red-400'
      : 'border-green-900/40 text-green-400'
  const heading = plateau.status === 'insufficient_data'
    ? 'Trend'
    : plateau.is_plateaued ? 'Plateau' : 'Progressing'
  return (
    <Card className={tone}>
      <CardContent className="pt-4">
        <p className="text-xs uppercase tracking-wide">{heading}</p>
        <p className="text-xs mt-1 text-muted-foreground">{plateau.message}</p>
      </CardContent>
    </Card>
  )
}
