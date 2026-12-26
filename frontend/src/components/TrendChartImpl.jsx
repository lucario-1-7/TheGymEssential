import { useId } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { parseDate } from '../local/analytics.js'

const DAY = 86400000
const MANY = 12 // more points than this get no dots, only the line

const day = (time, options) => new Date(time).toLocaleDateString('en-GB', options)
const number = (value) => (Math.abs(value) >= 10000 ? `${Math.round(value / 100) / 10}K` : value.toLocaleString('en-US'))

// Up to four dates, evenly spread. Over a long time the year matters more than the day.
function dateTicks(from, to) {
  const count = Math.min(4, Math.round((to - from) / DAY) + 1)
  const options = to - from > 300 * DAY ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' }
  const ticks = Array.from({ length: count }, (_, i) => (count === 1 ? from : from + (i * (to - from)) / (count - 1)))
  return { ticks, label: time => day(time, options) }
}

// A small reusable chart of one value over time. Expects `data` sorted by its `date`
// (YYYY-MM-DD). Days without an entry take up room too, so a break looks like a break.
// `highlight` marks one point with its value: the 'best' (highest) or the 'latest'.
export default function TrendChartImpl({ data, yKey, color = '#8b5cf6', unit = '', highlight = 'latest' }) {
  const gradient = `trend${useId().replace(/[^\w-]/g, '')}`
  const points = (data ?? []).filter(row => row[yKey] != null).map(row => ({ time: parseDate(row.date).getTime(), value: row[yKey] }))
  if (points.length === 0) {
    return <p className="text-sm text-muted-foreground">No data yet.</p>
  }

  const from = points[0].time
  const to = points.at(-1).time
  const { ticks, label } = dateTicks(from, to)
  const best = Math.max(...points.map(point => point.value))
  const marked = highlight === 'best' ? points.findIndex(point => point.value === best) : points.length - 1

  function dot({ key, cx, cy, index }) {
    if (index !== marked) {
      return points.length > MANY ? <g key={key} /> : <circle key={key} cx={cx} cy={cy} r={3} fill={color} />
    }
    // Near a side the text would be cut off, so it starts or ends at the point instead.
    // A line coming down from the left would run through text above the point.
    const below = highlight === 'latest' && index > 0 && points[index - 1].value > points[index].value
    const place = to === from ? 0.5 : (points[index].time - from) / (to - from)
    return (
      <g key={key}>
        <circle cx={cx} cy={cy} r={5} fill={color} stroke="hsl(var(--card))" strokeWidth={2} />
        <text x={cx} y={below ? cy + 21 : cy - 12} textAnchor={place < 0.15 ? 'start' : place > 0.85 ? 'end' : 'middle'} fontSize={12} fontWeight={500} fill="hsl(var(--foreground))" stroke="hsl(var(--card))" strokeWidth={3} paintOrder="stroke">
          {highlight === 'best' && 'Best '}{number(points[index].value)} {unit}
        </text>
      </g>
    )
  }

  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={points} margin={{ top: 26, right: 14, bottom: 4, left: 0 }}>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.22} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
        <XAxis
          dataKey="time" type="number" scale="time" domain={from === to ? [from - DAY, to + DAY] : [from, to]}
          ticks={ticks} tickFormatter={label} interval={0} padding={{ left: 14, right: 14 }}
          stroke="hsl(var(--muted-foreground))" fontSize={11} tickLine={false} axisLine={false} tickMargin={8}
        />
        <YAxis
          domain={['auto', 'auto']} tickFormatter={number} tickCount={4} width={44} padding={{ bottom: 14 }}
          stroke="hsl(var(--muted-foreground))" fontSize={11} tickLine={false} axisLine={false}
        />
        <Tooltip
          cursor={{ stroke: 'hsl(var(--muted-foreground))', strokeWidth: 1 }}
          contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }}
          labelStyle={{ color: 'hsl(var(--muted-foreground))' }}
          itemStyle={{ color: 'hsl(var(--foreground))', padding: 0 }}
          separator=""
          labelFormatter={time => day(time, { day: 'numeric', month: 'short', year: 'numeric' })}
          formatter={value => [`${value.toLocaleString('en-US')} ${unit}`, '']}
        />
        <Area
          type="monotone" dataKey="value" stroke={color} strokeWidth={2} fill={`url(#${gradient})`}
          dot={dot} activeDot={{ r: 5, fill: color, stroke: 'hsl(var(--card))', strokeWidth: 2 }} animationDuration={500}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}
