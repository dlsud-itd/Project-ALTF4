-- Scope every notification by explicit recipient role (PATIENT, STAFF, ADMIN).
ALTER TABLE "notification"
  ADD COLUMN IF NOT EXISTS "recipient_role" "AccessRole" NOT NULL DEFAULT 'PATIENT';

-- Backfill existing rows from the owning user's role.
UPDATE "notification" n
SET "recipient_role" = u."role"
FROM "app_user" u
WHERE n."user_id" = u."id";

CREATE INDEX IF NOT EXISTS "notification_user_id_recipient_role_is_read_created_at_idx"
  ON "notification" ("user_id", "recipient_role", "is_read", "created_at");
