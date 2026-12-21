import { useMemo, useState } from 'react'
import { EmptyState } from '@/components/layout/page'
import { evalTypeToLabel } from '@/lib/evaluation-types'
import { cn } from '@/lib/utils'

interface GradeRecord {
  id: string
  subjectId: string
  value: number
  maxValue: number
  coefficient: number
  evaluationType: string
  evaluationLabel?: string
  periodId?: string
  comment?: string
}

interface Props {
  grades: GradeRecord[]
  subjectName: (id: string) => string
  periods: { value: string; label: string }[]
}

/** Note ramenée sur 20. */
function on20(g: GradeRecord): number {
  return g.maxValue > 0 ? (g.value / g.maxValue) * 20 : 0
}

/** Moyenne pondérée par les coefficients, sur 20 (null si aucune note). */
function weightedAverage(list: GradeRecord[]): number | null {
  let sum = 0
  let weight = 0
  for (const g of list) {
    const c = g.coefficient > 0 ? g.coefficient : 1
    sum += on20(g) * c
    weight += c
  }
  return weight > 0 ? sum / weight : null
}

function tone(avg: number): { text: string; bar: string; pill: string } {
  if (avg < 10) return { text: 'text-destructive', bar: 'bg-destructive', pill: 'bg-destructive/10 text-destructive' }
  if (avg < 12) return { text: 'text-highlight-foreground', bar: 'bg-highlight', pill: 'bg-highlight/20 text-highlight-foreground' }
  return { text: 'text-success', bar: 'bg-success', pill: 'bg-success/10 text-success' }
}

const fmt = (n: number): string => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtNote = (n: number): string => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })

/**
 * Notes d'un élève, lisibles même avec des dizaines d'évaluations : un résumé
 * (moyenne générale, points forts et faibles), un filtre par période, puis une
 * carte par matière avec sa moyenne et ses notes en pastilles.
 */
export function GradeHistory({ grades, subjectName, periods }: Props): JSX.Element {
  // Périodes qui ont réellement des notes, dans l'ordre de l'année.
  const usedPeriods = useMemo(() => {
    const used = new Set(grades.map((g) => g.periodId).filter(Boolean) as string[])
    return periods.filter((p) => used.has(p.value))
  }, [grades, periods])

  const [period, setPeriod] = useState<string>('all')

  const list = useMemo(
    () => (period === 'all' ? grades : grades.filter((g) => g.periodId === period)),
    [grades, period]
  )

  const subjects = useMemo(() => {
    const by = new Map<string, GradeRecord[]>()
    for (const g of list) {
      const arr = by.get(g.subjectId) ?? []
      arr.push(g)
      by.set(g.subjectId, arr)
    }
    return [...by.entries()]
      .map(([id, items]) => ({
        id,
        name: subjectName(id),
        items,
        avg: weightedAverage(items) ?? 0,
        coef: items[0]?.coefficient ?? 1,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  }, [list, subjectName])

  // Moyenne générale : moyenne des moyennes de matière (chaque matière pèse
  // pareil), comme sur un bulletin sans coefficients de matière.
  const general = subjects.length > 0 ? subjects.reduce((s, x) => s + x.avg, 0) / subjects.length : null
  const best = subjects.length > 1 ? [...subjects].sort((a, b) => b.avg - a.avg)[0] : null
  const worst = subjects.length > 1 ? [...subjects].sort((a, b) => a.avg - b.avg)[0] : null

  if (grades.length === 0) {
    return <EmptyState title="Aucune note enregistrée" description="Les notes saisies pour cet élève apparaîtront ici." />
  }

  const chip = (value: string, label: string, n: number): JSX.Element => (
    <button
      key={value}
      type="button"
      onClick={() => setPeriod(value)}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
        period === value
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:bg-primary/[0.07] hover:text-foreground'
      )}
    >
      {label}
      <span className={cn('tabular-nums', period === value ? 'opacity-80' : 'opacity-60')}>{n}</span>
    </button>
  )

  return (
    <div className="space-y-5">
      {/* Résumé. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl bg-primary/[0.06] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Moyenne générale</p>
          <p className={cn('mt-0.5 font-display text-2xl font-semibold tabular-nums', general != null ? tone(general).text : 'text-muted-foreground')}>
            {general != null ? fmt(general) : '—'}
            <span className="ml-1 text-sm font-medium text-muted-foreground">/ 20</span>
          </p>
        </div>
        <div className="rounded-2xl bg-muted/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Notes</p>
          <p className="mt-0.5 font-display text-2xl font-semibold tabular-nums">{list.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl bg-muted/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Point fort</p>
          <p className="mt-1 truncate text-sm font-semibold" title={best?.name}>{best ? best.name : '—'}</p>
          {best && <p className={cn('text-xs font-medium tabular-nums', tone(best.avg).text)}>{fmt(best.avg)} / 20</p>}
        </div>
        <div className="min-w-0 rounded-2xl bg-muted/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">À renforcer</p>
          <p className="mt-1 truncate text-sm font-semibold" title={worst?.name}>{worst ? worst.name : '—'}</p>
          {worst && <p className={cn('text-xs font-medium tabular-nums', tone(worst.avg).text)}>{fmt(worst.avg)} / 20</p>}
        </div>
      </div>

      {/* Périodes. */}
      {usedPeriods.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {chip('all', "Toute l'année", grades.length)}
          {usedPeriods.map((p) => chip(p.value, p.label, grades.filter((g) => g.periodId === p.value).length))}
        </div>
      )}

      {/* Une carte par matière. */}
      {subjects.length === 0 ? (
        <EmptyState title="Aucune note sur cette période" className="py-8" />
      ) : (
        <ul className="divide-y divide-foreground/[0.05] rounded-2xl bg-white/60 dark:bg-white/[0.03]">
          {subjects.map((s) => {
            const t = tone(s.avg)
            return (
              <li key={s.id} className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,200px)_minmax(0,1fr)] sm:items-center">
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate text-sm font-semibold" title={s.name}>{s.name}</p>
                    <p className={cn('shrink-0 text-sm font-semibold tabular-nums', t.text)}>{fmt(s.avg)}</p>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.06]">
                    <div className={cn('h-full rounded-full', t.bar)} style={{ width: `${Math.min(100, (s.avg / 20) * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {s.items.length} note{s.items.length > 1 ? 's' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {s.items.map((g) => {
                    const n = on20(g)
                    const label = g.evaluationLabel || evalTypeToLabel(g.evaluationType as never)
                    return (
                      <span
                        key={g.id}
                        title={[label, g.coefficient !== 1 ? `coef. ${g.coefficient}` : null, g.comment].filter(Boolean).join(' · ')}
                        className={cn('inline-flex items-baseline gap-1 rounded-full px-2.5 py-1 text-xs', tone(n).pill)}
                      >
                        <span className="font-semibold tabular-nums">
                          {fmtNote(g.value)}
                          <span className="font-normal opacity-70">/{g.maxValue}</span>
                        </span>
                        <span className="opacity-80">{label}</span>
                        {g.coefficient !== 1 && <span className="opacity-60">×{g.coefficient}</span>}
                      </span>
                    )
                  })}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
