/**
 * Année scolaire — règles pures, sans accès aux données ni à l'interface.
 *
 * L'année scolaire est l'axe du temps de l'application : notes, présences,
 * paiements, inscriptions annuelles, pointage et paie des enseignants
 * appartiennent chacun à UNE année. Les référentiels (élèves, parents,
 * enseignants, classes, matières, niveaux, tarifs) traversent les années.
 *
 * Rattachement d'une donnée à son année, dans l'ordre :
 *   1. l'année inscrite sur la donnée (academicYearId), si on la connaît ;
 *   2. son libellé (academicYearLabel), si l'identifiant a changé d'un poste
 *      à l'autre (le serveur fusionne les années de même libellé) ;
 *   3. sa date (jour de l'appel, date de paiement, date de saisie…) ;
 *   4. à défaut de tout, l'année en cours.
 * Les données anciennes, écrites sans année, trouvent donc leur place sans
 * migration ; les nouvelles portent leur année dès l'écriture.
 */

export interface SchoolYear {
  /** Identifiant de référence (un des documents portant ce libellé). */
  id: string
  label: string
  /** Premier jour, AAAA-MM-JJ. */
  start: string
  /** Dernier jour, AAAA-MM-JJ. */
  end: string
  isCurrent: boolean
  /** Tous les identifiants de documents portant ce libellé. */
  aliases: string[]
}

/** Types de données qui appartiennent à une année scolaire. */
export const YEAR_SCOPED_TYPES: readonly string[] = [
  'Grade',
  'Attendance',
  'Payment',
  'StudentEnrollment',
  'TeacherAttendance',
  'TeacherPayment',
]

export function isYearScoped(entityType: string): boolean {
  return YEAR_SCOPED_TYPES.includes(entityType)
}

/** Ramène une date (chaîne ISO, AAAA-MM-JJ ou Date) au jour AAAA-MM-JJ. */
export function toDay(value: unknown): string | null {
  if (!value) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${value.getFullYear()}-${m}-${d}`
  }
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/)
  return match ? match[1] : null
}

/** Document de la base locale : forme libre, lue champ par champ. */
type Doc = Record<string, unknown>

function fields(doc: object | null | undefined): Doc {
  return (doc ?? {}) as Doc
}

function docId(doc: object | null | undefined): string {
  const d = fields(doc)
  return String(d.id ?? d._id ?? '')
}

/**
 * Documents AcademicYear → années distinctes, triées de la plus ancienne à la
 * plus récente. Les documents de même libellé (onboarding rejoué sur un
 * second poste) ne font qu'une année. Une seule année est « en cours » : la
 * plus récente des années marquées ; à défaut celle qui contient `today`.
 */
export function normalizeYears(docs: readonly object[], today: string): SchoolYear[] {
  const groups = new Map<string, Doc[]>()
  for (const raw of docs ?? []) {
    const doc = fields(raw)
    if (doc._deleted || doc.deletedAt) continue
    const label = String(doc.label ?? doc.name ?? '').trim()
    const start = toDay(doc.startDate)
    const end = toDay(doc.endDate)
    if (!label || !start || !end || !docId(doc)) continue
    const list = groups.get(label)
    if (list) list.push(doc)
    else groups.set(label, [doc])
  }

  const years: SchoolYear[] = [...groups.entries()].map(([label, list]) => {
    const ranked = [...list].sort(
      (a, b) =>
        Number(b.isCurrent === true) - Number(a.isCurrent === true) ||
        String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')) ||
        docId(a).localeCompare(docId(b))
    )
    const main = ranked[0]
    return {
      id: docId(main),
      label,
      start: toDay(main.startDate) as string,
      end: toDay(main.endDate) as string,
      isCurrent: list.some((d) => d.isCurrent === true),
      aliases: [...new Set(list.map(docId))],
    }
  })
  years.sort((a, b) => a.start.localeCompare(b.start) || a.label.localeCompare(b.label))

  const flagged = years.filter((y) => y.isCurrent)
  let currentId: string | null = flagged.length > 0 ? flagged[flagged.length - 1].id : null
  if (!currentId && years.length > 0) {
    currentId = (years.find((y) => y.start <= today && today <= y.end) ?? yearForDay(years, today))?.id ?? null
  }
  return years.map((y) => ({ ...y, isCurrent: y.id === currentId }))
}

/**
 * Année d'un jour : celle qui le contient. Entre deux années (vacances), la
 * suivante — on prépare la rentrée ; avant la première, la première ; après
 * la dernière, la dernière.
 */
export function yearForDay(years: SchoolYear[], day: string): SchoolYear | null {
  if (years.length === 0) return null
  return years.find((y) => day <= y.end) ?? years[years.length - 1]
}

/** Date qui situe une donnée dans le temps, selon son type. */
export function recordDay(entityType: string, raw: object | null | undefined): string | null {
  const doc = fields(raw)
  switch (entityType) {
    case 'Attendance':
    case 'TeacherAttendance':
      return toDay(doc.date) ?? toDay(doc.createdAt)
    case 'Payment':
      return toDay(doc.paidAt) ?? toDay(doc.dueDate) ?? toDay(doc.createdAt)
    case 'TeacherPayment':
      return toDay(doc.periodStart) ?? toDay(doc.createdAt)
    case 'Grade':
      return toDay(doc.createdAt)
    default:
      return null
  }
}

/** Année (identifiant de référence) d'une donnée, ou null si inconnue. */
export function resolveYearId(years: SchoolYear[], entityType: string, raw: object | null | undefined): string | null {
  if (years.length === 0) return null
  const doc = fields(raw)
  const explicit = doc.academicYearId
  if (explicit) {
    const found = years.find((y) => y.aliases.includes(String(explicit)))
    if (found) return found.id
  }
  const label = doc.academicYearLabel
  if (label) {
    const found = years.find((y) => y.label === String(label))
    if (found) return found.id
  }
  // Une inscription annuelle n'a pas de date propre : sans année reconnue,
  // on ne l'attribue pas au hasard (elle fausserait les effectifs).
  if (entityType === 'StudentEnrollment') return null
  const day = recordDay(entityType, doc)
  if (day) return yearForDay(years, day)?.id ?? null
  return years.find((y) => y.isCurrent)?.id ?? years[years.length - 1].id
}

/** Ramène un jour dans les bornes d'une année (pour les vues « à date »). */
export function clampDay(day: string, year: SchoolYear | null): string {
  if (!year) return day
  if (day < year.start) return year.start
  if (day > year.end) return year.end
  return day
}

/** Mois d'une année scolaire, du mois de rentrée au mois de fin (AAAA-MM). */
export function monthsOf(year: SchoolYear): string[] {
  const out: string[] = []
  let [y, m] = year.start.slice(0, 7).split('-').map(Number)
  const [endY, endM] = year.end.slice(0, 7).split('-').map(Number)
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m += 1
    if (m > 12) {
      m = 1
      y += 1
    }
    if (out.length > 24) break
  }
  return out
}
