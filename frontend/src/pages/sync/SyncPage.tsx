import { useEffect, useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { format, formatDistanceToNow } from 'date-fns'
import { fr } from 'date-fns/locale'
import {
  AlertTriangle,
  Briefcase,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CloudDownload,
  CloudUpload,
  GraduationCap,
  HardDrive,
  Layers,
  RefreshCw,
  Server,
  Wallet,
  Wifi,
  WifiOff,
  type LucideIcon
} from 'lucide-react'
import { getSyncStatus, performSync } from '@/lib/db/sync-manager'
import { getCouchDBInfo } from '@/lib/db/pouchdb'
import { hideServerAddress } from '@/lib/redact'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/layout/page'
import { cn } from '@/lib/utils'

interface PendingEntity {
  entityType: string
  count: number
  error?: string | null
  inactive?: boolean
}

interface SyncStatus {
  isOnline: boolean
  isSyncing: boolean
  lastSyncAt: string | null
  pendingCount: number
  pendingDetails: PendingEntity[]
  conflictCount: number
}

const ENTITY_LABELS: Record<string, string> = {
  Student: 'Élèves',
  User: 'Utilisateurs',
  Teacher: 'Enseignants',
  Class: 'Classes',
  Level: 'Niveaux',
  Subject: 'Matières',
  Grade: 'Notes',
  Attendance: 'Présences',
  Payment: 'Paiements',
  FeeStructure: 'Frais',
  TimetableSlot: 'Emploi du temps',
  Message: 'Messages',
  AcademicYear: 'Années scolaires',
  Period: 'Périodes',
  StudentEnrollment: 'Inscriptions',
  Promotion: 'Promotions',
  TenantSetting: 'Paramètres',
  GradeConfig: 'Barèmes',
  StudentDocument: 'Documents',
  Holiday: 'Vacances',
  TeacherAttendance: 'Présences enseignants',
  TeacherContract: 'Contrats',
  TeacherPayment: 'Paie',
  Parent: 'Parents',
  AuditLog: "Journal d'activité"
}
const entityLabel = (t: string): string => ENTITY_LABELS[t] ?? t

// Familles de données, dans l'ordre où l'école les pense.
const GROUPS: { title: string; icon: LucideIcon; types: string[] }[] = [
  {
    title: 'Scolarité',
    icon: GraduationCap,
    types: [
      'Student',
      'StudentEnrollment',
      'Class',
      'Level',
      'Subject',
      'TimetableSlot',
      'StudentDocument',
      'Parent',
      'Promotion'
    ]
  },
  {
    title: 'Notes et présences',
    icon: ClipboardCheck,
    types: ['Grade', 'GradeConfig', 'Attendance', 'Period']
  },
  { title: 'Finances', icon: Wallet, types: ['Payment', 'FeeStructure'] },
  {
    title: 'Personnel',
    icon: Briefcase,
    types: ['Teacher', 'TeacherContract', 'TeacherPayment', 'TeacherAttendance']
  },
  {
    title: 'Établissement',
    icon: Building2,
    types: ['AcademicYear', 'Holiday', 'TenantSetting', 'User', 'Message', 'AuditLog']
  }
]

type Tone = 'ok' | 'pending' | 'inactive' | 'error' | 'sync'

const TONE: Record<Tone, { soft: string; text: string; dot: string }> = {
  ok: { soft: 'bg-success/10 text-success', text: 'text-success', dot: 'bg-success' },
  pending: {
    soft: 'bg-highlight/20 text-highlight-foreground',
    text: 'text-highlight-foreground',
    dot: 'bg-highlight'
  },
  error: {
    soft: 'bg-destructive/10 text-destructive',
    text: 'text-destructive',
    dot: 'bg-destructive'
  },
  inactive: {
    soft: 'bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
    dot: 'bg-muted-foreground/50'
  },
  sync: { soft: 'bg-primary/10 text-primary', text: 'text-primary', dot: 'bg-primary' }
}

const toneOf = (p: PendingEntity): Tone =>
  p.error ? 'error' : p.inactive ? 'inactive' : p.count > 0 ? 'pending' : 'ok'

const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`

/** Nombre de colonnes des familles selon la largeur (points de rupture md / xl). */
function useColumnCount(): number {
  const read = (): number =>
    window.matchMedia('(min-width: 1280px)').matches
      ? 3
      : window.matchMedia('(min-width: 768px)').matches
        ? 2
        : 1
  const [count, setCount] = useState(read)
  useEffect(() => {
    const onResize = (): void => setCount(read())
    window.addEventListener('resize', onResize)
    return (): void => window.removeEventListener('resize', onResize)
  }, [])
  return count
}

/** Range les cartes dans la colonne la moins haute, dans l'ordre : pas de trou sous les petites familles. */
function balance<T extends { items: unknown[] }>(cards: T[], columns: number): T[][] {
  const cols: T[][] = Array.from({ length: columns }, () => [])
  const heights = new Array<number>(columns).fill(0)
  for (const card of cards) {
    const i = heights.indexOf(Math.min(...heights))
    cols[i].push(card)
    heights[i] += card.items.length + 2 // + en-tête de carte
  }
  return cols.filter((c) => c.length > 0)
}

function statusText(p: PendingEntity): string {
  switch (toneOf(p)) {
    case 'error':
      return 'Erreur'
    case 'inactive':
      return 'Inactive'
    case 'pending':
      return `${p.count} en attente`
    default:
      return 'À jour'
  }
}

export function SyncPage(): React.JSX.Element {
  const queryClient = useQueryClient()

  const { data: status } = useQuery({
    queryKey: ['sync-status'],
    queryFn: async () => (await getSyncStatus()) as SyncStatus,
    refetchInterval: 5000
  })

  // « il y a 2 minutes » doit vieillir même quand l'état ne change pas.
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 30000)
    return (): void => clearInterval(id)
  }, [])

  const forceSyncMutation = useMutation({
    mutationFn: async (): Promise<void> => {
      await performSync()
    },
    onSuccess: (): void => {
      queryClient.invalidateQueries({ queryKey: ['sync-status'] })
      toast.success('Synchronisation terminée')
    },
    onError: (): unknown => toast.error('Erreur lors de la synchronisation')
  })

  const online = !!status?.isOnline
  const syncing = forceSyncMutation.isPending || !!status?.isSyncing
  const pending = status?.pendingCount ?? 0
  const conflicts = status?.conflictCount ?? 0
  const details = status?.pendingDetails ?? []
  // Ni l'adresse du serveur ni l'identifiant CouchDB : l'infrastructure n'a
  // pas à apparaître dans l'application.
  const service = getCouchDBInfo()
  const serviceOk = !!service.user

  const errors = details.filter((p) => p.error)
  const issues = [...details]
    .filter((p) => toneOf(p) !== 'ok')
    .sort((a, b) => Number(!!b.error) - Number(!!a.error) || b.count - a.count)

  const groups = useMemo(() => {
    const byType = new Map(details.map((p) => [p.entityType, p]))
    const placed = new Set<string>()
    const out = GROUPS.map((g) => {
      const items = g.types.flatMap((t) => (byType.has(t) ? [byType.get(t)!] : []))
      items.forEach((p) => placed.add(p.entityType))
      return { ...g, items }
    })
    const rest = details.filter((p) => !placed.has(p.entityType))
    if (rest.length) out.push({ title: 'Autres', icon: Layers, types: [], items: rest })
    return out.filter((g) => g.items.length > 0)
  }, [details])

  // État global, du plus grave au plus calme.
  const state: { tone: Tone; icon: LucideIcon; title: string; hint: string } = errors.length
    ? {
        tone: 'error',
        icon: AlertTriangle,
        title: 'Des erreurs bloquent la synchronisation',
        hint: `${plural(errors.length, 'type de données en erreur', 'types de données en erreur')} — détail ci-dessous.`
      }
    : conflicts
      ? {
          tone: 'error',
          icon: AlertTriangle,
          title: 'Conflits à résoudre',
          hint: `${plural(conflicts, 'conflit', 'conflits')} entre ce poste et le serveur.`
        }
      : online && !serviceOk
        ? {
            tone: 'error',
            icon: Server,
            title: 'Service de synchronisation injoignable',
            hint: service.error
              ? hideServerAddress(service.error)
              : "Les accès n'ont pas encore été reçus : aucun échange possible pour l'instant."
          }
        : !online
          ? {
              tone: 'pending',
              icon: WifiOff,
              title: 'Hors ligne',
              hint: pending
                ? `${plural(pending, 'modification sera envoyée', 'modifications seront envoyées')} au retour du réseau.`
                : 'Vous pouvez continuer à travailler : tout sera envoyé au retour du réseau.'
            }
          : pending
            ? {
                tone: 'pending',
                icon: CloudUpload,
                title: 'Envoi en cours',
                hint: `${plural(pending, 'modification', 'modifications')} en attente d'envoi vers le serveur.`
              }
            : syncing
              ? {
                  tone: 'sync',
                  icon: RefreshCw,
                  title: 'Échange en cours',
                  hint: 'Réception des dernières modifications des autres postes…'
                }
              : {
                  tone: 'ok',
                  icon: CheckCircle2,
                  title: 'Tout est synchronisé',
                  hint: 'Ce poste et le serveur ont les mêmes données.'
                }

  const columnCount = useColumnCount()
  const columns = balance(groups, columnCount)

  const lastExchange = status?.lastSyncAt ? new Date(status.lastSyncAt) : null
  const total = details.length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Synchronisation"
        description="Échange des données entre ce poste et le serveur de l'établissement."
      />

      {/* État : ce qu'il faut savoir d'un coup d'œil, et la seule action utile. */}
      <section className="glass rounded-3xl p-6">
        <div className="flex flex-wrap items-center gap-5">
          <span
            className={cn(
              'relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl',
              TONE[state.tone].soft
            )}
          >
            {state.tone === 'sync' && (
              <span className="absolute inset-0 animate-ping rounded-2xl bg-primary/10" />
            )}
            <state.icon className={cn('h-8 w-8', state.tone === 'sync' && 'animate-spin')} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-xl font-semibold tracking-tight">{state.title}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{state.hint}</p>
          </div>
          <Button
            size="lg"
            className="rounded-xl"
            onClick={() =>
              online
                ? forceSyncMutation.mutate()
                : toast.error('Impossible de synchroniser hors ligne')
            }
            disabled={syncing || !online}
          >
            <RefreshCw className={cn('mr-2 h-4 w-4', syncing && 'animate-spin')} />
            {syncing ? 'Synchronisation…' : 'Synchroniser maintenant'}
          </Button>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <Stat
            icon={online ? Wifi : WifiOff}
            label="Réseau"
            value={online ? 'En ligne' : 'Hors ligne'}
            tone={online ? 'ok' : 'error'}
          />
          <Stat
            icon={Server}
            label="Service"
            value={serviceOk ? 'Connecté' : 'Injoignable'}
            tone={serviceOk ? 'ok' : 'error'}
          />
          <Stat
            icon={Clock}
            label="Dernier échange"
            value={
              lastExchange
                ? formatDistanceToNow(lastExchange, { locale: fr, addSuffix: true })
                : 'Pas encore'
            }
            title={
              lastExchange
                ? format(lastExchange, 'dd/MM/yyyy à HH:mm:ss', { locale: fr })
                : "Aucun échange depuis l'ouverture de l'application"
            }
          />
          <Stat
            icon={CloudUpload}
            label="En attente d'envoi"
            value={String(pending)}
            tone={pending ? 'pending' : undefined}
          />
          <Stat
            icon={AlertTriangle}
            label="Conflits"
            value={String(conflicts)}
            tone={conflicts ? 'error' : undefined}
          />
        </dl>
      </section>

      {/* Données : d'abord ce qui demande attention, puis tout, rangé par famille. */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
          <h2 className="font-display text-base font-semibold">Données synchronisées</h2>
          {total > 0 && (
            <p className="text-sm text-muted-foreground">
              {issues.length === 0
                ? `${plural(total, 'type de données', 'types de données')}, tous à jour`
                : `${issues.length} à surveiller sur ${total}`}
            </p>
          )}
        </div>

        {total === 0 ? (
          <div className="glass rounded-2xl px-5 py-8 text-center text-sm text-muted-foreground">
            Aucune information de réplication pour le moment.
          </div>
        ) : (
          <>
            {issues.length > 0 && (
              <ul className="glass space-y-1 rounded-2xl p-2">
                {issues.map((p) => {
                  const tone = toneOf(p)
                  return (
                    <li
                      key={p.entityType}
                      className="flex items-start gap-3 rounded-xl px-3 py-2.5"
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                          TONE[tone].soft
                        )}
                      >
                        {tone === 'error' ? (
                          <AlertTriangle className="h-4 w-4" />
                        ) : tone === 'pending' ? (
                          <CloudUpload className="h-4 w-4" />
                        ) : (
                          <Clock className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{entityLabel(p.entityType)}</p>
                        <p
                          className={cn(
                            'mt-0.5 break-words text-xs',
                            tone === 'error' ? 'text-destructive' : 'text-muted-foreground'
                          )}
                        >
                          {tone === 'error'
                            ? hideServerAddress(p.error ?? '')
                            : tone === 'pending'
                              ? `${plural(p.count, 'modification', 'modifications')} en attente d'envoi.`
                              : 'Réplication arrêtée : « Synchroniser maintenant » la relance.'}
                        </p>
                      </div>
                      <span
                        className={cn('mt-1.5 shrink-0 text-xs font-semibold', TONE[tone].text)}
                      >
                        {statusText(p)}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}

            {/* Familles réparties en colonnes équilibrées (hauteurs inégales, sans trous). */}
            <div
              className="grid items-start gap-4"
              style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
            >
              {columns.map((column, ci) => (
                <div key={ci} className="space-y-4">
                  {column.map((g) => {
                    const ok = g.items.filter((p) => toneOf(p) === 'ok').length
                    const allOk = ok === g.items.length
                    return (
                      <div key={g.title} className="glass rounded-2xl p-4">
                        <div className="mb-2 flex items-center gap-2.5">
                          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary">
                            <g.icon className="h-4 w-4" />
                          </span>
                          <h3 className="text-sm font-semibold">{g.title}</h3>
                          <span
                            className={cn(
                              'ml-auto flex items-center gap-1 text-xs font-medium',
                              allOk ? 'text-success' : 'text-highlight-foreground'
                            )}
                          >
                            {allOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
                            {allOk ? 'À jour' : `${ok}/${g.items.length} à jour`}
                          </span>
                        </div>
                        <ul>
                          {g.items.map((p) => {
                            const tone = toneOf(p)
                            return (
                              <li
                                key={p.entityType}
                                className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm"
                              >
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 shrink-0 rounded-full',
                                    TONE[tone].dot
                                  )}
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {entityLabel(p.entityType)}
                                </span>
                                <span
                                  className={cn(
                                    'shrink-0 text-xs',
                                    tone === 'ok'
                                      ? 'text-muted-foreground'
                                      : cn('font-medium', TONE[tone].text)
                                  )}
                                >
                                  {statusText(p)}
                                </span>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Fonctionnement, en trois temps. */}
      <section className="glass rounded-2xl p-5">
        <h2 className="mb-4 font-display text-base font-semibold">Comment ça marche</h2>
        <ol className="grid gap-5 md:grid-cols-3">
          {[
            {
              icon: HardDrive,
              title: 'Enregistré sur ce poste',
              text: "Chaque saisie est d'abord gardée ici : l'application fonctionne même sans Internet."
            },
            {
              icon: CloudUpload,
              title: 'Envoyé au serveur',
              text: "Dès que le réseau est là, les modifications partent d'elles-mêmes, en continu."
            },
            {
              icon: CloudDownload,
              title: 'Reçu des autres postes',
              text: "Les saisies des collègues arrivent automatiquement. « Synchroniser maintenant » ne sert qu'en cas de doute."
            }
          ].map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <s.icon className="h-4 w-4" />
                <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                  {i + 1}
                </span>
              </span>
              <div>
                <p className="text-sm font-medium">{s.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  )
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
  title
}: {
  icon: LucideIcon
  label: string
  value: string
  tone?: Tone
  title?: string
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-background/60 px-4 py-3" title={title}>
      <span
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
          tone ? TONE[tone].soft : 'bg-muted text-muted-foreground'
        )}
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd
          className={cn(
            'truncate text-sm font-semibold tabular-nums',
            tone && tone !== 'ok' && TONE[tone].text
          )}
        >
          {value}
        </dd>
      </div>
    </div>
  )
}
