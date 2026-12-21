import 'reflect-metadata';
import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { assertOwnTenant } from './tenants.controller';
import { UpdateTenantDto } from './dto/update-tenant.dto';

const DAY = 86_400_000;

describe('assertOwnTenant', () => {
  it('laisse un administrateur agir sur son établissement', () => {
    expect(() =>
      assertOwnTenant({ tenantId: 't1', role: 'ADMIN' }, 't1'),
    ).not.toThrow();
  });
  it('refuse un administrateur sur un autre établissement', () => {
    expect(() =>
      assertOwnTenant({ tenantId: 't1', role: 'ADMIN' }, 't2'),
    ).toThrow(ForbiddenException);
  });
  it('laisse l’éditeur (SUPER_ADMIN) agir partout', () => {
    expect(() =>
      assertOwnTenant({ tenantId: 't1', role: 'SUPER_ADMIN' }, 't2'),
    ).not.toThrow();
  });
});

describe('UpdateTenantDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: object) =>
    pipe.transform(body, { type: 'body', metatype: UpdateTenantDto });

  it.each([
    { status: 'ACTIVE' },
    { plan: 'PROFESSIONAL' },
    { currentPeriodEnd: '2099-01-01' },
  ])(
    'refuse %o : le statut et l’échéance ne passent que par une licence',
    async (body) => {
      await expect(validate({ name: 'École', ...body })).rejects.toThrow();
    },
  );
  it('accepte le nom, le logo et la couleur', async () => {
    await expect(
      validate({ name: 'École', primaryColor: '#000' }),
    ).resolves.toMatchObject({ name: 'École' });
  });
});

describe('TenantsService', () => {
  function setup(tenant: object | null) {
    const prisma = {
      tenant: {
        findUnique: jest.fn().mockResolvedValue(tenant),
        update: jest.fn((x) => x),
      },
    };
    return { prisma, service: new TenantsService(prisma as any) };
  }

  it('update ne recopie que le nom, le logo et la couleur', async () => {
    const { prisma, service } = setup({ id: 't1' });
    await service.update('t1', { name: 'X', status: 'ACTIVE' } as any);
    expect(prisma.tenant.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { name: 'X', logoUrl: undefined, primaryColor: undefined },
    });
  });

  it.each([
    [
      'licence en cours',
      { currentPeriodEnd: new Date(Date.now() + DAY), trialEndsAt: null },
      'ACTIVE',
    ],
    [
      'essai en cours',
      { currentPeriodEnd: null, trialEndsAt: new Date(Date.now() + DAY) },
      'TRIAL',
    ],
    [
      'rien en cours',
      { currentPeriodEnd: null, trialEndsAt: new Date(Date.now() - DAY) },
      'PAST_DUE',
    ],
  ])(
    'lever une suspension (%s) rend le statut que les dates justifient',
    async (_l, dates, status) => {
      const { prisma, service } = setup(dates);
      await service.activate('t1');
      expect(prisma.tenant.update).toHaveBeenCalledWith({
        where: { id: 't1' },
        data: { status, suspendedAt: null },
      });
    },
  );
});
