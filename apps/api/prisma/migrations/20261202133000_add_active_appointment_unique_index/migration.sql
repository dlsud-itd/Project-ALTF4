-- Last line of defense against duplicate active bookings for the same patient and slot.
-- Cross-patient slot capacity is enforced atomically via SELECT ... FOR UPDATE on clinic_slot.
CREATE UNIQUE INDEX IF NOT EXISTS "appointment_active_patient_slot_key"
  ON "appointment" ("patient_id", "slot_id")
  WHERE "status" = 'BOOKED';
