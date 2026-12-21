import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { create } from 'zustand'
import { queryEntities, saveEntity } from '@/lib/db/pouchdb-compat'
import { getTenantSetting, setTenantSetting } from '@/lib/tenant-settings'
import type { Student, Level, StudentEnrollment } from '@/types'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { PageHeader, InfoGrid, EmptyState } from '@/components/layout/page'
import { Button } from '@/components/ui/button'
import { cn, formatDate } from '@/lib/utils'
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert'
import { Progress } from '@/components/ui/progress'
import { useSchoolYear, yearIdOf, getSchoolYears, type SchoolYear } from '@/lib/school-year'

/**
 * État de la rentrée, hors du composant : passer à la nouvelle année change
 * l'année de travail, donc remonte l'écran ; la progression et le résumé
 * doivent survivre à ce remontage.
 */
const useRolloverRun = create<{
  running: boolean
  progress: number
  maxProgress: number
  summary: { admis: number; redoublants: number; exclus: number; label: string } | null
  error: string | null
}>(() => ({ running: false, progress: 0, maxProgress: 0, summary: null, error: null }))

/** Même jour, n années plus tard (29 février → 28 si besoin). */
function shiftDay(day: string, years = 1): string {
  const out = `${Number(day.slice(0, 4)) + years}${day.slice(4, 10)}`
  return out.slice(5, 10) === '02-29' ? `${out.slice(0, 4)}-02-28` : out
}

/** Libellé de l'année suivante : « 2026-2027 » → « 2027-2028 ». */
function nextLabel(year: SchoolYear): string {
  const m = year.label.match(/^(\d{4})\s*[-/]\s*(\d{4})$/)
  if (m) return `${Number(m[1]) + 1}-${Number(m[2]) + 1}`
  const y = Number(year.start.slice(0, 4))
  return `${y + 1}-${y + 2}`
}

export function RolloverPage() {
  const { running, progress, maxProgress, summary, error } = useRolloverRun()
  const { current: currentYear, loaded: yearsLoaded } = useSchoolYear()
  const yearLoading = !yearsLoaded

  const { data: students = [] } = useQuery({
    queryKey: ['students', 'rentree'],
    queryFn: () => queryEntities<Student>('Student'),
  })

  const { data: levels = [] } = useQuery({
    queryKey: ['levels'],
    queryFn: () => queryEntities<Level>('Level' as any),
  })

  const { data: enrollments = [] } = useQuery({
    queryKey: ['enrollments', 'toutes-annees'],
    queryFn: () => queryEntities<StudentEnrollment>('StudentEnrollment' as any, { academicYear: 'all' }),
  })

  const currentEnrollments = useMemo(
    () =>
      currentYear
        ? enrollments.filter(
            (e) => yearIdOf('StudentEnrollment', e) === currentYear.id && e.promotionDecision,
          )
        : [],
    [enrollments, currentYear],
  )

  const stats = useMemo(
    () => ({
      admis: currentEnrollments.filter((e) => e.promotionDecision === 'ADMIS').length,
      redoublants: currentEnrollments.filter((e) => e.promotionDecision === 'REDOUBLANT').length,
      exclus: currentEnrollments.filter((e) => e.promotionDecision === 'EXCLU').length,
    }),
    [currentEnrollments],
  )

  /**
   * Clôture de l'année en cours et préparation de la suivante, dans un ordre
   * qui ne laisse jamais l'établissement dans un état bancal :
   *   1. inscriptions de la nouvelle année (niveau suivant, redoublement,
   *      exclusion), sans doublon si la rentrée est relancée ;
   *   2. la nouvelle année devient l'année en cours, l'ancienne est archivée
   *      (une seule année en cours) ; trimestres et vacances reconduits ;
   *   3. les élèves attendent leur nouvelle classe (répartition) : l'ancienne
   *      reste dans l'historique de l'année archivée.
   */
  const handleRollover = async () => {
    if (!currentYear) return
    const old = currentYear
    const set = useRolloverRun.setState
    set({ running: true, error: null, summary: null, progress: 0 })

    try {
      const label = nextLabel(old)
      const existing = getSchoolYears().find((y) => y.label === label)
      const newYearId = existing?.id ?? crypto.randomUUID()
      const newStart = shiftDay(old.start)
      const newEnd = shiftDay(old.end)

      const alreadyEnrolled = new Set(
        enrollments
          .filter((e) => existing && yearIdOf('StudentEnrollment', e) === existing.id)
          .map((e) => e.studentId),
      )
      const todo = currentEnrollments.filter((e) => !alreadyEnrolled.has(e.studentId))
      set({ maxProgress: todo.length + 2 + todo.length })
      let step = 0
      const now = new Date().toISOString()

      // 1. Inscriptions de la nouvelle année
      for (const enrollment of todo) {
        const decision = enrollment.promotionDecision
        const level = levels.find((l) => l.id === enrollment.levelId)
        await saveEntity('StudentEnrollment' as any, {
          id: crypto.randomUUID(),
          studentId: enrollment.studentId,
          academicYearId: newYearId,
          academicYearLabel: label,
          levelId: decision === 'ADMIS' ? level?.nextLevelId || enrollment.levelId : enrollment.levelId,
          classId: null,
          ...(decision === 'EXCLU' ? { promotionDecision: 'EXCLU' } : {}),
          reinscriptionStatus: decision === 'EXCLU' ? 'BLOQUE' : 'PRE_INSCRIT',
          createdAt: now,
          updatedAt: now,
        })
        set({ progress: ++step })
      }

      // 2. Nouvelle année en cours, ancienne archivée, calendrier reconduit
      const rawConfig = await getTenantSetting('academic_year')
      const config = rawConfig ? JSON.parse(rawConfig) : {}
      const shiftList = (list: any[] | undefined): any[] =>
        (list ?? []).map((item) => ({
          ...item,
          startDate: item.startDate ? shiftDay(String(item.startDate)) : item.startDate,
          endDate: item.endDate ? shiftDay(String(item.endDate)) : item.endDate,
        }))
      await setTenantSetting(
        'academic_year',
        JSON.stringify({
          ...config,
          name: label,
          startDate: newStart,
          endDate: newEnd,
          periods: shiftList(config.periods),
          holidays: shiftList(config.holidays),
        }),
      )
      const studentsToReset = students.filter((s) => todo.some((e) => e.studentId === s.id) && s.classId)
      await saveEntity('AcademicYear' as any, {
        id: newYearId,
        label,
        startDate: newStart,
        endDate: newEnd,
        isCurrent: true,
      })
      for (const alias of old.aliases) {
        await saveEntity('AcademicYear' as any, { id: alias, isCurrent: false })
      }
      set({ progress: (step += 2) })

      // 3. Élèves en attente de répartition (l'historique garde l'ancienne classe)
      for (const student of studentsToReset) {
        await saveEntity('Student', { id: student.id, classId: null }, 3, { skipHooks: true })
        set({ progress: ++step })
      }

      set({ summary: { ...stats, label }, progress: maxOf(step) })
      toast.success(`Rentrée ${label} préparée`)
    } catch (err: any) {
      const msg = err?.message || 'Une erreur est survenue'
      set({ error: msg })
      toast.error(msg)
    } finally {
      set({ running: false })
    }
  }

  function maxOf(step: number): number {
    return Math.max(step, useRolloverRun.getState().maxProgress)
  }

  if (yearLoading) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        Chargement…
      </div>
    )
  }

  if (!currentYear) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Gestion des rentrées"
          description="Clôture d'une année scolaire et préparation de la suivante"
        />
        <Alert>
          <AlertTitle>Aucune année scolaire</AlertTitle>
          <AlertDescription>
            Aucune année scolaire n'est configurée. Veuillez d'abord créer une
            année scolaire dans les paramètres.
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  const hasPromotions = currentEnrollments.length > 0

  return (
    <div className="space-y-6">
      <PageHeader
        title="Gestion des rentrées"
        description="Clôture d'une année scolaire et préparation de la suivante"
        actions={
          <Button
            onClick={handleRollover}
            disabled={running || !hasPromotions}
          >
            {running
              ? 'Traitement en cours…'
              : "Clôturer l'année et préparer la rentrée"}
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Année scolaire en cours</CardTitle>
        </CardHeader>
        <CardContent>
          <InfoGrid
            columns={3}
            items={[
              { label: 'Libellé', value: currentYear.label },
              { label: 'Début', value: formatDate(currentYear.start) },
              { label: 'Fin', value: formatDate(currentYear.end) },
            ]}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Décisions d'orientation</CardTitle>
        </CardHeader>
        <CardContent>
          {!hasPromotions ? (
            <EmptyState
              title="Aucune décision"
              description="Aucune décision d'orientation n'a encore été enregistrée pour cette année."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {([
                ['Admis', stats.admis, 'text-emerald-700 dark:text-emerald-400'],
                ['Redoublants', stats.redoublants, 'text-amber-600 dark:text-amber-400'],
                ['Exclus', stats.exclus, 'text-red-600 dark:text-red-400'],
                ['Effectif total', currentEnrollments.length, 'text-foreground'],
              ] as const).map(([label, value, color]) => (
                <div key={label} className="rounded-lg border bg-muted/40 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
                  <p className={cn('mt-1 text-2xl font-semibold tabular-nums', color)}>{value}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {running && maxProgress > 0 && (
        <div className="space-y-2">
          <Progress value={(progress / maxProgress) * 100} />
          <p className="text-sm text-muted-foreground">
            {progress} / {maxProgress} étapes
          </p>
        </div>
      )}

      {summary && (
        <Alert>
          <AlertTitle>Rentrée {summary.label} préparée</AlertTitle>
          <AlertDescription>
            {summary.admis} admis, {summary.redoublants} redoublants,{' '}
            {summary.exclus} exclus. L'année précédente est archivée : elle reste
            consultable depuis le sélecteur d'année. Prochaine étape : répartir
            les élèves dans les classes.
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Erreur</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
