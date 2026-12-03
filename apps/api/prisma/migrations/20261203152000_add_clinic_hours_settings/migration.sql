-- Admin-editable clinic hours. Defaults match the previous hardcoded
-- 08:00-17:00 schedule with a 12:00-13:00 lunch break at 30 minute slots.
ALTER TABLE "system_setting"
  ADD COLUMN "slot_duration_minutes" INTEGER NOT NULL DEFAULT 30,
  ADD COLUMN "opening_time" VARCHAR(5) NOT NULL DEFAULT '08:00',
  ADD COLUMN "closing_time" VARCHAR(5) NOT NULL DEFAULT '17:00',
  ADD COLUMN "lunch_start" VARCHAR(5) DEFAULT '12:00',
  ADD COLUMN "lunch_end" VARCHAR(5) DEFAULT '13:00';
