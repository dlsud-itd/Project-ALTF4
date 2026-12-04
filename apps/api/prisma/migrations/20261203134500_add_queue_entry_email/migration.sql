-- Add optional email column for walk-in queue notifications.
ALTER TABLE "queue_entry"
  ADD COLUMN IF NOT EXISTS "email" VARCHAR(255);
