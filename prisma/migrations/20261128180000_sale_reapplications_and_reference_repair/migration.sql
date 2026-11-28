-- db-sync: rerun-on-baseline
-- (Every statement below can run again safely. scripts/db-sync.mjs runs this file again when it adopts a
-- database created with `prisma db push`, which never creates triggers or runs backfills.)
--
-- 1. Re-applications: a customer may apply for the same card again under a new GroMo reference. The old
--    "one sale per customer and card" becomes "one sale per customer, card and application", where the
--    application is the reference key, or "" for the one live sale that has no reference yet. A rejected
--    sale without a reference is closed history and gets its own id, so it never blocks a re-application.
-- 2. Repair: the reference-key trigger and backfills of 20261128140000, for databases that were adopted
--    without running it, and a notice (audit row) for every sale whose reference lost its key because
--    another sale already held the same reference.
-- Safe on a live database: one column with a constant default, the new unique index is created before the
-- old one is dropped (existing data satisfies both), nothing else is dropped or rewritten.

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN IF NOT EXISTS "applicationKey" TEXT NOT NULL DEFAULT '';

-- CreateIndex (every existing (leadId, productId) pair is already unique, so this cannot fail)
CREATE UNIQUE INDEX IF NOT EXISTS "Sale_leadId_productId_applicationKey_key" ON "Sale"("leadId", "productId", "applicationKey");

-- DropIndex
DROP INDEX IF EXISTS "Sale_leadId_productId_key";

-- One trigger keeps both keys. referenceKey = normRef(reference) (src/lib/gromo-report.ts);
-- applicationKey as described above. Fires on every insert and on every update of reference or status.
CREATE OR REPLACE FUNCTION "sale_reference_key"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."referenceKey" := NULLIF(upper(regexp_replace(COALESCE(NEW."reference", ''), '\s+', '', 'g')), '');
  NEW."applicationKey" := COALESCE(NEW."referenceKey", CASE WHEN NEW."status" = 'REJECTED' THEN NEW."id" ELSE '' END);
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "Sale_referenceKey" ON "Sale";
CREATE TRIGGER "Sale_referenceKey" BEFORE INSERT OR UPDATE OF "reference", "status" ON "Sale"
  FOR EACH ROW EXECUTE FUNCTION "sale_reference_key"();

-- Repair: references without a key (only on a database the trigger never ran on). The approved sale, else the
-- earliest, takes a key that no other sale holds yet; the rest stay without one and are reported below.
CREATE UNIQUE INDEX IF NOT EXISTS "Sale_referenceKey_key" ON "Sale"("referenceKey");
UPDATE "Sale" s SET "referenceKey" = k."key"
FROM (
  SELECT "id", "key", row_number() OVER (PARTITION BY "key" ORDER BY ("status" = 'APPROVED') DESC, "sentAt", "id") AS rn
  FROM (
    SELECT "id", "status", "sentAt", NULLIF(upper(regexp_replace(COALESCE("reference", ''), '\s+', '', 'g')), '') AS "key"
    FROM "Sale" WHERE "referenceKey" IS NULL
  ) x
  WHERE "key" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Sale" t WHERE t."referenceKey" = x."key")
) k
WHERE s."id" = k."id" AND k.rn = 1;

-- applicationKey for every sale (an UPDATE of applicationKey alone does not fire the trigger). Ordered so that a
-- sale only moves to a key no other sale of the same customer and card holds: referenced and rejected sales get
-- unique keys, every other sale keeps "".
UPDATE "Sale" SET "applicationKey" = COALESCE("referenceKey", CASE WHEN "status" = 'REJECTED' THEN "id" ELSE '' END)
WHERE "applicationKey" IS DISTINCT FROM COALESCE("referenceKey", CASE WHEN "status" = 'REJECTED' THEN "id" ELSE '' END);

-- Money history from the audit log (20261128140000), only where it was never filled: sales without any
-- SaleMoneyMove row and money memory that is still empty. On a database that ran 20261128140000 this finds
-- nothing new: the same entries give the same values.
DO $$
DECLARE
  r record;
  m jsonb;
  d timestamp(3);
  fresh boolean;
BEGIN
  FOR r IN
    SELECT a."entityId" AS sid, a."action", a."meta", a."createdAt",
           NOT EXISTS (SELECT 1 FROM "SaleMoneyMove" mm WHERE mm."saleId" = a."entityId") AS no_moves
    FROM "AuditLog" a
    JOIN "Sale" s ON s."id" = a."entityId"
    WHERE a."entity" = 'sale' AND a."action" IN ('sale.status', 'sale.report', 'sale.report_create') AND a."meta" IS NOT NULL
      AND (s."previousEarning" IS NULL OR s."previousDecidedAt" IS NULL
           OR NOT EXISTS (SELECT 1 FROM "SaleMoneyMove" mm WHERE mm."saleId" = s."id"))
    ORDER BY a."createdAt", a."id"
  LOOP
    BEGIN
      m := r."meta"::jsonb;
      IF jsonb_typeof(m) <> 'object' THEN CONTINUE; END IF;
      IF jsonb_typeof(m -> 'previousEarning') = 'number' AND (m ->> 'previousEarning')::numeric > 0 THEN
        UPDATE "Sale" SET "previousEarning" = round((m ->> 'previousEarning')::numeric)::int
        WHERE "id" = r.sid AND ("previousEarning" IS NULL OR r.no_moves);
      END IF;
      IF jsonb_typeof(m -> 'previousDecidedAt') = 'string' THEN
        BEGIN
          d := ((m ->> 'previousDecidedAt')::timestamptz AT TIME ZONE 'UTC');
        EXCEPTION WHEN others THEN
          d := NULL;
        END;
        IF d IS NOT NULL THEN
          UPDATE "Sale" SET "previousDecidedAt" = LEAST(COALESCE("previousDecidedAt", d), d) WHERE "id" = r.sid;
        END IF;
      END IF;
      -- r.no_moves was read before this loop wrote anything for the sale: every entry of a sale that had no
      -- moves is added, a sale that already had moves gets none.
      fresh := r.no_moves;
      IF fresh AND r."action" IN ('sale.status', 'sale.report') AND jsonb_typeof(m -> 'agentId') = 'string' AND jsonb_typeof(m -> 'shareMoves') = 'array'
         AND EXISTS (SELECT 1 FROM "User" u WHERE u."id" = m ->> 'agentId') THEN
        INSERT INTO "SaleMoneyMove" ("id", "saleId", "userId", "month", "delta", "createdAt")
        SELECT gen_random_uuid()::text, r.sid, m ->> 'agentId', mv ->> 'month', round((mv ->> 'delta')::numeric)::int, r."createdAt"
        FROM jsonb_array_elements(m -> 'shareMoves') mv
        WHERE jsonb_typeof(mv) = 'object' AND jsonb_typeof(mv -> 'month') = 'string' AND (mv ->> 'month') ~ '^\d{4}-(0[1-9]|1[0-2])$'
          AND jsonb_typeof(mv -> 'delta') = 'number' AND (mv ->> 'delta')::numeric <> 0;
      END IF;
    EXCEPTION WHEN others THEN
      CONTINUE;
    END;
  END LOOP;
END
$$;

-- Report every sale whose reference has no key (another sale holds the same reference in another spelling):
-- report matching and the reference checks cannot see it until an admin fixes one of the two. One audit row per
-- sale ("sale.reference_duplicate", shown on /audit), written once, and a NOTICE in the deploy log.
DO $$
DECLARE
  r record;
  n int := 0;
BEGIN
  FOR r IN
    SELECT s."id", s."reference", s."status", o."id" AS holder
    FROM "Sale" s
    LEFT JOIN "Sale" o ON o."referenceKey" = NULLIF(upper(regexp_replace(COALESCE(s."reference", ''), '\s+', '', 'g')), '')
    WHERE s."referenceKey" IS NULL AND NULLIF(upper(regexp_replace(COALESCE(s."reference", ''), '\s+', '', 'g')), '') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM "AuditLog" a WHERE a."action" = 'sale.reference_duplicate' AND a."entityId" = s."id")
  LOOP
    n := n + 1;
    RAISE NOTICE 'Sale % has reference "%" (%) that another sale (%) already holds: it is not matched by reports until fixed in Sales.',
      r."id", left(r."reference", 80), r."status", COALESCE(r.holder, '?');
    INSERT INTO "AuditLog" ("id", "userId", "action", "entity", "entityId", "meta", "ip", "createdAt")
    VALUES (gen_random_uuid()::text, NULL, 'sale.reference_duplicate', 'sale', r."id",
      json_build_object('reference', left(r."reference", 80), 'status', r."status", 'heldBy', r.holder)::text, 'system', CURRENT_TIMESTAMP);
  END LOOP;
  IF n > 0 THEN
    RAISE NOTICE '% sale(s) have a duplicate reference. See "sale.reference_duplicate" in the audit log.', n;
  END IF;
END
$$;
