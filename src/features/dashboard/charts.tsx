'use client'

import { useId, useState } from 'react'
import { Amount } from '@/features/privacy/amount'
import { useHideBalances } from '@/features/privacy/privacy-provider'
import { formatCents } from '@/lib/money'
import { monthLabel, type MonthPoint, type NetWorthPoint } from '@/lib/net-worth'
import { cn } from '@/lib/utils'

const W = 340

/** Posición del puntero → índice más cercano (la diana es el MES, no la línea de 2 px). */
function nearestIndex(e: React.PointerEvent<SVGRectElement>, n: number, left: number, right: number): number {
  const rect = e.currentTarget.getBoundingClientRect()
  const x = ((e.clientX - rect.left) / rect.width) * W
  if (n <= 1) return 0
  const t = (x - left) / (right - left)
  return Math.min(n - 1, Math.max(0, Math.round(t * (n - 1))))
}

function ChartTable({ caption, head, rows, tone }: { caption: string; head: string[]; rows: Array<Array<React.ReactNode>>; tone: 'surface' | 'onDark' }) {
  return (
    <details className={cn('mt-2 text-sm', tone === 'onDark' ? 'text-[#F4F7F5]/80' : 'text-muted')}>
      <summary className="min-h-11 cursor-pointer py-2 font-medium">Ver como tabla</summary>
      <table className="w-full text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="py-1 pr-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={cn('border-t', tone === 'onDark' ? 'border-white/10' : 'border-border')}>
              {r.map((c, j) => (
                <td key={j} className="py-1 pr-2 tabular-nums">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

/**
 * Evolución del patrimonio neto: una serie → sin leyenda. Línea 2 px, área al ~12 %, punto final con anillo.
 * Tooltip por mes (puntero y teclado ←/→) y tabla alternativa. Con «ocultar saldos» no se muestra ningún importe.
 */
export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  const { hidden } = useHideBalances()
  const [active, setActive] = useState<number | null>(null)
  const id = useId()
  const n = points.length
  if (n < 2) {
    return <p className="mt-3 text-xs text-[#F4F7F5]/70">La gráfica aparecerá cuando haya más de un mes de datos.</p>
  }

  const H = 120
  const L = 8
  const R = W - 8
  const T = 12
  const B = H - 20
  const vals = points.map((p) => p.netCents)
  let min = Math.min(...vals)
  let max = Math.max(...vals)
  if (min === max) {
    min -= 100
    max += 100
  }
  const pad = (max - min) * 0.1
  const y0 = min - pad
  const y1 = max + pad
  const x = (i: number) => L + (i * (R - L)) / (n - 1)
  const y = (v: number) => B - ((v - y0) / (y1 - y0)) * (B - T)
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.netCents).toFixed(1)}`).join(' ')
  const area = `${line} L${x(n - 1).toFixed(1)},${B} L${x(0).toFixed(1)},${B} Z`
  const labelIdx = Array.from(new Set([0, Math.floor((n - 1) / 2), n - 1]))
  const shown = active ?? n - 1
  const label = hidden
    ? `Evolución del patrimonio neto en los últimos ${n} meses (importes ocultos)`
    : `Evolución del patrimonio neto: de ${formatCents(points[0]!.netCents)} en ${monthLabel(points[0]!.month, 'long')} a ${formatCents(points[n - 1]!.netCents)} ahora`

  return (
    <div className="mt-4">
      <p className="mb-1 flex items-baseline justify-between text-xs text-[#F4F7F5]/80" aria-live="polite">
        <span>{monthLabel(points[shown]!.month, 'long')}</span>
        <Amount cents={points[shown]!.netCents} className="font-semibold text-white" />
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y"
        role="img"
        aria-label={label}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setActive(Math.max(0, shown - 1))
          else if (e.key === 'ArrowRight') setActive(Math.min(n - 1, shown + 1))
          else if (e.key === 'Escape') setActive(null)
        }}
        onBlur={() => setActive(null)}
      >
        <defs>
          <linearGradient id={`${id}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#67D6AD" stopOpacity="0.22" />
            <stop offset="1" stopColor="#67D6AD" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={L} x2={R} y1={B} y2={B} stroke="#F4F7F5" strokeOpacity="0.18" strokeWidth="1" />
        <g key={vals.join(',')}>
          <path className="chart-area" d={area} fill={`url(#${id}-fill)`} />
          <path className="chart-line" pathLength={1} d={line} fill="none" stroke="#67D6AD" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        </g>
        {active !== null ? <line x1={x(active)} x2={x(active)} y1={T - 4} y2={B} stroke="#F4F7F5" strokeOpacity="0.45" strokeWidth="1" /> : null}
        <circle cx={x(shown)} cy={y(points[shown]!.netCents)} r="4" fill="#67D6AD" stroke="#1B4A55" strokeWidth="2" />
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={H - 4} fontSize="11" fill="#F4F7F5" fillOpacity="0.75" textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
            {monthLabel(points[i]!.month)}
          </text>
        ))}
        <rect
          x="0"
          y="0"
          width={W}
          height={H}
          fill="transparent"
          onPointerMove={(e) => setActive(nearestIndex(e, n, L, R))}
          onPointerDown={(e) => setActive(nearestIndex(e, n, L, R))}
          onPointerLeave={() => setActive(null)}
        />
      </svg>
      <ChartTable
        tone="onDark"
        caption="Patrimonio neto a final de cada mes"
        head={['Mes', 'Patrimonio neto']}
        rows={points.map((p) => [monthLabel(p.month, 'long'), <Amount key={p.month} cents={p.netCents} />])}
      />
    </div>
  )
}

function niceCeil(v: number): number {
  if (v <= 0) return 100
  const exp = Math.pow(10, Math.floor(Math.log10(v)))
  const f = v / exp
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10
  return nice * exp
}
function axisLabel(cents: number): string {
  const e = Math.round(cents / 100)
  return e >= 10000 ? `${e / 1000} mil` : String(e)
}

/** Columna con el extremo superior redondeado (4 px) y la base recta. */
function colPath(x: number, w: number, top: number, base: number): string {
  const h = base - top
  const r = Math.min(4, w / 2, h)
  return `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r} V${base} Z`
}

/** Ingresos vs gastos por mes (dos series → leyenda). Cada mes es la diana del tooltip. */
export function MonthlyBars({ months }: { months: MonthPoint[] }) {
  const { hidden } = useHideBalances()
  const [active, setActive] = useState<number | null>(null)
  const n = months.length
  if (n === 0) return null

  const H = 150
  const L = hidden ? 8 : 36
  const R = W - 8
  const T = 10
  const B = H - 22
  const top = niceCeil(Math.max(...months.flatMap((m) => [m.incomeCents, m.expenseCents]), 1))
  const y = (v: number) => B - (v / top) * (B - T)
  const band = (R - L) / n
  const bw = Math.min(24, band / 2 - 3)
  const ticks = [0, top / 2, top]
  const sel = active === null ? null : months[active]!

  const barPath = (cx: number, side: -1 | 1, v: number) => {
    if (v <= 0) return null
    const x0 = side === -1 ? cx - bw - 1 : cx + 1
    return colPath(x0, bw, Math.min(y(v), B - 2), B)
  }

  return (
    <div>
      <div className="mb-2 flex items-center gap-4 text-xs text-muted" aria-hidden={false}>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--viz-income)' }} /> Ingresos
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--viz-expense)' }} /> Gastos
        </span>
      </div>
      <p className="mb-1 min-h-5 text-xs text-muted" aria-live="polite">
        {sel ? (
          <>
            <span className="font-semibold text-foreground">{monthLabel(sel.month, 'long')}</span> · Ingresos{' '}
            <Amount cents={sel.incomeCents} className="font-semibold text-foreground" /> · Gastos{' '}
            <Amount cents={sel.expenseCents} className="font-semibold text-foreground" />
          </>
        ) : (
          'Toca un mes para ver el detalle'
        )}
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full touch-pan-y"
        role="img"
        aria-label={hidden ? `Ingresos y gastos de los últimos ${n} meses (importes ocultos)` : `Ingresos y gastos de los últimos ${n} meses; usa la tabla para ver los importes`}
        tabIndex={0}
        onKeyDown={(e) => {
          const cur = active ?? n - 1
          if (e.key === 'ArrowLeft') setActive(Math.max(0, cur - 1))
          else if (e.key === 'ArrowRight') setActive(Math.min(n - 1, cur + 1))
          else if (e.key === 'Escape') setActive(null)
        }}
        onBlur={() => setActive(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={R} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" strokeWidth="1" />
            {hidden ? null : (
              <text x={L - 6} y={y(t) + 4} fontSize="11" textAnchor="end" fill="var(--muted)">
                {axisLabel(t)}
              </text>
            )}
          </g>
        ))}
        {months.map((m, i) => {
          const cx = L + band * i + band / 2
          const dim = active !== null && active !== i
          const inc = barPath(cx, -1, m.incomeCents)
          const exp = barPath(cx, 1, m.expenseCents)
          return (
            <g key={m.month} className="chart-fade" opacity={dim ? 0.45 : 1}>
              {inc ? <path key={`i${m.incomeCents}`} className="chart-bar" style={{ '--i': i } as React.CSSProperties} d={inc} fill="var(--viz-income)" /> : null}
              {exp ? <path key={`e${m.expenseCents}`} className="chart-bar" style={{ '--i': i } as React.CSSProperties} d={exp} fill="var(--viz-expense)" /> : null}
              <text x={cx} y={H - 5} fontSize="11" textAnchor="middle" fill="var(--muted)" fontWeight={active === i ? 700 : 400}>
                {monthLabel(m.month)}
              </text>
              <rect
                x={L + band * i}
                y={0}
                width={band}
                height={H}
                fill="transparent"
                onPointerEnter={() => setActive(i)}
                onPointerDown={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
              />
            </g>
          )
        })}
      </svg>
      <ChartTable
        tone="surface"
        caption="Ingresos y gastos realizados por mes"
        head={['Mes', 'Ingresos', 'Gastos']}
        rows={months.map((m) => [monthLabel(m.month, 'long'), <Amount key={`i${m.month}`} cents={m.incomeCents} />, <Amount key={`e${m.month}`} cents={m.expenseCents} />])}
      />
    </div>
  )
}
