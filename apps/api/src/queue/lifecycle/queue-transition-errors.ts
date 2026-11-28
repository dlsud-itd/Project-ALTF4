import { ConflictException } from '@nestjs/common';
import { AppointmentStatus, QueueStatus } from '@prisma/client';
import { APPOINTMENT_STATUS_TRANSITIONS } from '../../appointments/appointment-status';
import { QUEUE_STATUS_TRANSITIONS } from '../queue-status';

export function buildInvalidQueueTransition(
  currentStatus: QueueStatus,
  requestedStatus: QueueStatus,
) {
  return new ConflictException({
    code: 'INVALID_TRANSITION',
    message: `Cannot transition from ${currentStatus} to ${requestedStatus}.`,
    currentStatus,
    requestedStatus,
    allowedNextStatuses: QUEUE_STATUS_TRANSITIONS[currentStatus],
  });
}

export function buildInvalidAppointmentTransition(
  currentStatus: AppointmentStatus,
  requestedStatus: AppointmentStatus,
) {
  return new ConflictException({
    code: 'INVALID_APPOINTMENT_TRANSITION',
    message: `Cannot transition appointment from ${currentStatus} to ${requestedStatus}.`,
    currentStatus,
    requestedStatus,
    allowedNextStatuses: APPOINTMENT_STATUS_TRANSITIONS[currentStatus],
  });
}
