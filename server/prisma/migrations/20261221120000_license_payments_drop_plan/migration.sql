-- Historique des règlements de licence, et fin des plans de l'ancien modèle
-- (la licence est désormais annuelle et sans limite).

CREATE TYPE "LicensePaymentMethod" AS ENUM ('MOBILE_MONEY', 'BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER');

CREATE TABLE "license_payments" (
    "id" TEXT NOT NULL,
    "licenseId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" "LicensePaymentMethod" NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "license_payments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "license_payments_licenseId_idx" ON "license_payments"("licenseId");

ALTER TABLE "license_payments" ADD CONSTRAINT "license_payments_licenseId_fkey"
    FOREIGN KEY ("licenseId") REFERENCES "licenses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenants" DROP COLUMN "plan";
DROP TYPE "SubscriptionPlan";
