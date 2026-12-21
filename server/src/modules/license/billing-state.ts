import type { TenantStatus } from '@prisma/client';

/**
 * Le statut auquel un établissement a droit d'après ses seules dates : jamais
 * ACTIVE sans fin de période payée encore à venir. Sert partout où un statut
 * est rétabli (réactivation après suspension) pour qu'aucun chemin ne donne
 * une licence sans échéance.
 */
export function statusFromDates(
  tenant: { currentPeriodEnd: Date | null; trialEndsAt: Date | null },
  now: Date = new Date(),
): Extract<TenantStatus, 'ACTIVE' | 'TRIAL' | 'PAST_DUE'> {
  if (
    tenant.currentPeriodEnd &&
    tenant.currentPeriodEnd.getTime() > now.getTime()
  )
    return 'ACTIVE';
  if (
    !tenant.currentPeriodEnd &&
    tenant.trialEndsAt &&
    tenant.trialEndsAt.getTime() > now.getTime()
  )
    return 'TRIAL';
  return 'PAST_DUE';
}
