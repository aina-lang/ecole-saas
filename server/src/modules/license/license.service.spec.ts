import { BadRequestException } from '@nestjs/common';
import { LicenseService, UNLIMITED } from './license.service';
import { statusFromDates } from './billing-state';

const DAY = 86_400_000;
const future = () => new Date(Date.now() + 30 * DAY);
const past = () => new Date(Date.now() - DAY);

function makePrisma() {
  return {
    license: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn((x) => x),
    },
    tenant: {
      update: jest.fn((x) => x),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 't1',
        name: 'École',
        status: 'ACTIVE',
        trialEndsAt: null,
        currentPeriodEnd: future(),
        maxStudents: UNLIMITED,
        maxTeachers: UNLIMITED,
        maxStorageMb: 1000,
        licenseKey: null,
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    student: { count: jest.fn().mockResolvedValue(3) },
    teacher: { count: jest.fn().mockResolvedValue(1) },
    $transaction: jest.fn((ops) => Promise.all(ops)),
  };
}

const CODE = 'ABCDEFGHJKLMNPQR';
const license = (over: object = {}) => ({
  id: 'lic1',
  code: CODE,
  tenantId: 't1',
  email: 'admin@ecole.mg',
  expiresAt: future(),
  activatedAt: null,
  revokedAt: null,
  ...over,
});

describe('LicenseService.activate', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: LicenseService;
  beforeEach(() => {
    prisma = makePrisma();
    service = new LicenseService(prisma as any);
  });

  it('active un code valide : ACTIVE, échéance de la licence, sans limite', async () => {
    const lic = license();
    prisma.license.findUnique.mockResolvedValueOnce(lic);
    await service.activate('t1', 'abcd-efgh-jklm-npqr');
    expect(prisma.tenant.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: expect.objectContaining({
        status: 'ACTIVE',
        currentPeriodEnd: lic.expiresAt,
        maxStudents: UNLIMITED,
        maxTeachers: UNLIMITED,
        licenseKey: CODE,
      }),
    });
  });

  it.each([
    ['un code trop court', 'ABCD-EFGH', null, /16 caractères/],
    ['un code inconnu', CODE, null, /inconnu/],
    [
      'un code émis pour un autre établissement',
      CODE,
      license({ tenantId: 'autre' }),
      /autre établissement/,
    ],
    ['un code révoqué', CODE, license({ revokedAt: new Date() }), /révoqué/],
    ['un code expiré', CODE, license({ expiresAt: past() }), /expiré/],
  ])(
    'refuse %s sans toucher à l’établissement',
    async (_label, code, found, message) => {
      prisma.license.findUnique.mockResolvedValueOnce(found);
      const result = service.activate('t1', code as string);
      await expect(result).rejects.toBeInstanceOf(BadRequestException);
      await expect(result).rejects.toThrow(message as RegExp);
      expect(prisma.tenant.update).not.toHaveBeenCalled();
    },
  );
});

describe('LicenseService.expireOverdue', () => {
  it('passe en lecture seule les essais et licences échus, et signale une école ACTIVE sans échéance', async () => {
    const prisma = makePrisma();
    prisma.tenant.findMany.mockResolvedValueOnce([
      { id: 't9', name: 'Sans fin' },
    ]);
    const service = new LicenseService(prisma as any);
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);
    await service.expireOverdue();
    const calls = prisma.tenant.updateMany.mock.calls.map(([arg]) => arg);
    expect(calls).toContainEqual({
      where: { status: 'TRIAL', trialEndsAt: { lt: expect.any(Date) } },
      data: { status: 'PAST_DUE' },
    });
    expect(calls).toContainEqual({
      where: { status: 'ACTIVE', currentPeriodEnd: { lt: expect.any(Date) } },
      data: { status: 'PAST_DUE' },
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ACTIVE sans date de fin'),
    );
  });
});

describe('LicenseService.getStatus', () => {
  it('rend l’historique des licences avec leurs règlements, codes formatés', async () => {
    const prisma = makePrisma();
    const paidAt = new Date('2026-12-01');
    prisma.license.findMany.mockResolvedValueOnce([
      {
        code: CODE,
        issuedAt: paidAt,
        expiresAt: future(),
        activatedAt: null,
        revokedAt: null,
        payments: [
          { amount: 600000, method: 'MOBILE_MONEY', paidAt, reference: 'MP1' },
        ],
      },
    ]);
    const status = await new LicenseService(prisma as any).getStatus('t1');
    expect(status.history).toEqual([
      expect.objectContaining({
        code: 'ABCD-EFGH-JKLM-NPQR',
        payments: [
          { amount: 600000, method: 'MOBILE_MONEY', paidAt, reference: 'MP1' },
        ],
      }),
    ]);
    expect(status.usage).toEqual({ students: 3, teachers: 1 });
  });
});

describe('statusFromDates', () => {
  it('ACTIVE seulement avec une échéance à venir', () => {
    expect(
      statusFromDates({ currentPeriodEnd: future(), trialEndsAt: null }),
    ).toBe('ACTIVE');
    expect(
      statusFromDates({ currentPeriodEnd: past(), trialEndsAt: null }),
    ).toBe('PAST_DUE');
    expect(statusFromDates({ currentPeriodEnd: null, trialEndsAt: null })).toBe(
      'PAST_DUE',
    );
  });
  it('TRIAL pendant l’essai, lecture seule après', () => {
    expect(
      statusFromDates({ currentPeriodEnd: null, trialEndsAt: future() }),
    ).toBe('TRIAL');
    expect(
      statusFromDates({ currentPeriodEnd: null, trialEndsAt: past() }),
    ).toBe('PAST_DUE');
  });
  it('une licence échue ne revient pas à l’essai', () => {
    expect(
      statusFromDates({ currentPeriodEnd: past(), trialEndsAt: future() }),
    ).toBe('PAST_DUE');
  });
});
