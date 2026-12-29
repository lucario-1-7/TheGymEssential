import { useCallback, useEffect, useRef, useState } from 'react'
import { del, get, post } from '../api/index.js'
import { todayLocal } from '../local/analytics.js'
import { useUserId } from '../auth/AuthContext'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Button } from '../components/ui/button'
import Page from '../components/Page'
import TrendChart from '../components/TrendChart'

// Outside of this it is a typo, such as 805 for 80.5.
const LEAST_KG = 20
const MOST_KG = 500
const RECENT = 7 // entries listed, to correct one

export default function Bodyweight() {
  const USER_ID = useUserId()
  const [loading, setLoading] = useState(true)
  const [logs, setLogs] = useState([])
  const [weight, setWeight] = useState('')
  const [picked, setDate] = useState(null) // null is today, also if this stays open past midnight
  const date = picked ?? todayLocal()
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(null) // the entry whose × was tapped

  const load = useCallback(() => {
    return get(`/users/${USER_ID}/bodyweight`).then(setLogs, () => setError("Your entries couldn't be read.")).finally(() => setLoading(false))
  }, [USER_ID])
  useEffect(() => { load() }, [load])

  const saving = useRef(false) // a second tap would log it twice

  async function logWeight() {
    if (saving.current) return
    setError('')
    const w = Number(weight.trim().replace(',', '.'))
    if (!(w >= LEAST_KG && w <= MOST_KG)) { setError(`Enter a weight between ${LEAST_KG} and ${MOST_KG} kg.`); return }
    if (!date || date > todayLocal()) { setError('Pick a date up to today.'); return }
    saving.current = true
    try {
      await post(`/users/${USER_ID}/bodyweight`, { weight_kg: w, date })
      setWeight('')
      await load()
    } catch {
      setError("Your weight couldn't be saved.")
    } finally {
      saving.current = false
    }
  }

  async function remove(id) {
    setError('')
    try {
      await del(`/users/${USER_ID}/bodyweight/${id}`)
      setRemoving(null)
      await load()
    } catch {
      setError("The entry couldn't be deleted.")
    }
  }

  const latest = logs.length ? logs[logs.length - 1] : null

  return (
    <Page loading={loading}>
      <div className="space-y-6">
        <h2 className="text-xl font-medium">Bodyweight</h2>
        <p className="text-sm text-muted-foreground">Try logging your weight first thing in the morning!</p>

        <Card>
          <CardContent className="pt-4 flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Date</label>
              <Input
                type="date"
                max={todayLocal()}
                value={date}
                onChange={e => setDate(e.target.value)}
                className="bg-secondary border-border w-40"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Weight (kg)</label>
              <Input
                inputMode="decimal"
                placeholder="e.g. 80.5"
                value={weight}
                onChange={e => setWeight(e.target.value)}
                className="bg-secondary border-border w-32"
              />
            </div>
            <Button onClick={logWeight}>Log</Button>
            {latest && (
              <span className="text-xs text-muted-foreground ml-auto">
                Latest: {latest.weight_kg}kg on {latest.date}
              </span>
            )}
          </CardContent>
        </Card>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Trend</CardTitle>
          </CardHeader>
          <CardContent>
            {logs.length === 0
              ? <p className="text-sm text-muted-foreground">No bodyweight logged yet. Add your first entry above.</p>
              : <TrendChart data={logs} yKey="weight_kg" color="#a78bfa" unit="kg" />}
          </CardContent>
        </Card>

        {logs.length > 0 && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Latest entries</CardTitle>
            </CardHeader>
            <CardContent>
              {logs.slice(-RECENT).reverse().map(log => (
                <div key={log.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-border/40 text-sm last:border-0">
                  <span className="text-muted-foreground">{log.date}</span>
                  <span className="ml-auto font-medium">{log.weight_kg}kg</span>
                  {removing === log.id
                    ? <Button size="sm" variant="destructive" onClick={() => remove(log.id)}>Delete</Button>
                    : (
                      <button
                        onClick={() => setRemoving(log.id)}
                        aria-label={`Delete ${log.weight_kg}kg on ${log.date}`}
                        className="px-2 text-lg text-muted-foreground/50 hover:text-red-400"
                      >
                        ×
                      </button>
                    )}
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </Page>
  )
}
