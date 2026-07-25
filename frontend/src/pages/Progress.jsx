import { useEffect, useState } from 'react'
import { get } from '../api/index.js'
import { useUserId } from '../auth/AuthContext'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import TrendChart from '../components/TrendChart'
import { Input } from '../components/ui/input'
import { Button } from '../components/ui/button'

const METRICS = [
  { key: 'e1rm',         label: 'Est. 1RM',   unit: 'kg', color: '#8b5cf6' },
  { key: 'top_weight',   label: 'Top weight', unit: 'kg', color: '#34d399' },
  { key: 'total_volume', label: 'Volume',     unit: 'kg', color: '#f59e0b' },
]

export default function Progress() {
  const USER_ID = useUserId()
  const [exercises, setExercises] = useState([])
  const [selected, setSelected] = useState(null)
  const [data, setData] = useState(null)
  const [metric, setMetric] = useState('e1rm')
  const [search, setSearch] = useState('')

  useEffect(() => {
    get('/exercises').then(list => {
      setExercises(list.sort((a, b) => a.name.localeCompare(b.name)))
    })
  }, [])

  useEffect(() => {
    if (!selected) return
    setData(null)
    get(`/progress/${USER_ID}/exercise/${selected}`).then(setData).catch(() => setData(null))
  }, [selected])

  const activeMetric = METRICS.find(m => m.key === metric)
  const hasData = data && data.series.length > 0

  const filtered = exercises.filter(ex => ex.name.toLowerCase().includes(search.toLowerCase()))

  return (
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
            {filtered.map(ex => (
              <div
                key={ex.id}
                onClick={() => setSelected(ex.id)}
                className="flex items-center justify-between px-4 py-3 bg-card border border-border rounded-lg cursor-pointer hover:bg-secondary transition-colors"
              >
                <div className="flex items-center gap-4">
                  {ex.image ? (
                    <img src={ex.image} alt={ex.name} className="w-12 h-12 rounded object-cover bg-muted" />
                  ) : (
                    <div className="w-12 h-12 rounded bg-muted flex items-center justify-center">
                      <span className="text-xs text-muted-foreground">No img</span>
                    </div>
                  )}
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
          <h3 className="text-lg font-medium">{data?.exercise_name || 'Loading...'}</h3>

          {!data && <p className="text-sm text-muted-foreground">Loading...</p>}

          {data && !hasData && (
            <p className="text-sm text-muted-foreground">No sets logged for this exercise yet.</p>
          )}

          {hasData && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Card>
                  <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground uppercase tracking-wide">Best e1RM</p>
                <p className="text-2xl font-medium">{data.best_e1rm ?? '-'}<span className="text-sm text-muted-foreground"> kg</span></p>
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
              />
              </CardContent>
            </Card>
          </>
        )}
        </>
      )}
    </div>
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
