-- Stored booking ID: ticket number plus the ticket's queue date (MMDDYY),
-- for example "A002-120326". Appointments without a ticket use REF plus the
-- appointment ID and the slot date.
ALTER TABLE "appointment" ADD COLUMN "booking_id" VARCHAR(40);

WITH "generated" AS (
  SELECT
    a."id",
    COALESCE(
      REPLACE(t."ticket_number", '-', '') || '-' || TO_CHAR(t."ticket_date", 'MMDDYY'),
      'REF' || LPAD(a."id"::TEXT, GREATEST(3, LENGTH(a."id"::TEXT)), '0')
        || '-' || TO_CHAR(s."clinic_date", 'MMDDYY')
    ) AS "booking_id"
  FROM "appointment" a
  JOIN "clinic_slot" s ON s."id" = a."slot_id"
  LEFT JOIN LATERAL (
    SELECT q."ticket_number", d."clinic_date" AS "ticket_date"
    FROM "queue_entry" q
    JOIN "daily_queue" d ON d."id" = q."daily_queue_id"
    WHERE q."appointment_id" = a."id"
    ORDER BY q."id" DESC
    LIMIT 1
  ) t ON TRUE
),
"ranked" AS (
  SELECT
    "id",
    "booking_id",
    ROW_NUMBER() OVER (PARTITION BY "booking_id" ORDER BY "id") AS "copy"
  FROM "generated"
)
UPDATE "appointment" a
SET "booking_id" = r."booking_id" || CASE WHEN r."copy" > 1 THEN '-' || a."id" ELSE '' END
FROM "ranked" r
WHERE r."id" = a."id";

CREATE UNIQUE INDEX "appointment_booking_id_key" ON "appointment"("booking_id");
