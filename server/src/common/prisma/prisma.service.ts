import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

import { SYNC_ENTITY_TYPES } from '../../modules/couchdb/couchdb.constants';

/**
 * Modèles Prisma dont les mutations doivent être propagées vers CouchDB
 * pour que les clients PouchDB reçoivent les changements en pull.
 * Dérivé de la source unique (couchdb.constants), moins les exclusions.
 */
const NON_PROPAGATED = new Set([
  // GradeConfig et TenantSetting : leurs lignes Postgres portent un id
  // synthétique (<tenantId>_<clé>) différent de l'_id client fixe — les
  // repropager créerait des doublons dans CouchDB. Ces entités sont
  // écrites uniquement par les clients.
  'GradeConfig',
  'TenantSetting',
]);
export const SYNCABLE_MODELS = new Set<string>(
  SYNC_ENTITY_TYPES.filter((e) => !NON_PROPAGATED.has(e)),
);

/**
 * Champs à ne jamais propager vers CouchDB (répliqué sur tous les postes du
 * tenant) : secrets de connexion du modèle User.
 */
const SENSITIVE_FIELDS = ['passwordHash', 'refreshToken', 'twoFactorSecret'];

/** Interface minimale pour éviter une dépendance circulaire avec CouchDbService */
export interface ICouchDbWriter {
  writeDocument(
    tenantId: string,
    entityType: string,
    doc: any,
  ): Promise<{ id: string; rev: string }>;
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private couchDbWriter: ICouchDbWriter | null = null;

  constructor() {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL,
    });
    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Injecte le writer CouchDB après la construction (évite la dépendance circulaire).
   * Appelé par SyncModule.onModuleInit().
   */
  setCouchDbWriter(writer: ICouchDbWriter): void {
    this.couchDbWriter = writer;
    this.logger.log(
      'CouchDB writer connecté — propagation Postgres→CouchDB active',
    );
  }

  /**
   * Propage une écriture PostgreSQL vers CouchDB (rupture #5 fix).
   *
   * Prisma v7 a supprimé $use(). Les services métier doivent appeler cette méthode
   * après leurs create/update/upsert pour propager vers CouchDB.
   *
   * Usage dans un service :
   *   const student = await this.prisma.student.create({ data: dto })
   *   this.prisma.notifyWrite('Student', student)  // ← ajouter cette ligne
   */
  notifyWrite(model: string, doc: any): void {
    if (!this.couchDbWriter || !SYNCABLE_MODELS.has(model)) return;
    if (!doc?.id || !doc?.tenantId) return;

    // Aplatir les relations imbriquées (user, classes, subjects, etc.)
    // pour que le client PouchDB puisse accéder aux détails directement.
    const flat: Record<string, unknown> = { ...doc };

    // Ne jamais répliquer les secrets (User.passwordHash & co) vers CouchDB.
    for (const f of SENSITIVE_FIELDS) delete flat[f];

    // User imbriqué → props user_ à la racine (firstName, email, etc.)
    const userObj = flat.user as Record<string, any> | undefined;
    if (userObj && typeof userObj === 'object') {
      for (const [k, v] of Object.entries(userObj)) {
        if (k !== 'phones' && !SENSITIVE_FIELDS.includes(k)) {
          flat[`user_${k}`] = v;
        }
      }
      // user.phones → user_phone_0_value, user_phone_1_value, etc.
      if (Array.isArray(userObj.phones)) {
        userObj.phones.forEach((p: any, i: number) => {
          flat[`user_phone_${i}`] = p.value;
        });
      }
      // Conserver user.id = userId (string) mais sans écraser les détails
      flat.user = { id: userObj.id || flat.userId };
    }

    // classes/subjects imbriqués → props class_X, subject_X
    if (Array.isArray(flat.classes)) {
      flat.classes.forEach((c: any, i: number) => {
        flat[`class_${i}_id`] = c.id;
        flat[`class_${i}_name`] = c.name;
      });
    }
    if (Array.isArray(flat.subjects)) {
      flat.subjects.forEach((s: any, i: number) => {
        flat[`subject_${i}_id`] = s.id;
        flat[`subject_${i}_name`] = s.name;
        flat[`subject_${i}_code`] = s.code;
      });
    }

    const couchDoc = {
      _id: flat.id,
      ...flat,
      ...(flat.deletedAt != null ? { _deleted: true } : {}),
    };

    // Sans attendre CouchDB : la réponse de l'API ne dépend pas de lui. En
    // cas d'échec, le document part en file de reprise (couch_outbox).
    void this.pushToCouch(model, doc.tenantId, flat.id as string, couchDoc);
  }

  // ─── Reprise des écritures vers CouchDB ──────────────────────────────────
  //
  // Un envoi qui échoue n'est plus perdu : il est rangé dans couch_outbox et
  // retenté par drainCouchOutbox() (CouchOutboxService, toutes les 30 s)
  // jusqu'à réussite. Une seule ligne par document, avec sa dernière version.

  /** Numéro du dernier envoi demandé par document : un échec plus ancien qu'un
   * envoi réussi ne doit pas remettre en file une version périmée. */
  private readonly latestPush = new Map<string, number>();
  private pushCounter = 0;
  /** Documents présents dans couch_outbox (évite une requête par écriture réussie). */
  private readonly queued = new Set<string>();
  private queuedLoaded = false;

  private async pushToCouch(
    model: string,
    tenantId: string,
    docId: string,
    couchDoc: any,
  ): Promise<void> {
    const key = `${model}/${docId}`;
    const seq = ++this.pushCounter;
    this.latestPush.set(key, seq);
    try {
      if (!this.couchDbWriter)
        throw new Error('writer CouchDB pas encore branché');
      await this.couchDbWriter.writeDocument(tenantId, model, { ...couchDoc });
      if (this.latestPush.get(key) === seq) await this.unqueue(model, docId);
    } catch (err) {
      const message = (err as Error)?.message ?? String(err);
      if (this.latestPush.get(key) === seq) {
        this.logger.warn(
          `[notifyWrite] Envoi CouchDB échoué pour ${key} : ${message} — mis en file de reprise`,
        );
        await this.enqueue(model, tenantId, docId, couchDoc, message);
      }
    } finally {
      if (this.latestPush.get(key) === seq) this.latestPush.delete(key);
    }
  }

  private async loadQueued(): Promise<void> {
    if (this.queuedLoaded) return;
    const rows = await this.couchOutbox.findMany({
      select: { model: true, docId: true },
    });
    for (const r of rows) this.queued.add(`${r.model}/${r.docId}`);
    this.queuedLoaded = true;
  }

  private async enqueue(
    model: string,
    tenantId: string,
    docId: string,
    payload: any,
    error: string,
  ): Promise<void> {
    try {
      await this.couchOutbox.upsert({
        where: { model_docId: { model, docId } },
        create: { model, docId, tenantId, payload, lastError: error },
        // Nouvelle version à envoyer : elle remplace la précédente et part au prochain passage.
        update: {
          tenantId,
          payload,
          lastError: error,
          nextAttemptAt: new Date(),
        },
      });
      this.queued.add(`${model}/${docId}`);
    } catch (err) {
      this.logger.error(
        `[couch_outbox] Impossible de mettre ${model}/${docId} en file : ${(err as Error).message}`,
      );
    }
  }

  private async unqueue(model: string, docId: string): Promise<void> {
    await this.loadQueued().catch(() => undefined);
    const key = `${model}/${docId}`;
    if (!this.queued.has(key)) return;
    await this.couchOutbox
      .deleteMany({ where: { model, docId } })
      .catch(() => undefined);
    this.queued.delete(key);
  }

  /** Délai avant le prochain essai : 30 s, puis doublé à chaque échec, plafonné à 1 h. */
  static retryDelayMs(attempts: number): number {
    return Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
  }

  /** Retente les envois dus ; rend le nombre de documents envoyés et restants en échec. */
  async drainCouchOutbox(
    limit = 100,
  ): Promise<{ sent: number; failed: number }> {
    if (!this.couchDbWriter) return { sent: 0, failed: 0 };
    await this.loadQueued().catch(() => undefined);
    const due = await this.couchOutbox.findMany({
      where: { nextAttemptAt: { lte: new Date() } },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    });
    let sent = 0;
    let failed = 0;
    for (const row of due) {
      try {
        await this.couchDbWriter.writeDocument(row.tenantId, row.model, {
          ...(row.payload as object),
        });
        // Seulement si la ligne n'a pas reçu une version plus récente entre-temps.
        const { count } = await this.couchOutbox.deleteMany({
          where: { id: row.id, updatedAt: row.updatedAt },
        });
        if (count) this.queued.delete(`${row.model}/${row.docId}`);
        sent++;
      } catch (err) {
        failed++;
        const attempts = row.attempts + 1;
        await this.couchOutbox
          .updateMany({
            where: { id: row.id, updatedAt: row.updatedAt },
            data: {
              attempts,
              lastError: (err as Error)?.message ?? String(err),
              nextAttemptAt: new Date(
                Date.now() + PrismaService.retryDelayMs(attempts),
              ),
            },
          })
          .catch(() => undefined);
      }
    }
    return { sent, failed };
  }
}
