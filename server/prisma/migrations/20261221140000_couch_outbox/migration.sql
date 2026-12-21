-- File de reprise des écritures Postgres → CouchDB qui ont échoué.
CREATE TABLE "couch_outbox" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "couch_outbox_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "couch_outbox_model_docId_key" ON "couch_outbox"("model", "docId");
CREATE INDEX "couch_outbox_nextAttemptAt_idx" ON "couch_outbox"("nextAttemptAt");
