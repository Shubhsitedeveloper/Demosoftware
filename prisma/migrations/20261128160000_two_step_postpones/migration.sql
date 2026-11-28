-- "Remind me tomorrow" on the required two-step setup page, counted per admin (at most 3 until it is on).
-- Safe on a live database: one column with a constant default (no table rewrite on PostgreSQL 11+),
-- nothing dropped or changed. Every existing account starts at 0.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "twoStepPostpones" INTEGER NOT NULL DEFAULT 0;
