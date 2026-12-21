ALTER TABLE "Order"
ADD COLUMN IF NOT EXISTS "idempotencyHash" TEXT;

-- Normalize expired holds before checking show-seat uniqueness.
UPDATE "EventSeat"
SET
  "status" = 'AVAILABLE'::"SeatStatus",
  "heldByUserId" = NULL,
  "holdExpiresAt" = NULL,
  "updatedAt" = NOW()
WHERE "status" = 'HELD'::"SeatStatus"
  AND "holdExpiresAt" <= NOW();

-- Remove unreferenced duplicate available rows that may have resulted from the old schema.
WITH ranked AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY "showId", "seatId"
           ORDER BY "createdAt" ASC, "id" ASC
         ) AS rn
  FROM "EventSeat"
  WHERE "showId" IS NOT NULL
),
duplicates AS (
  SELECT ranked.id
  FROM ranked
  JOIN "EventSeat" es ON es.id = ranked.id
  WHERE ranked.rn > 1
    AND es.status = 'AVAILABLE'::"SeatStatus"
    AND NOT EXISTS (SELECT 1 FROM "Ticket" t WHERE t."eventSeatId" = es.id)
)
DELETE FROM "EventSeat" es
WHERE es.id IN (SELECT id FROM duplicates);

-- Sold or held duplicates represent real data conflicts and must be resolved before migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "EventSeat"
    WHERE "showId" IS NOT NULL
    GROUP BY "showId", "seatId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Cannot add cinema show-seat uniqueness: duplicate sold or held seat rows exist';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "EventSeat_showId_seatId_key"
ON "EventSeat"("showId", "seatId");
