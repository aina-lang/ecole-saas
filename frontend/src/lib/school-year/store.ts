/**
 * Année de travail — le contexte temporel de toute l'application.
 *
 * - Automatique : à chaque ouverture, l'application travaille sur l'année en
 *   cours. Rien à choisir au quotidien.
 * - Manuel : le sélecteur d'année (barre du haut) bascule toute l'application
 *   sur une année passée, en CONSULTATION : chiffres, listes, classes et
 *   documents de cette année-là, sans modification possible. Le choix vaut
 *   pour la session ; on revient toujours à l'année en cours au démarrage.
 *
 * Le filtrage est appliqué par la couche de données (queryEntities) : un
 * écran n'a pas à y penser pour être juste. Un écran qui doit voir plusieurs
 * années (fiche élève, rentrée) le demande explicitement.
 */
import { create } from 'zustand'
import { getAllDocuments } from '@/lib/db/pouchdb'
import { getTenantId } from '@/lib/db/token-cache'
import { trustedNow } from '@/lib/trusted-clock'
import { normalizeYears, resolveYearId, toDay, clampDay, type SchoolYear } from './core'

interface SchoolYearState {
  tenantId: string | null
  years: SchoolYear[]
  /** Libellé de l'année choisie à la main ; null = automatique (année en cours). */
  selectedLabel: string | null
  loaded: boolean
}

export const useSchoolYearStore = create<SchoolYearState>(() => ({
  tenantId: null,
  years: [],
  selectedLabel: null,
  loaded: false,
}))

function activeTenant(): string | null {
  return getTenantId() ?? localStorage.getItem('tenantId') ?? null
}

/** Aujourd'hui (horloge de confiance), AAAA-MM-JJ, heure locale. */
export function todayDay(): string {
  return toDay(new Date(trustedNow())) as string
}

let inflight: Promise<void> | null = null

/** Relit les années depuis la base locale (après une synchro ou une écriture). */
export function reloadSchoolYears(): Promise<void> {
  const tenantId = activeTenant()
  const run = (async (): Promise<void> => {
    let docs: object[] = []
    try {
      docs = await getAllDocuments('AcademicYear')
    } catch {
      /* base absente : aucune année connue */
    }
    const years = normalizeYears(docs, todayDay())
    const prev = useSchoolYearStore.getState()
    // Changement d'établissement : on repart en automatique.
    const keep =
      prev.tenantId === tenantId && prev.selectedLabel && years.some((y) => y.label === prev.selectedLabel)
    useSchoolYearStore.setState({
      tenantId,
      years,
      selectedLabel: keep ? prev.selectedLabel : null,
      loaded: true,
    })
  })()
  const tracked = run.finally(() => {
    if (inflight === tracked) inflight = null
  })
  inflight = tracked
  return tracked
}

/** Garantit que les années de l'établissement courant sont chargées. */
export function ensureSchoolYears(): Promise<void> {
  const state = useSchoolYearStore.getState()
  if (state.loaded && state.tenantId === activeTenant()) return Promise.resolve()
  return inflight ?? reloadSchoolYears()
}

// ── Lecture hors React (couche de données, exports PDF…) ────────────────────

export function getSchoolYears(): SchoolYear[] {
  return useSchoolYearStore.getState().years
}

export function getCurrentSchoolYear(): SchoolYear | null {
  const { years } = useSchoolYearStore.getState()
  return years.find((y) => y.isCurrent) ?? years[years.length - 1] ?? null
}

export function getWorkingSchoolYear(): SchoolYear | null {
  const { years, selectedLabel } = useSchoolYearStore.getState()
  if (selectedLabel) {
    const chosen = years.find((y) => y.label === selectedLabel)
    if (chosen) return chosen
  }
  return getCurrentSchoolYear()
}

export function findSchoolYear(id: string | null | undefined): SchoolYear | null {
  if (!id) return null
  return getSchoolYears().find((y) => y.id === id || y.aliases.includes(id)) ?? null
}

/** Vrai quand l'application consulte une autre année que l'année en cours. */
export function isArchiveMode(): boolean {
  const working = getWorkingSchoolYear()
  const current = getCurrentSchoolYear()
  return !!working && !!current && working.id !== current.id
}

/** Bascule l'application sur une année ; null ou l'année en cours = automatique. */
export function setWorkingSchoolYear(label: string | null): void {
  const current = getCurrentSchoolYear()
  useSchoolYearStore.setState({ selectedLabel: !label || label === current?.label ? null : label })
}

/** Année d'une donnée (identifiant de référence), voir core.resolveYearId. */
export function yearIdOf(entityType: string, doc: object | null | undefined): string | null {
  return resolveYearId(getSchoolYears(), entityType, doc)
}

/**
 * Jour de référence d'une année : aujourd'hui pour l'année en cours, sinon
 * ramené dans ses bornes (dernier jour d'une année passée). Sert de date par
 * défaut aux écrans « à date » (appel du jour, 30 derniers jours…).
 */
export function referenceDay(year: SchoolYear | null = getWorkingSchoolYear()): string {
  return clampDay(todayDay(), year)
}

// ── React ───────────────────────────────────────────────────────────────────

export interface SchoolYearContext {
  years: SchoolYear[]
  current: SchoolYear | null
  working: SchoolYear | null
  /** L'application consulte une année passée (lecture seule). */
  isArchive: boolean
  /** Choisie à la main (sinon automatique). */
  isManual: boolean
  loaded: boolean
}

export function useSchoolYear(): SchoolYearContext {
  const years = useSchoolYearStore((s) => s.years)
  const selectedLabel = useSchoolYearStore((s) => s.selectedLabel)
  const loaded = useSchoolYearStore((s) => s.loaded)
  const current = years.find((y) => y.isCurrent) ?? years[years.length - 1] ?? null
  const working = (selectedLabel && years.find((y) => y.label === selectedLabel)) || current
  return {
    years,
    current,
    working,
    isArchive: !!working && !!current && working.id !== current.id,
    isManual: !!selectedLabel,
    loaded,
  }
}
