import { ReactNode } from 'react'
import { WifiOff, Users, BookOpen, Wallet, ShieldCheck } from 'lucide-react'
import bg1 from '@/assets/bg1.jpg'
import { SupportContact } from '@/components/support-contact'

const FEATURES = [
  { icon: Users, text: 'Élèves, parents, enseignants et classes' },
  { icon: BookOpen, text: 'Notes, bulletins, présences et emplois du temps' },
  { icon: Wallet, text: 'Frais de scolarité, reçus et suivi des paiements' },
  { icon: WifiOff, text: 'Fonctionne sans Internet, se synchronise au retour du réseau' },
]

/**
 * Coquille des écrans publics (connexion, inscription) : panneau de marque
 * (photo teintée lagon, cadre arrondi) à gauche et formulaire dans une carte
 * de verre sur le fond mesh à droite.
 */
export function AuthShell({
  title,
  subtitle,
  eyebrow,
  children,
  footer,
  wide = false,
}: {
  title: string
  subtitle: string
  /** Petit libellé au-dessus du titre (ex. « Bon retour »). */
  eyebrow?: ReactNode
  children: ReactNode
  /** Ligne sous le formulaire (lien vers l'autre écran). */
  footer?: ReactNode
  /** Formulaire large (deux colonnes) pour tenir sans défilement. */
  wide?: boolean
}) {
  return (
    <div className="flex h-full w-full gap-3 bg-transparent p-3">
      {/* Panneau de marque : photo dans un cadre arrondi, teintée lagon. */}
      <aside
        className="relative hidden w-[44%] max-w-xl shrink-0 flex-col justify-between overflow-hidden rounded-[28px] bg-cover bg-center p-9 text-white lg:flex"
        style={{ backgroundImage: `url(${bg1})` }}
      >
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[hsl(178_80%_18%/0.92)] via-[hsl(190_70%_16%/0.75)] to-[hsl(205_60%_10%/0.9)]" />
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[hsl(170_80%_60%/0.25)] blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 -left-16 h-72 w-72 rounded-full bg-[hsl(45_100%_70%/0.18)] blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-white text-lg font-bold text-primary">S</div>
          <div className="leading-tight">
            <div className="font-display text-lg font-semibold tracking-tight">Sekoliko</div>
            <div className="text-xs text-white/70">Gestion scolaire hors ligne</div>
          </div>
        </div>

        <div className="relative space-y-7">
          <div className="space-y-3">
            <h2 className="text-[30px] font-semibold leading-[1.15] tracking-tight">
              Toute la vie de votre établissement, au même endroit.
            </h2>
            <p className="max-w-md text-sm leading-relaxed text-white/75">
              Pensée pour les écoles de Madagascar : simple, rapide et fiable même quand la
              connexion ne l'est pas.
            </p>
          </div>

          <ul className="grid grid-cols-2 gap-2.5">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex flex-col gap-2 rounded-2xl bg-white/10 p-3.5 text-[13px] leading-snug backdrop-blur-md">
                <f.icon className="h-4 w-4 text-[hsl(170_80%_75%)]" />
                <span className="text-white/90">{f.text}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative space-y-2 text-xs text-white/70">
          <p className="text-white/80">Abonnement, licence ou question :</p>
          <SupportContact compact className="text-white/90" />
          <div className="flex items-center justify-between pt-1">
            <span>© {new Date().getFullYear()} Sekoliko</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 backdrop-blur-md">
              <ShieldCheck className="h-3.5 w-3.5" />
              Données chiffrées et sauvegardées
            </span>
          </div>
        </div>
      </aside>

      {/* Formulaire : carte de verre posée sur le fond mesh. */}
      <main className="flex min-w-0 flex-1 items-center justify-center overflow-y-auto">
        <div className={wide ? 'glass w-full max-w-[640px] rounded-[28px] p-8 sm:p-10' : 'glass w-full max-w-[440px] rounded-[28px] p-8 sm:p-10'}>
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary text-lg font-bold text-primary-foreground">S</div>
            <span className="font-display text-lg font-semibold tracking-tight">Sekoliko</span>
          </div>

          {eyebrow && (
            <p className="mb-3 inline-flex rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{eyebrow}</p>
          )}
          <h1 className="text-[26px] font-semibold tracking-tight">{title}</h1>
          <p className={wide ? 'mb-6 mt-1.5 text-sm text-muted-foreground' : 'mb-7 mt-1.5 text-sm text-muted-foreground'}>{subtitle}</p>

          {children}

          {footer && <div className={wide ? 'mt-5 text-center text-sm text-muted-foreground' : 'mt-7 text-center text-sm text-muted-foreground'}>{footer}</div>}
        </div>
      </main>
    </div>
  )
}
