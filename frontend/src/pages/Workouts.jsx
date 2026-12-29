import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { get, patch, del } from '../api/index.js'
import { useUserId } from '../auth/AuthContext'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import Page from '../components/Page'
import { DAYS } from '../constants/days.js'

export default function Workouts() {
  const USER_ID = useUserId()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [programs, setPrograms] = useState([])
  const [failed, setFailed] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(null)

  useEffect(() => {
    get(`/programs/${USER_ID}`)
      .then(setPrograms, () => setFailed(true))
      .finally(() => setLoading(false))
  }, [USER_ID])

  async function handleActivate(programId) {
    await patch(`/programs/${USER_ID}/activate/${programId}`, {})
    setPrograms(prev => prev.map(p => ({ ...p, is_active: p.id === programId })))
  }

  async function handleDelete(programId) {
    await del(`/programs/${programId}`)
    setPrograms(prev => prev.filter(p => p.id !== programId))
    setConfirmingDelete(null)
  }

  return (
    <Page loading={loading}>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-medium">My Workouts</h2>
          <Button onClick={() => navigate('/workouts/new')}>New program</Button>
        </div>

        <div className="space-y-3">
          {programs.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {failed ? "Your programs couldn't be read. They are still stored." : 'No programs yet. Create one above.'}
            </p>
          )}
          {programs.map(p => (
            <Card key={p.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base flex items-center gap-2">
                    {p.name}
                    {p.is_active && (
                      <span className="text-xs bg-green-900 text-green-400 px-2 py-0.5 rounded-full">
                        Active
                      </span>
                    )}
                  </CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => navigate(`/workouts/${p.id}/edit`)}>
                      Edit
                    </Button>
                    {!p.is_active && (
                      <Button size="sm" variant="outline" onClick={() => handleActivate(p.id)}>
                        Set active
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground hover:text-red-400"
                      onClick={() => setConfirmingDelete(p.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-7 gap-1">
                  {DAYS.map((day, i) => {
                    const pd = p.days.find(d => d.day_of_week === i)
                    return (
                      <div key={day} className="text-center">
                        <p className="text-xs text-muted-foreground mb-1">{day.slice(0, 3)}</p>
                        <div className={`hyphens-auto break-words text-xs rounded p-1 ${!pd || pd.is_rest
                            ? 'bg-secondary text-muted-foreground'
                            : 'bg-muted text-foreground'
                          }`}>
                          {!pd || pd.is_rest ? 'Rest' : pd.is_cardio ? 'Cardio' : (pd.label || 'Training')}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {confirmingDelete === p.id && (
                  <div className="mt-4 rounded-md border border-destructive/40 bg-background p-3">
                    <p className="text-sm text-muted-foreground">
                      Are you sure you want to delete this workout routine?
                    </p>
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="destructive" onClick={() => handleDelete(p.id)}>
                        Yes, delete
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setConfirmingDelete(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </Page>
  )
}
