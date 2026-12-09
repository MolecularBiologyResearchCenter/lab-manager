CREATE TABLE "InvoiceSettings" (
    "id" TEXT NOT NULL DEFAULT 'invoice-settings',
    "sealMode" TEXT NOT NULL DEFAULT 'PAUSED',
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoiceSettings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "InvoiceSettings" ("id", "sealMode", "updatedAt")
VALUES ('invoice-settings', 'PAUSED', CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
