import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { CalendarRange, Check, ChevronDown, History } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { SYNC_PULLED_EVENT } from '@/lib/db/sync-engine'
import {
  useSchoolYear,
  ensureSchoolYears,
  reloadSchoolYears,
  setWorkingSchoolYear,
  type SchoolYear,
} from '@/lib/school-year'

function span(year: SchoolYear): string {
  const f = (d: string): string => format(new Date(`${d}T12:00:00`), 'MMM yyyy', { locale: fr })
  return `${f(year.start)} → ${f(year.end)}`
}

/**
 * Cycle de vie de l'année de travail, monté une fois dans la mise en page :
 * chargement des années, relecture quand une synchro en apporte, et remise à
 * zéro des données en cache quand on change d'année.
 */
export function useSchoolYearLifecycle(): void {
  const queryClient = useQueryClient()
  const { working } = useSchoolYear()
  const previous = useRef<string | undefined>(undefined)

  useEffect(() => {
    void ensureSchoolYears()
    const onPulled = (e: Event): void => {
      const type = (e as CustomEvent).detail?.entityType as string | undefined
      if (!type || type === '_all' || type === 'AcademicYear') void reloadSchoolYears()
    }
    window.addEventListener(SYNC_PULLED_EVENT, onPulled)
    return () => window.removeEventListener(SYNC_PULLED_EVENT, onPulled)
  }, [])

  useEffect(() => {
    const id = working?.id
    if (previous.current && id && previous.current !== id) {
      void queryClient.resetQueries()
    }
    previous.current = id
  }, [working?.id, queryClient])
}

/** Sélecteur d'année, dans la barre du haut. */
export function SchoolYearSwitcher(): JSX.Element | null {
  const { years, current, working, isArchive } = useSchoolYear()
  if (!working) return null
  const ordered = [...years].reverse()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-8 items-center gap-2 rounded-full px-3 text-sm font-medium transition-colors',
            isArchive
              ? 'bg-highlight/25 text-highlight-foreground hover:bg-highlight/35'
              : 'bg-primary/[0.08] text-primary hover:bg-primary/[0.13]'
          )}
          title="Année scolaire affichée"
        >
          {isArchive ? <History className="h-4 w-4" /> : <CalendarRange className="h-4 w-4" />}
          <span className="tabular-nums">{working.label}</span>
          <span className="hidden text-xs font-normal opacity-75 sm:inline">
            {isArchive ? 'consultation' : 'en cours'}
          </span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72 p-1.5">
        <DropdownMenuLabel className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Année scolaire
        </DropdownMenuLabel>
        {ordered.map((y) => {
          const selected = y.id === working.id
          return (
            <DropdownMenuItem
              key={y.id}
              onSelect={() => setWorkingSchoolYear(y.label)}
              className="flex items-center gap-3 rounded-lg px-2 py-2"
            >
              <span
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-full',
                  selected ? 'bg-primary text-primary-foreground' : 'bg-transparent'
                )}
              >
                {selected && <Check className="h-3 w-3" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{y.label}</span>
                  {y.isCurrent && (
                    <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">
                      En cours
                    </span>
                  )}
                </span>
                <span className="block text-xs capitalize text-muted-foreground">{span(y)}</span>
              </span>
            </DropdownMenuItem>
          )
        })}
        <p className="px-2 pb-1.5 pt-2 text-xs leading-relaxed text-muted-foreground">
          {years.length > 1
            ? 'Une année passée s\u2019ouvre en consultation : tout l\u2019écran suit, sans modification possible.'
            : `Les années passées apparaîtront ici après la prochaine rentrée${current ? ` (après ${current.label})` : ''}.`}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Bandeau affiché tant qu'on consulte une année passée. */
export function SchoolYearArchiveBanner(): JSX.Element | null {
  const { isArchive, working, current } = useSchoolYear()
  if (!isArchive || !working || !current) return null
  return (
    <div className="mx-6 mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-highlight/20 px-4 py-2.5 text-sm text-highlight-foreground">
      <History className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Vous consultez l’année <strong className="tabular-nums">{working.label}</strong>. Tout est affiché tel
        que pendant cette année, en lecture seule.
      </span>
      <button
        type="button"
        onClick={() => setWorkingSchoolYear(null)}
        className="rounded-full bg-highlight-foreground px-3 py-1 text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:text-background"
      >
        Revenir à {current.label}
      </button>
    </div>
  )
}
