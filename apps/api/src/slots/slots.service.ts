import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AppointmentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOWED_SLOT_CAPACITIES } from '../common/clinic.constants';
import { getManilaCalendarDate, isSlotPast } from '../common/is-slot-past.util';
import { getSlotTimeError } from './clinic-hours.util';
import { CreateSlotDto } from './dto/create-slot.dto';
import { UpdateSlotDto } from './dto/update-slot.dto';
import { SlotBlockingService } from './slot-blocking.service';
import { SlotGenerationService } from './slot-generation.service';
import { toUtcDate } from './slot-date.util';

const MS_PER_DAY = 86_400_000;
const DEFAULT_RANGE_DAYS = 7;

const todayAsUtcDate = (): Date =>
  new Date(`${getManilaCalendarDate()}T00:00:00.000Z`);

@Injectable()
export class SlotsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly slotGeneration: SlotGenerationService,
    @Optional() private readonly slotBlocking?: SlotBlockingService,
  ) {}

  async findSlots(from?: string, to?: string, availableOnly = false) {
    const fromDate =
      from !== undefined ? toUtcDate(from, 'from') : todayAsUtcDate();
    const toDate =
      to !== undefined
        ? toUtcDate(to, 'to')
        : new Date(fromDate.getTime() + DEFAULT_RANGE_DAYS * MS_PER_DAY);
    toDate.setUTCHours(23, 59, 59, 999);

    if (toDate < fromDate) {
      throw new BadRequestException('to must be on or after from');
    }

    // Backfill the rolling default schedule so staff no longer create every slot.
    await this.slotGeneration.ensureUpcomingSlots();

    const slots = await this.prisma.clinicSlot.findMany({
      where: {
        clinicDate: {
          gte: fromDate,
          lte: toDate,
        },
        ...(availableOnly ? { isBookable: true } : {}),
      },
      include: {
        appointments: {
          where: {
            status: AppointmentStatus.BOOKED,
          },
        },
      },
      orderBy: [{ clinicDate: 'asc' }, { startTime: 'asc' }],
    });

    const now = new Date();
    const mapped = slots.map((slot) => {
      const remainingCapacity = Math.max(
        0,
        slot.capacity - slot.appointments.length,
      );
      const clinicDate = slot.clinicDate.toISOString().slice(0, 10);
      const isExpired = isSlotPast(clinicDate, slot.endTime, now);

      return {
        id: slot.id,
        clinicDate,
        startTime: slot.startTime,
        endTime: slot.endTime,
        capacity: slot.capacity,
        remainingCapacity,
        // `isOpen` is the stored flag; `isBookable` also folds in no-seats-left
        // and past slots, so the UI can still block a full or open slot.
        isBookable: slot.isBookable && remainingCapacity > 0 && !isExpired,
        isOpen: slot.isBookable,
        isExpired,
      };
    });

    return {
      slots: availableOnly
        ? mapped.filter(
            (slot) =>
              slot.isBookable && slot.remainingCapacity > 0 && !slot.isExpired,
          )
        : mapped,
    };
  }

  async createSlot(dto: CreateSlotDto) {
    this.assertAllowedCapacity(dto.capacity);
    const clinicDate = toUtcDate(dto.clinicDate, 'clinicDate');
    await this.assertValidSlot(clinicDate, dto.startTime, dto.endTime);

    const created = await this.prisma.clinicSlot.create({
      data: {
        clinicDate,
        startTime: dto.startTime,
        endTime: dto.endTime,
        capacity: dto.capacity,
        isBookable: dto.isBookable ?? true,
      },
    });

    return {
      message: 'Slot created successfully',
      id: created.id,
    };
  }

  async updateSlot(id: number, dto: UpdateSlotDto) {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException('At least one slot field must be provided');
    }

    const existing = await this.prisma.clinicSlot.findUnique({
      where: { id },
      include: {
        appointments: {
          where: { status: AppointmentStatus.BOOKED },
        },
      },
    });

    if (!existing) {
      throw new NotFoundException('Slot not found');
    }

    if (dto.capacity !== undefined) {
      this.assertAllowedCapacity(dto.capacity);
      if (dto.capacity < existing.appointments.length) {
        throw new ConflictException(
          'Capacity cannot be lower than booked appointments',
        );
      }
    }

    const clinicDate =
      dto.clinicDate !== undefined
        ? toUtcDate(dto.clinicDate, 'clinicDate')
        : existing.clinicDate;
    const startTime = dto.startTime ?? existing.startTime;
    const endTime = dto.endTime ?? existing.endTime;
    // Slots made under earlier clinic hours stay editable while their times do.
    const isMoved =
      startTime !== existing.startTime ||
      endTime !== existing.endTime ||
      dto.clinicDate !== undefined &&
        dto.clinicDate !== existing.clinicDate.toISOString().slice(0, 10);
    await this.assertValidSlot(clinicDate, startTime, endTime, id, isMoved);

    const updateData: Prisma.ClinicSlotUpdateInput = {
      ...(dto.clinicDate !== undefined && { clinicDate }),
      ...(dto.startTime !== undefined && { startTime }),
      ...(dto.endTime !== undefined && { endTime }),
      ...(dto.capacity !== undefined && { capacity: dto.capacity }),
      ...(dto.isBookable !== undefined && { isBookable: dto.isBookable }),
    };

    await this.prisma.clinicSlot.update({
      where: { id },
      data: updateData,
    });

    // Blocking a slot via PATCH /slots/:id cancels active bookings without rescheduling and notifies patients.
    if (dto.isBookable === false && existing.isBookable && this.slotBlocking) {
      await this.slotBlocking.setSlotBlocked(id, true);
    }

    return {
      message: 'Slot updated successfully',
    };
  }

  private assertAllowedCapacity(capacity: number): void {
    if (!(ALLOWED_SLOT_CAPACITIES as readonly number[]).includes(capacity)) {
      throw new BadRequestException('Capacity must be 1, 2, or 3');
    }
  }

  private async assertValidSlot(
    clinicDate: Date,
    startTime: string,
    endTime: string,
    excludeId?: number,
    checkHours = true,
  ): Promise<void> {
    if (endTime <= startTime) {
      throw new BadRequestException('endTime must be later than startTime');
    }
    if (checkHours) {
      const hours = await this.slotGeneration.getClinicHours();
      const problem = getSlotTimeError(startTime, endTime, hours);
      if (problem) {
        throw new BadRequestException(problem);
      }
    }

    const overlapping = await this.prisma.clinicSlot.findFirst({
      where: {
        clinicDate,
        startTime: { lt: endTime },
        endTime: { gt: startTime },
        ...(excludeId !== undefined && { id: { not: excludeId } }),
      },
    });
    if (overlapping) {
      throw new ConflictException(
        `Overlaps an existing slot (${overlapping.startTime} - ${overlapping.endTime})`,
      );
    }
  }

  async deleteSlot(id: number) {
    const existing = await this.prisma.clinicSlot.findUnique({
      where: { id },
      include: {
        appointments: {
          where: { status: AppointmentStatus.BOOKED },
        },
      },
    });

    if (!existing) {
      throw new NotFoundException('Slot not found');
    }

    if (existing.appointments.length > 0) {
      throw new ConflictException(
        'Slot has active appointments. Set isBookable to false instead',
      );
    }

    await this.prisma.clinicSlot.delete({
      where: { id },
    });

    return {
      message: 'Slot deleted successfully',
    };
  }
}
