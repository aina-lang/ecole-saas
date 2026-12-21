'use client'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { getPhotoUrl } from '@/api/client'
import { useLocalPhotoSrc } from '@/lib/use-local-photo-src'
import { cn } from '@/lib/utils'

interface StudentPhotoProps {
  src?: string | null
  alt?: string
  initials: string
  className?: string
  entityId?: string
  fallbackClassName?: string
}

/** Teintes douces et neutres pour les initiales, choisies d'après le nom. */
const TINTS = [
  'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200',
  'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
  'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
]

function tintFor(key: string): string {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return TINTS[h % TINTS.length]
}

export function StudentPhoto({ src, alt, initials, className, fallbackClassName }: StudentPhotoProps) {
  const photoSrc = useLocalPhotoSrc(src)

  return (
    <Avatar className={className}>
      <AvatarImage src={getPhotoUrl(photoSrc)} alt={alt} />
      <AvatarFallback className={cn('text-xs font-semibold', tintFor(alt || initials || '?'), fallbackClassName)}>{initials || '?'}</AvatarFallback>
    </Avatar>
  )
}
