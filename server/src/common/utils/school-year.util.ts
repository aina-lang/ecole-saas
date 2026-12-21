/**
 * Année scolaire d'une date — même règle que les postes (frontend
 * src/lib/school-year/core.ts) : l'année qui contient la date ; entre deux
 * années (vacances), la suivante ; avant la première, la première ; après la
 * dernière, la dernière. Renvoie null si l'établissement n'a aucune année.
 */
export interface YearRow {
  id: string;
  endDate: Date;
}

export function yearIdForDate(years: YearRow[], date: Date): string | null {
  if (years.length === 0) return null;
  const sorted = [...years].sort(
    (a, b) => a.endDate.getTime() - b.endDate.getTime(),
  );
  // Le jour de fin compte en entier (une présence saisie l'après-midi du
  // dernier jour reste dans l'année).
  const endOfDay = (d: Date): number => d.getTime() + 86_400_000 - 1;
  const t = date.getTime();
  return (
    sorted.find((y) => t <= endOfDay(y.endDate)) ?? sorted[sorted.length - 1]
  ).id;
}

export async function academicYearIdForDate(
  prisma: { academicYear: { findMany: (args: any) => Promise<YearRow[]> } },
  tenantId: string,
  date: Date,
): Promise<string | null> {
  const years = await prisma.academicYear.findMany({
    where: { tenantId },
    select: { id: true, endDate: true },
  });
  return yearIdForDate(years, date);
}
