import { useMemo, useState } from 'react'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/layout/page'
import { cn } from '@/lib/utils'

interface AttendanceRecord {
  id: string
  date: string
  status: string
  justification?: string | null
  halfDay?: 'MORNING' | 'AFTERNOON'
}

const STATUS: Record<string, { label: string; plural: string; pill: string; tile: string }> = {
  present: { label: 'Présent', plural: 'Présences', pill: 'bg-success/10 text-success', tile: 'text-success' },
  absent: { label: 'Absent', plural: 'Absences', pill: 'bg-destructive/10 text-destructive', tile: 'text-destructive' },
  late: { label: 'En retard', plural: 'Retards', pill: 'bg-highlight/20 text-highlight-foreground', tile: 'text-highlight-foreground' },
  holiday: { label: 'Congé', plural: 'Congés', pill: 'bg-muted text-muted-foreground', tile: 'text-muted-foreground' },
  excused: { label: 'Excusé', plural: 'Excusés', pill: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200', tile: 'text-sky-700 dark:text-sky-300' },
}
const ORDER = ['absent', 'late', 'excused', 'present'] as const

type Filter = 'issues' | 'all' | (typeof ORDER)[number]

const PAGE = 30

/**
 * Historique des présences d'un élève, lisible même sur une année entière :
 * le résumé en haut donne les chiffres, la liste montre par défaut les seules
 * absences et retards (ce qu'on cherche), groupés par mois, 30 lignes à la fois.
 */
export function AttendanceHistory({ records }: { records: AttendanceRecord[] }): JSX.Element {
  const sorted = useMemo(
    () => [...records].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    [records]
  )
  const counts = useMemo(() => {
    const c: Record<string, number> = { present: 0, absent: 0, late: 0, excused: 0, holiday: 0 }
    for (const r of sorted) c[r.status] = (c[r.status] ?? 0) + 1
    return c
  }, [sorted])
  const issues = counts.absent + counts.late + counts.excused
  // Assiduité : jours de présence (retards compris) sur les jours d'école (congés exclus).
  const schoolDays = sorted.length - counts.holiday
  const rate = schoolDays > 0 ? Math.round(((counts.present + counts.late) / schoolDays) * 100) : 0

  const [filter, setFilter] = useState<Filter>(issues > 0 ? 'issues' : 'all')
  const [shown, setShown] = useState(PAGE)

  const filtered = useMemo(
    () =>
      sorted.filter((r) =>
        filter === 'all' ? true : filter === 'issues' ? ['absent', 'late', 'excused'].includes(r.status) : r.status === filter
      ),
    [sorted, filter]
  )
  const visible = filtered.slice(0, shown)

  // Groupes par mois, dans l'ordre (le plus récent d'abord).
  const groups = useMemo(() => {
    const out: { key: string; label: string; rows: AttendanceRecord[] }[] = []
    for (const r of visible) {
      const key = r.date.slice(0, 7)
      let g = out[out.length - 1]
      if (!g || g.key !== key) {
        const d = new Date(`${key}-01T12:00:00`)
        g = { key, label: format(d, 'LLLL yyyy', { locale: fr }), rows: [] }
        out.push(g)
      }
      g.rows.push(r)
    }
    return out
  }, [visible])

  if (sorted.length === 0) {
    return (
      <EmptyState
        title="Aucune présence enregistrée"
        description="L'historique des présences et absences apparaîtra ici."
      />
    )
  }

  const chip = (value: Filter, label: string, n: number): JSX.Element => (
    <button
      key={value}
      type="button"
      onClick={() => {
        setFilter(value)
        setShown(PAGE)
      }}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
        filter === value
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:bg-primary/[0.07] hover:text-foreground'
      )}
    >
      {label}
      <span className={cn('tabular-nums', filter === value ? 'opacity-80' : 'opacity-60')}>{n}</span>
    </button>
  )

  return (
    <div className="space-y-5">
      {/* Résumé : les chiffres de l'année d'un coup d'œil. */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-2xl bg-primary/[0.06] p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Assiduité</p>
          <p className="mt-0.5 font-display text-2xl font-semibold tabular-nums text-primary">{rate} %</p>
        </div>
        {(['absent', 'late', 'excused', 'present'] as const).map((s) => (
          <div key={s} className="rounded-2xl bg-muted/70 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{STATUS[s].plural}</p>
            <p className={cn('mt-0.5 font-display text-2xl font-semibold tabular-nums', counts[s] > 0 ? STATUS[s].tile : 'text-muted-foreground')}>
              {counts[s]}
            </p>
          </div>
        ))}
      </div>

      {/* Filtres. */}
      <div className="flex flex-wrap items-center gap-1">
        {chip('issues', 'Absences et retards', issues)}
        {chip('all', 'Tout', sorted.length)}
        {ORDER.map((s) => (counts[s] > 0 ? chip(s, STATUS[s].plural, counts[s]) : null))}
      </div>

      {/* Liste groupée par mois. */}
      {filtered.length === 0 ? (
        <EmptyState title="Rien à afficher" description="Aucune journée ne correspond à ce filtre." className="py-8" />
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.key}>
              <h4 className="mb-1.5 px-1 text-xs font-semibold capitalize text-muted-foreground">{g.label}</h4>
              <ul className="divide-y divide-foreground/[0.05] rounded-2xl bg-white/60 dark:bg-white/[0.03]">
                {g.rows.map((r) => {
                  const st = STATUS[r.status] ?? STATUS.absent
                  const d = new Date(`${r.date.slice(0, 10)}T12:00:00`)
                  return (
                    <li key={r.id} className="flex items-center gap-4 px-4 py-2.5 text-sm">
                      <span className="w-48 shrink-0 capitalize tabular-nums">
                        {format(d, 'EEE d MMM', { locale: fr })}
                        {r.halfDay && (
                          <span className="ml-1.5 text-xs normal-case text-muted-foreground">
                            {r.halfDay === 'MORNING' ? 'matin' : 'après-midi'}
                          </span>
                        )}
                      </span>
                      <span className={cn('inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold', st.pill)}>
                        {st.label}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={r.justification ?? undefined}>
                        {r.justification || ''}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
          {filtered.length > shown && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setShown((n) => n + PAGE)}>
                Afficher plus ({filtered.length - shown} restantes)
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
