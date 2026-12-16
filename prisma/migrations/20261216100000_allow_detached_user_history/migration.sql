-- Preserve historical display data while allowing a deleted user to be detached.
ALTER TABLE "Reservation" ADD COLUMN "userNameSnapshot" TEXT;
ALTER TABLE "Reservation" ADD COLUMN "userLaboratorySnapshot" TEXT;
ALTER TABLE "Reservation" ADD COLUMN "userExtensionSnapshot" TEXT;
ALTER TABLE "UsageLog" ADD COLUMN "userNameSnapshot" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "userNameSnapshot" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "userDepartmentSnapshot" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "userLaboratorySnapshot" TEXT;

UPDATE "Reservation" r SET "userNameSnapshot" = u."name", "userLaboratorySnapshot" = u."laboratory", "userExtensionSnapshot" = u."extension" FROM "User" u WHERE r."userId" = u."id";
UPDATE "UsageLog" l SET "userNameSnapshot" = u."name" FROM "User" u WHERE l."userId" = u."id";
UPDATE "Invoice" i SET "userNameSnapshot" = u."name", "userDepartmentSnapshot" = u."department", "userLaboratorySnapshot" = u."laboratory" FROM "User" u WHERE i."userId" = u."id";

ALTER TABLE "Reservation" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "UsageLog" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Invoice" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "UserAffiliationChange" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "UserResetArchive" ALTER COLUMN "userId" DROP NOT NULL;

ALTER TABLE "Reservation" DROP CONSTRAINT "Reservation_userId_fkey";
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UsageLog" DROP CONSTRAINT "UsageLog_userId_fkey";
ALTER TABLE "UsageLog" ADD CONSTRAINT "UsageLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_userId_fkey";
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Invoice" DROP CONSTRAINT "Invoice_sealedBy_fkey";
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_sealedBy_fkey" FOREIGN KEY ("sealedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UserAffiliationChange" DROP CONSTRAINT "UserAffiliationChange_userId_fkey";
ALTER TABLE "UserAffiliationChange" ADD CONSTRAINT "UserAffiliationChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "UserResetArchive" DROP CONSTRAINT "UserResetArchive_userId_fkey";
ALTER TABLE "UserResetArchive" ADD CONSTRAINT "UserResetArchive_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AdminNotification" DROP CONSTRAINT "AdminNotification_targetUserId_fkey";
ALTER TABLE "AdminNotification" ADD CONSTRAINT "AdminNotification_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
