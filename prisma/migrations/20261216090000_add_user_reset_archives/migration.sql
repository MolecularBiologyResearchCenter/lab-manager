CREATE TABLE "UserResetArchive" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resetBatchId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "mailingList" BOOLEAN NOT NULL,
    "microsoftDirectoryUserId" TEXT,
    "microsoftGroupSyncStatus" TEXT NOT NULL,
    "microsoftGroupSyncAt" TIMESTAMP(3),
    "originalEnrollmentStatus" TEXT NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),
    "restoredById" TEXT,

    CONSTRAINT "UserResetArchive_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserResetArchive_userId_key" ON "UserResetArchive"("userId");
CREATE INDEX "UserResetArchive_resetBatchId_idx" ON "UserResetArchive"("resetBatchId");
CREATE INDEX "UserResetArchive_email_idx" ON "UserResetArchive"("email");

ALTER TABLE "UserResetArchive"
ADD CONSTRAINT "UserResetArchive_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
