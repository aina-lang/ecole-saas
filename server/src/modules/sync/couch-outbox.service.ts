import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../common/prisma/prisma.service';

/**
 * Vide la file de reprise Postgres → CouchDB : une note ou un appel saisi sur
 * le téléphone dont l'envoi vers CouchDB a échoué finit par arriver sur les
 * postes, au lieu de n'exister que sur le serveur.
 */
@Injectable()
export class CouchOutboxService {
  private readonly logger = new Logger(CouchOutboxService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_30_SECONDS)
  async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { sent, failed } = await this.prisma.drainCouchOutbox();
      if (sent || failed) {
        this.logger.log(
          `File CouchDB : ${sent} document(s) envoyé(s), ${failed} encore en échec`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `File CouchDB : passage interrompu (${(err as Error).message})`,
      );
    } finally {
      this.running = false;
    }
  }
}
