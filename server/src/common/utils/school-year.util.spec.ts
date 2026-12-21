import { yearIdForDate, academicYearIdForDate } from './school-year.util';

describe('année scolaire d’une date (serveur)', () => {
  const years = [
    { id: 'y2', endDate: new Date('2027-06-30T00:00:00Z') },
    { id: 'y1', endDate: new Date('2026-06-30T00:00:00Z') },
  ];

  it('rend l’année qui contient la date, dernier jour compris', () => {
    expect(yearIdForDate(years, new Date('2026-03-01T08:00:00Z'))).toBe('y1');
    expect(yearIdForDate(years, new Date('2026-06-30T15:00:00Z'))).toBe('y1');
  });

  it('pendant les vacances, l’année suivante ; avant la première, la première', () => {
    expect(yearIdForDate(years, new Date('2026-08-17T00:00:00Z'))).toBe('y2');
    expect(yearIdForDate(years, new Date('2020-01-01T00:00:00Z'))).toBe('y1');
  });

  it('après la dernière année, la dernière ; sans année, rien', () => {
    expect(yearIdForDate(years, new Date('2030-01-01T00:00:00Z'))).toBe('y2');
    expect(yearIdForDate([], new Date())).toBeNull();
  });

  it('lit les années de l’établissement demandé', async () => {
    const findMany = jest.fn().mockResolvedValue(years);
    const id = await academicYearIdForDate(
      { academicYear: { findMany } },
      't1',
      new Date('2026-09-10T00:00:00Z'),
    );
    expect(findMany).toHaveBeenCalledWith({
      where: { tenantId: 't1' },
      select: { id: true, endDate: true },
    });
    expect(id).toBe('y2');
  });
});
