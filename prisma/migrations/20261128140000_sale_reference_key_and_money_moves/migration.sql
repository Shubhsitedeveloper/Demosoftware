-- Sale money history out of the audit log, and one GroMo reference per sale enforced by the database.
-- Safe on a live database: only adds nullable columns, a table and indexes, then fills them from existing
-- data. Nothing is dropped or rewritten, and an unreadable audit entry is skipped instead of failing.

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "previousDecidedAt" TIMESTAMP(3),
ADD COLUMN     "previousEarning" INTEGER,
ADD COLUMN     "referenceKey" TEXT;

-- CreateTable
CREATE TABLE "SaleMoneyMove" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SaleMoneyMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SaleMoneyMove_month_userId_idx" ON "SaleMoneyMove"("month", "userId");

-- CreateIndex
CREATE INDEX "SaleMoneyMove_saleId_idx" ON "SaleMoneyMove"("saleId");

-- AddForeignKey
ALTER TABLE "SaleMoneyMove" ADD CONSTRAINT "SaleMoneyMove_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleMoneyMove" ADD CONSTRAINT "SaleMoneyMove_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- referenceKey = reference in one spelling (normRef in src/lib/gromo-report.ts: trimmed, upper case, no
-- whitespace). Kept by this trigger on every insert and every update that sets "reference", so no code
-- path can forget it. The trigger exists before the backfill, so a sale written meanwhile is covered too.
CREATE FUNCTION "sale_reference_key"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."referenceKey" := NULLIF(upper(regexp_replace(COALESCE(NEW."reference", ''), '\s+', '', 'g')), '');
  RETURN NEW;
END
$$;

CREATE TRIGGER "Sale_referenceKey" BEFORE INSERT OR UPDATE OF "reference" ON "Sale"
  FOR EACH ROW EXECUTE FUNCTION "sale_reference_key"();

-- Backfill. If old data already holds the same reference on several sales (possible before this
-- constraint), only one of them keeps the key: the approved one, else the earliest. The others keep
-- their reference text but no key, so the unique index below can always be created.
UPDATE "Sale" s SET "referenceKey" = k."key"
FROM (
  SELECT "id", "key", row_number() OVER (PARTITION BY "key" ORDER BY ("status" = 'APPROVED') DESC, "sentAt", "id") AS rn
  FROM (SELECT "id", "status", "sentAt", NULLIF(upper(regexp_replace(COALESCE("reference", ''), '\s+', '', 'g')), '') AS "key" FROM "Sale") x
  WHERE "key" IS NOT NULL
) k
WHERE s."id" = k."id" AND k.rn = 1;

-- CreateIndex
CREATE UNIQUE INDEX "Sale_referenceKey_key" ON "Sale"("referenceKey");

-- Money history that used to be read from AuditLog JSON:
--  * previousEarning: the newest positive "previousEarning" a sale's audit entries recorded;
--  * previousDecidedAt: the earliest "previousDecidedAt";
--  * SaleMoneyMove: every {month, delta} in "shareMoves" of sale.status / sale.report entries.
DO $$
DECLARE
  r record;
  m jsonb;
  d timestamp(3);
BEGIN
  FOR r IN
    SELECT a."entityId" AS sid, a."action", a."meta", a."createdAt"
    FROM "AuditLog" a
    JOIN "Sale" s ON s."id" = a."entityId"
    WHERE a."entity" = 'sale' AND a."action" IN ('sale.status', 'sale.report', 'sale.report_create') AND a."meta" IS NOT NULL
    ORDER BY a."createdAt", a."id"
  LOOP
    BEGIN
      m := r."meta"::jsonb;
      IF jsonb_typeof(m) <> 'object' THEN CONTINUE; END IF;
      -- oldest first, so the last write is the newest amount
      IF jsonb_typeof(m -> 'previousEarning') = 'number' AND (m ->> 'previousEarning')::numeric > 0 THEN
        UPDATE "Sale" SET "previousEarning" = round((m ->> 'previousEarning')::numeric)::int WHERE "id" = r.sid;
      END IF;
      IF jsonb_typeof(m -> 'previousDecidedAt') = 'string' THEN
        BEGIN
          d := ((m ->> 'previousDecidedAt')::timestamptz AT TIME ZONE 'UTC');
        EXCEPTION WHEN others THEN
          d := NULL; -- unreadable date: the rest of the entry still counts
        END;
        IF d IS NOT NULL THEN
          UPDATE "Sale" SET "previousDecidedAt" = LEAST(COALESCE("previousDecidedAt", d), d) WHERE "id" = r.sid;
        END IF;
      END IF;
      IF r."action" IN ('sale.status', 'sale.report') AND jsonb_typeof(m -> 'agentId') = 'string' AND jsonb_typeof(m -> 'shareMoves') = 'array'
         AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = m ->> 'agentId') THEN
        INSERT INTO "SaleMoneyMove" ("id", "saleId", "userId", "month", "delta", "createdAt")
        SELECT gen_random_uuid()::text, r.sid, m ->> 'agentId', mv ->> 'month', round((mv ->> 'delta')::numeric)::int, r."createdAt"
        FROM jsonb_array_elements(m -> 'shareMoves') mv
        WHERE jsonb_typeof(mv) = 'object' AND jsonb_typeof(mv -> 'month') = 'string' AND (mv ->> 'month') ~ '^\d{4}-(0[1-9]|1[0-2])$'
          AND jsonb_typeof(mv -> 'delta') = 'number' AND (mv ->> 'delta')::numeric <> 0;
      END IF;
    EXCEPTION WHEN others THEN
      -- unreadable or truncated audit entry: skip it, never fail the deploy
      CONTINUE;
    END;
  END LOOP;
END
$$;
