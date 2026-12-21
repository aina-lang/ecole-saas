import {
  getAllDocuments,
  getDocument,
  putDocument,
  createDatabase,
  type EntityType,
} from './pouchdb'
import { getTenantId } from './token-cache'
import { isReadOnly } from '../billing-status'
import { trustedNowIso } from '../trusted-clock'
import {
  isYearScoped,
  ensureSchoolYears,
  reloadSchoolYears,
  getWorkingSchoolYear,
  getCurrentSchoolYear,
  findSchoolYear,
  isArchiveMode,
  yearIdOf,
} from '../school-year'

/** Résout le tenantId courant depuis la mémoire (token-cache) ou localStorage. */
function getCurrentTenantId(): string | null {
  return getTenantId() ?? localStorage.getItem('tenantId') ?? null
}

const READ_ONLY_MESSAGE =
  "Licence expirée — mode lecture seule. Saisissez un code de licence valide dans Paramètres > Licence pour continuer à modifier vos données."

function assertWritable(): void {
  if (isReadOnly()) {
    throw new Error(READ_ONLY_MESSAGE)
  }
  // Année passée : consultation seulement. On revient à l'année en cours
  // (bandeau ou sélecteur d'année) pour modifier quoi que ce soit.
  if (isArchiveMode()) {
    const year = getWorkingSchoolYear()
    throw new Error(
      `Année ${year?.label ?? 'passée'} en consultation : revenez à l'année en cours pour modifier les données.`
    )
  }
}

/** Valeur vide ('' ou undefined) ramenée à null, pour comparer des classes. */
function orNull(v: unknown): string | null {
  return v === undefined || v === null || v === '' ? null : String(v)
}

/**
 * Filtre `academicYear` accepté par queryEntities :
 *   - absent : l'année de travail (automatique) ;
 *   - un identifiant d'année : cette année-là ;
 *   - 'all' : toutes les années (écrans qui comparent ou parcourent les années).
 */
export type AcademicYearScope = string | 'all' | undefined

function getCurrentUser(): { id: string; name: string; email: string } | null {
  try {
    const raw = localStorage.getItem('auth-user')
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export async function logAudit(params: {
  action: string
  entityType: string
  entityId?: string
  oldValue?: any
  newValue?: any
  metadata?: any
}) {
  const user = getCurrentUser()
  const tenantId = getCurrentTenantId()
  if (!tenantId) return

  const doc = {
    id: crypto.randomUUID(),
    tenantId,
    userId: user?.id || null,
    userName: user?.name || null,
    userEmail: user?.email || null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId || null,
    timestamp: trustedNowIso(),
    oldValue: params.oldValue || null,
    newValue: params.newValue || null,
    metadata: params.metadata || null,
  }

  try {
    await saveEntity('AuditLog', doc)
  } catch (err) {
    console.warn('[Audit] Failed to log:', err)
  }
}

/**
 * Enrichit un array de Teacher en lisant les infos User depuis la base User locale.
 * Ajoute les champs user_firstName, user_lastName, user_email sur chaque Teacher.
 * Utilisable quand Teacher.user est un objet plat { id: '...' } sans détails.
 */
export async function enrichTeachers(teachers: any[]): Promise<any[]> {
  try {
    const users = await queryEntities<any>('User')
    const userMap = new Map(users.map((u) => [u.id, u]))
    return teachers.map((t) => {
      const userId = t.userId || (t.user && typeof t.user === 'object' ? t.user.id : null)
      const user = userId ? userMap.get(userId) : null
      const enriched: any = {
        ...t,
        user_firstName: t.user_firstName ?? (user?.firstName ?? user?.user_firstName ?? t.user?.firstName ?? ''),
        user_lastName: t.user_lastName ?? (user?.lastName ?? user?.user_lastName ?? t.user?.lastName ?? ''),
        user_email: t.user_email ?? (user?.email ?? user?.user_email ?? t.user?.email ?? ''),
      }
      // Si la base User a des phones stockés sous forme de champ user_phone_i
      for (let i = 0; i < 3; i++) {
        if (!enriched[`user_phone_${i}`]) {
          if (user?.[`user_phone_${i}`]) {
            enriched[`user_phone_${i}`] = user[`user_phone_${i}`]
          } else if (user?.phones?.[i]?.value) {
            enriched[`user_phone_${i}`] = user.phones[i].value
          }
        }
      }
      // Fallback: certains anciens docs ont firstName/lastName directement
      if (!enriched.user_firstName && t.firstName) {
        enriched.user_firstName = t.firstName
      }
      if (!enriched.user_lastName && t.lastName) {
        enriched.user_lastName = t.lastName
      }
      if (!enriched.user_email && t.email) {
        enriched.user_email = t.email
      }
      return enriched
    })
  } catch {
    return teachers
  }
}

export async function queryEntities<T = any>(entityType: EntityType, filters?: Record<string, any>): Promise<T[]> {
  let results = await getAllDocuments(entityType)
  const scope: AcademicYearScope = filters?.academicYear

  // (#7) Filtre de garde : on ne renvoie que les docs du tenant courant.
  // La DB est déjà isolée par tenant (nom incluant le tenantId), mais si un
  // doc sans tenantId a été injecté par erreur, on l'écarte pour éviter
  // toute fuite de données entre tenants.
  const guardTenantId = getCurrentTenantId()
  if (guardTenantId) {
    results = results.filter((doc: any) => !doc.tenantId || doc.tenantId === guardTenantId)
  }

  // Année scolaire. Les données de l'année (notes, présences, paiements…)
  // sont limitées à l'année de travail ; les élèves d'une année passée sont
  // ceux qui y étaient inscrits, avec la classe de cette année-là.
  if (scope !== 'all' && (isYearScoped(entityType) || entityType === 'Student')) {
    await ensureSchoolYears()
    const target = scope ? findSchoolYear(scope) : getWorkingSchoolYear()
    if (target && isYearScoped(entityType)) {
      results = results.filter((doc: any) => yearIdOf(entityType, doc) === target.id)
    } else if (target && entityType === 'Student' && target.id !== getCurrentSchoolYear()?.id) {
      const enrollments = (await getAllDocuments('StudentEnrollment')).filter(
        (e: any) => !e.deletedAt && yearIdOf('StudentEnrollment', e) === target.id
      )
      const byStudent = new Map(enrollments.map((e: any) => [e.studentId, e]))
      results = results
        .filter((st: any) => byStudent.has(st.id))
        .map((st: any) => ({ ...st, classId: orNull(byStudent.get(st.id)?.classId) }))
    }
  }

  if (filters) {
    let limit: number | undefined
    let offset: number | undefined

    for (const [key, value] of Object.entries(filters)) {
      if (value === undefined || value === null) continue

      if (key === 'limit') {
        limit = value as number
        continue
      }

      if (key === 'offset') {
        offset = value as number
        continue
      }

      if (key === 'page' || key === 'pageSize' || key === 'academicYear') continue

      if (key === 'sortBy' || key === 'sort_by' || key === 'sort') {
        const sortKey = (filters as any).sortBy || (filters as any).sort_by || (filters as any).sort
        const dir = (filters as any).sortDirection === 'asc' ? 1 : -1
        results = [...results].sort((a: any, b: any) => {
          const aVal = a[sortKey]
          const bVal = b[sortKey]
          if (aVal < bVal) return -dir
          if (aVal > bVal) return dir
          return 0
        })
        continue
      }

      if (key === 'sortDirection' || key === 'sortOrder' || key === 'sort_order' || key === 'direction' || key === 'order') continue

      if (key === 'search') {
        const term = String(value).toLowerCase()
        results = results.filter((doc: any) => {
          const values = Object.values(doc).map((v) => String(v).toLowerCase())
          return values.some((v) => v.includes(term))
        })
        continue
      }

      results = results.filter((doc: any) => doc[key] === value)
    }

    if (offset) results = results.slice(offset)
    if (limit) results = results.slice(0, limit)
  }

  return results as T[]
}

export async function countEntities(entityType: EntityType, filters?: Record<string, any>): Promise<number> {
  const { limit: _limit, offset: _offset, ...cleanFilters } = filters || {}
  const results = await queryEntities(entityType, cleanFilters)
  return results.length
}

export async function getEntityById<T = any>(entityType: EntityType, id: string): Promise<T | null> {
  const doc = await getDocument(entityType, id)
  return doc as T | null
}

export interface SaveOptions {
  /** Écriture interne : pas de règle de cohérence en cascade (évite les boucles). */
  skipHooks?: boolean
}

export async function saveEntity(
  entityType: EntityType,
  input: any,
  retries = 3,
  options: SaveOptions = {}
): Promise<any> {
  if (entityType !== 'AuditLog') assertWritable()
  let data: any = input
  const id = data._id || data.id || crypto.randomUUID()

  const tenantId = data.tenantId || getCurrentTenantId()
  if (!tenantId) {
    console.warn(`[PouchDB] saveEntity(${entityType}, ${id}): tenantId manquant — le document ne sera pas synchronisé avec PostgreSQL`)
  }

  const db = createDatabase(entityType)
  let existingRev: string | undefined
  let existingDoc: any
  try {
    existingDoc = await db.get(id)
    existingRev = existingDoc._rev
  } catch { }
  db.close()

  // Toute donnée de l'année porte son année dès l'écriture : celle de sa date
  // (jour de l'appel, de paiement…), sinon l'année de travail. Le libellé
  // accompagne l'identifiant : le serveur s'en sert si les identifiants
  // d'année diffèrent d'un poste à l'autre.
  if (isYearScoped(entityType)) {
    await ensureSchoolYears()
    const probe = { ...(existingDoc ?? {}), ...data }
    let year = findSchoolYear(probe.academicYearId)
    if (!year && !probe.academicYearId) {
      year = findSchoolYear(yearIdOf(entityType, probe)) ?? getWorkingSchoolYear()
      if (year) data = { ...data, academicYearId: year.id }
    }
    if (year && probe.academicYearLabel !== year.label) data = { ...data, academicYearLabel: year.label }
  }

  // Fusion avec le document existant : beaucoup d'appelants passent un patch
  // partiel ({ id, isActive }...) — sans fusion, le put remplacerait le
  // document entier et détruirait tous les autres champs, perte ensuite
  // répliquée vers CouchDB et les autres postes. Pour effacer un champ,
  // passer explicitement null (ou undefined, éliminé à la sérialisation).
  // updatedAt est re-tamponné à chaque écriture locale : c'est la clé
  // d'arbitrage des conflits dans sync-engine (last-write-wins) — sans lui,
  // une modification locale perdrait systématiquement face au serveur.
  // Heure de confiance (corrigée serveur, monotone) : une horloge PC fausse
  // ne doit pas fausser l'arbitrage « dernière écriture gagnante » de la synchro.
  const now = trustedNowIso()
  const buildDoc = (base: any): any => {
    const merged: any = {
      ...(base ?? {}),
      ...data,
      _id: id,
      tenantId,
      createdAt: base?.createdAt ?? data.createdAt ?? now,
      updatedAt: now,
    }
    // _rev est géré à part : celui que `data` pourrait transporter (objet
    // relu puis re-soumis) est périmé et provoquerait un 409 en boucle.
    delete merged._rev
    return merged
  }

  let doc: any = buildDoc(existingDoc)
  if (existingRev) doc._rev = existingRev

  const action = existingRev ? 'UPDATE' : 'CREATE'
  let response: any

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      response = await putDocument(entityType, doc)
      break
    } catch (err: any) {
      if (err.status === 409 && attempt < retries) {
        // Conflit : on re-fusionne le patch sur la version fraîche (pas
        // seulement le _rev, sinon on écraserait avec une base périmée).
        // getDocument ne renvoie pas _rev ; putDocument retrouve alors la
        // révision courante lui-même.
        const fresh = await getDocument(entityType, id)
        doc = buildDoc(fresh)
        continue
      }
      console.error(`saveEntity(${entityType}, ${id}) putDocument error:`, err)
      throw err
    }
  }

  if (entityType !== 'AuditLog') {
    logAudit({
      action,
      entityType,
      entityId: id,
      oldValue: existingRev ? existingDoc : null,
      newValue: data,
    }).catch(() => {})
  }

  if (!options.skipHooks) {
    await applyYearRules(entityType, doc, existingDoc, data)
  }

  return { ...doc, _rev: response.rev }
}

/**
 * Règles de cohérence liées à l'année, appliquées après chaque écriture :
 *
 * - Une année créée ou modifiée : la liste des années est relue.
 * - La classe d'un élève (fiche élève, page Classe) et son inscription de
 *   l'année en cours (répartition, rentrée) disent la même chose : changer
 *   l'une met l'autre à jour. Avant, la répartition des classes ne touchait
 *   pas la fiche élève, et inversement. L'inscription garde ainsi l'historique :
 *   l'année suivante, on saura dans quelle classe était l'élève.
 */
async function applyYearRules(entityType: EntityType, saved: any, before: any, patch: any): Promise<void> {
  try {
    if (entityType === 'AcademicYear') {
      await reloadSchoolYears()
      return
    }

    if (entityType === 'Student' && 'classId' in patch) {
      const classId = orNull(saved.classId)
      if (before && orNull(before.classId) === classId) return
      const current = getCurrentSchoolYear()
      if (!current) return
      const studentId = String(saved._id ?? saved.id)
      const enrollment = (await getAllDocuments('StudentEnrollment')).find(
        (e: any) => e.studentId === studentId && !e.deletedAt && yearIdOf('StudentEnrollment', e) === current.id
      )
      const cls = classId ? await getDocument('Class', classId) : null
      const levelId = orNull(cls?.levelId)
      if (enrollment) {
        if (orNull(enrollment.classId) === classId && (!levelId || enrollment.levelId === levelId)) return
        await saveEntity(
          'StudentEnrollment',
          { id: enrollment.id, classId, ...(levelId ? { levelId } : {}) },
          3,
          { skipHooks: true }
        )
      } else if (classId && levelId) {
        // Le niveau est obligatoire côté serveur : sans niveau connu pour la
        // classe, on ne crée pas d'inscription bancale.
        await saveEntity(
          'StudentEnrollment',
          {
            id: crypto.randomUUID(),
            studentId,
            academicYearId: current.id,
            academicYearLabel: current.label,
            levelId,
            classId,
            reinscriptionStatus: 'INSCRIT_ACTIF',
          },
          3,
          { skipHooks: true }
        )
      }
      return
    }

    if (entityType === 'StudentEnrollment' && 'classId' in patch && saved.studentId) {
      const classId = orNull(saved.classId)
      if (before && orNull(before.classId) === classId) return
      const current = getCurrentSchoolYear()
      if (!current || yearIdOf('StudentEnrollment', saved) !== current.id) return
      const student = await getDocument('Student', saved.studentId)
      if (student && orNull(student.classId) !== classId) {
        await saveEntity('Student', { id: saved.studentId, classId }, 3, { skipHooks: true })
      }
    }
  } catch (err) {
    // La donnée principale est enregistrée ; la mise en cohérence sera
    // refaite à la prochaine modification. On le signale sans bloquer.
    console.warn(`[année scolaire] cohérence non appliquée après ${entityType}`, err)
  }
}

export async function deleteEntity(entityType: EntityType, id: string): Promise<boolean> {
  assertWritable()
  const db = createDatabase(entityType)
  try {
    let doc: any
    try {
      doc = await db.get(id)
    } catch {
      logAudit({ action: 'DELETE', entityType, entityId: id }).catch(() => {})
      return true
    }
    const tombstone = {
      ...doc,
      _deleted: true,
      tenantId: doc.tenantId || getCurrentTenantId(),
      deletedAt: trustedNowIso(),
    }
    await db.put(tombstone)
    logAudit({ action: 'DELETE', entityType, entityId: id, oldValue: doc }).catch(() => {})
    return true
  } finally {
    db.close()
  }
}
