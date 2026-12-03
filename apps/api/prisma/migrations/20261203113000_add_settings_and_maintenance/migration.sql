ALTER TABLE "app_user"
ADD COLUMN IF NOT EXISTS "in_app_notifications_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "external_notifications_enabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "phone_change_otp" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "target_phone_number" VARCHAR(30) NOT NULL,
    "otp_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_change_otp_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "phone_change_otp_user_id_created_at_idx"
ON "phone_change_otp"("user_id", "created_at");

CREATE INDEX IF NOT EXISTS "phone_change_otp_expires_at_idx"
ON "phone_change_otp"("expires_at");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'phone_change_otp_user_id_fkey'
    ) THEN
        ALTER TABLE "phone_change_otp"
        ADD CONSTRAINT "phone_change_otp_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "app_user"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "system_setting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "maintenance_mode" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_setting_pkey" PRIMARY KEY ("id")
);

INSERT INTO "system_setting" ("id", "maintenance_mode")
VALUES (1, false)
ON CONFLICT ("id") DO NOTHING;
