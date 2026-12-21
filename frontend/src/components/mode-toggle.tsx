import { Moon, Sun } from 'lucide-react'
import { useTheme } from '@/components/theme-provider'
import { cn } from '@/lib/utils'

/** Thème effectivement affiché (« système » résolu via le réglage de l'OS). */
function isDarkNow(theme: string): boolean {
  if (theme === 'system') return window.matchMedia('(prefers-color-scheme: dark)').matches
  return theme === 'dark'
}

/**
 * Interrupteur clair / sombre : le bouton glisse d'un côté à l'autre, le
 * soleil tourne et laisse place à la lune, le fond passe du jour à la nuit.
 */
export function ModeToggle(): JSX.Element {
  const { theme, setTheme } = useTheme()
  const dark = isDarkNow(theme)

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label={dark ? 'Passer en thème clair' : 'Passer en thème sombre'}
      title={dark ? 'Thème sombre' : 'Thème clair'}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={cn(
        'relative inline-flex h-7 w-[52px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        dark ? 'bg-slate-700' : 'bg-sky-200'
      )}
    >
      {/* Décor du fond : étoiles la nuit, petit nuage le jour. */}
      <span
        aria-hidden
        className={cn(
          'absolute left-2 top-1/2 h-1 w-1 -translate-y-1/2 rounded-full bg-white transition-all duration-500',
          dark ? 'opacity-90 scale-100' : 'opacity-0 scale-0'
        )}
      />
      <span
        aria-hidden
        className={cn(
          'absolute left-[15px] top-[7px] h-[3px] w-[3px] rounded-full bg-white transition-all delay-100 duration-500',
          dark ? 'opacity-70 scale-100' : 'opacity-0 scale-0'
        )}
      />
      <span
        aria-hidden
        className={cn(
          'absolute right-2 top-1/2 h-2 w-3.5 -translate-y-1/2 rounded-full bg-white/90 transition-all duration-500',
          dark ? 'translate-x-2 opacity-0' : 'translate-x-0 opacity-100'
        )}
      />
      {/* Bouton qui glisse. */}
      <span
        className={cn(
          'relative z-10 flex h-6 w-6 items-center justify-center rounded-full transition-all duration-500 [transition-timing-function:cubic-bezier(.34,1.56,.64,1)]',
          dark ? 'translate-x-6 bg-slate-900' : 'translate-x-0 bg-white'
        )}
      >
        <Sun
          className={cn(
            'absolute h-3.5 w-3.5 text-amber-500 transition-all duration-500',
            dark ? 'rotate-90 scale-0 opacity-0' : 'rotate-0 scale-100 opacity-100'
          )}
          strokeWidth={2.25}
        />
        <Moon
          className={cn(
            'absolute h-3.5 w-3.5 text-sky-200 transition-all duration-500',
            dark ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-0 opacity-0'
          )}
          strokeWidth={2.25}
        />
      </span>
    </button>
  )
}
