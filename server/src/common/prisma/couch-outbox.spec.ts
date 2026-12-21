import { PrismaService } from './prisma.service';

// Le client Prisma n'est pas connecté : on remplace la table couch_outbox par
// un double en mémoire et le writer CouchDB par un faux contrôlable.
function setup() {
  process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
  const service = new PrismaService();
  const rows = new Map<string, any>();
  let clock = 0;
  const outbox = {
    findMany: jest.fn(async (args?: any) => {
      const all = [...rows.values()];
      if (!args?.where) return all;
      return all.filter((r) => r.nextAttemptAt <= args.where.nextAttemptAt.lte);
    }),
    upsert: jest.fn(async ({ where, create, update }: any) => {
      const key = `${where.model_docId.model}/${where.model_docId.docId}`;
      const prev = rows.get(key);
      const row = prev
        ? { ...prev, ...update, updatedAt: ++clock }
        : {
            id: key,
            attempts: 0,
            nextAttemptAt: new Date(0),
            ...create,
            updatedAt: ++clock,
          };
      rows.set(key, row);
      return row;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      let count = 0;
      for (const [k, r] of rows) {
        const match = where.id
          ? r.id === where.id && r.updatedAt === where.updatedAt
          : r.model === where.model && r.docId === where.docId;
        if (match) {
          rows.delete(k);
          count++;
        }
      }
      return { count };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const r = [...rows.values()].find(
        (x) => x.id === where.id && x.updatedAt === where.updatedAt,
      );
      if (r) Object.assign(r, data);
      return { count: r ? 1 : 0 };
    }),
  };
  Object.defineProperty(service, 'couchOutbox', { value: outbox });
  const writer = { writeDocument: jest.fn() };
  service.setCouchDbWriter(writer as any);
  jest
    .spyOn((service as any).logger, 'warn')
    .mockImplementation(() => undefined);
  jest
    .spyOn((service as any).logger, 'log')
    .mockImplementation(() => undefined);
  return { service, rows, writer };
}

const flush = () => new Promise((r) => setImmediate(r));
const grade = (score: number) => ({ id: 'g1', tenantId: 't1', score });

describe('Reprise des écritures vers CouchDB', () => {
  it('met en file un envoi échoué puis le renvoie au passage suivant', async () => {
    const { service, rows, writer } = setup();
    writer.writeDocument.mockRejectedValueOnce(
      new Error('CouchDB injoignable'),
    );
    service.notifyWrite('Grade', grade(12));
    await flush();
    expect(rows.get('Grade/g1')).toMatchObject({
      tenantId: 't1',
      payload: expect.objectContaining({ _id: 'g1', score: 12 }),
    });

    writer.writeDocument.mockResolvedValueOnce({ id: 'g1', rev: '2' });
    await expect(service.drainCouchOutbox()).resolves.toEqual({
      sent: 1,
      failed: 0,
    });
    expect(rows.size).toBe(0);
    expect(writer.writeDocument).toHaveBeenLastCalledWith(
      't1',
      'Grade',
      expect.objectContaining({ score: 12 }),
    );
  });

  it('retire de la file un document renvoyé avec succès par une écriture plus récente', async () => {
    const { service, rows, writer } = setup();
    writer.writeDocument.mockRejectedValueOnce(new Error('timeout'));
    service.notifyWrite('Grade', grade(10));
    await flush();
    expect(rows.size).toBe(1);
    writer.writeDocument.mockResolvedValueOnce({ id: 'g1', rev: '3' });
    service.notifyWrite('Grade', grade(15));
    await flush();
    expect(rows.size).toBe(0);
  });

  it("ne remet pas en file une version périmée quand l'échec arrive après un envoi plus récent réussi", async () => {
    const { service, rows, writer } = setup();
    let failOld!: (e: Error) => void;
    writer.writeDocument
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failOld = reject;
          }),
      )
      .mockResolvedValueOnce({ id: 'g1', rev: '2' });
    service.notifyWrite('Grade', grade(10));
    service.notifyWrite('Grade', grade(15));
    await flush();
    failOld(new Error('lent puis échec'));
    await flush();
    expect(rows.size).toBe(0);
  });

  it('espace les essais en échec : 30 s, 60 s… plafonné à 1 h', async () => {
    expect(PrismaService.retryDelayMs(1)).toBe(30_000);
    expect(PrismaService.retryDelayMs(2)).toBe(60_000);
    expect(PrismaService.retryDelayMs(20)).toBe(3_600_000);

    const { service, rows, writer } = setup();
    writer.writeDocument.mockRejectedValue(new Error('toujours en panne'));
    service.notifyWrite('Grade', grade(10));
    await flush();
    await expect(service.drainCouchOutbox()).resolves.toEqual({
      sent: 0,
      failed: 1,
    });
    const row = rows.get('Grade/g1');
    expect(row.attempts).toBe(1);
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 25_000);
  });

  it('ne propage jamais les secrets du modèle User', async () => {
    const { service, writer } = setup();
    writer.writeDocument.mockResolvedValue({ id: 'u1', rev: '1' });
    service.notifyWrite('User', {
      id: 'u1',
      tenantId: 't1',
      email: 'a@b.mg',
      passwordHash: 'x',
      refreshToken: 'y',
    });
    await flush();
    const sentDoc = writer.writeDocument.mock.calls[0][2];
    expect(sentDoc).not.toHaveProperty('passwordHash');
    expect(sentDoc).not.toHaveProperty('refreshToken');
  });
});
