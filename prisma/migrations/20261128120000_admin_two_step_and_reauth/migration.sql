-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "reauthAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "alertsSeenAt" TIMESTAMP(3),
ADD COLUMN     "twoStepDueAt" TIMESTAMP(3);


-- Existing admins without two-step sign-in get a 7-day grace period from now (not from when they
-- were created, which would lock out the owner the moment this ships). Only adds nullable columns
-- and fills them, so it is safe on a live database.
UPDATE "User" SET "twoStepDueAt" = NOW() + INTERVAL '7 days'
  WHERE "role" = 'ADMIN' AND "totpEnabledAt" IS NULL AND "twoStepDueAt" IS NULL;

-- Security alerts start from now: past history is in the audit log.
UPDATE "User" SET "alertsSeenAt" = NOW() WHERE "alertsSeenAt" IS NULL;
