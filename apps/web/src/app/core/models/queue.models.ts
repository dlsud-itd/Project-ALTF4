export enum QueueStatus {
  WAITING = 'WAITING',
  CALLED = 'CALLED',
  IN_CONSULTATION = 'IN_CONSULTATION',
  COMPLETED = 'COMPLETED',
  NO_SHOW = 'NO_SHOW',
  CANCELLED = 'CANCELLED',
}

export type ServingTicket = {
  queue_entry_id: number;
  ticket_number: string;
  status: QueueStatus;
  patient_name?: string | null;
  reason_for_visit?: string | null;
  called_at: string | null;
  grace_expires_at?: string | null;
  room_number: string;
  provider?: string | null;
};

export type QueueStatusResponse = {
  queue_id: number;
  clinic_date: string;
  is_active: boolean;
  currently_serving: ServingTicket | null;
  total_waiting: number;
  waiting_tickets: QueueTicketSummary[];
  total_completed_today?: number;
  total_no_shows_today?: number;
  grace_period_ms?: number;
  newly_no_show_ticket_numbers?: string[];
  // Staff only: why patients cannot be called now, or null when open.
  call_next_closed_reason?: string | null;
  avg_wait_time_minutes: number | null;
  missed_appointments?: MissedAppointmentItem[];
  server_time: string;
  last_updated: string;
};

export type MissedAppointmentItem = {
  appointment_id: number;
  booking_id: string | null;
  patient_name: string;
  ticket_number: string | null;
  queue_entry_id: number | null;
  start_time: string;
  end_time: string;
  in_grace_period: boolean;
};

export type QueueTicketSummary = {
  queue_entry_id: number;
  ticket_number: string;
  status: QueueStatus;
  patient_name?: string | null;
  reason_for_visit?: string | null;
  is_slot_ending_soon?: boolean;
  slot_end_time?: string | null;
};

export type WalkInRequest = {
  name: string;
  phoneNumber: string;
  email?: string;
  patientId?: number;
  reasonForVisit: string;
};

export type WalkInResponse = {
  queue_entry_id: number;
  queue_id: number;
  ticket_number: string;
  position_in_queue: number;
  estimated_wait_minutes: number | null;
  status: QueueStatus;
  tracking_token?: string;
  joined_at: string;
};

export type CallNextRequest = {
  room: string;
  provider: string;
};

export type CallNextResponse = {
  queue_entry_id: number;
  ticket_number: string;
  patient_name: string | null;
  reason_for_visit: string | null;
  status: QueueStatus;
  called_at: string;
  grace_expires_at: string | null;
  grace_period_ms: number;
  room_number: string;
  provider: string;
};

export type RecallCurrentResponse = {
  queue_entry_id: number;
  ticket_number: string;
  status: QueueStatus;
};

export type UpdateEntryStatusRequest = {
  status: QueueStatus;
  notes?: string;
};

export type UpdateEntryStatusResponse = {
  queue_entry_id: number;
  queue_id: number;
  ticket_number: string;
  status: QueueStatus;
  updated_at: string;
  notes?: string;
  called_at?: string | null;
  grace_expires_at?: string | null;
  consultation_started_at?: string | null;
  completed_at?: string | null;
  no_show_at?: string | null;
  cancelled_at?: string | null;
};

export type WalkInQrResponse = {
  code: string;
  clinic_date: string;
};

export type SelfWalkInInfoResponse = {
  clinic_date: string;
  closed_reason: string | null;
};

export type TrackingStatusResponse = {
  queue_id?: number;
  ticket_number: string;
  status: QueueStatus;
  position_in_queue: number;
  estimated_wait_minutes: number | null;
  is_running_late?: boolean;
  time_remaining_seconds?: number;
};

export type PatientQueueEntryResponse = {
  queue_entry_id: number;
  queue_id: number;
  ticket_number: string;
  position_in_queue: number;
  estimated_wait_minutes: number | null;
  is_running_late?: boolean;
  status: QueueStatus;
  room_number?: string | null;
  joined_at: string;
  called_at?: string | null;
  grace_expires_at?: string | null;
};

export type WebSocketConnectionStatus = {
  connected: boolean;
  socketId?: string;
  timestamp: string;
};

export type DailyQueueSession = {
  id: number;
  clinic_date: string;
  is_open: boolean;
  fallback_service_minutes: number;
};
