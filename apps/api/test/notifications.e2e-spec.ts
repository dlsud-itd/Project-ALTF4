import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AccessRole,
  ClinicAffiliation,
  Notification,
  NotificationType,
} from '@prisma/client';
import type { Server } from 'node:http';
import request from 'supertest';
import { ApiExceptionFilter } from '../src/common/api-exception.filter';
import { AuthModule } from '../src/auth/auth.module';
import { NotificationsModule } from '../src/notifications/notifications.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

type MockUser = {
  id: number;
  fullName: string;
  email: string;
  affiliation: ClinicAffiliation;
  role: AccessRole;
  isActive: boolean;
  passwordChangedAt: Date | null;
};

describe('Notifications user isolation (e2e)', () => {
  let app: INestApplication<Server>;
  let patient1Token: string;
  let patient2Token: string;
  let staff1Token: string;
  let staff2Token: string;
  let admin1Token: string;
  let admin2Token: string;

  const users = new Map<number, MockUser>([
    [
      10,
      {
        id: 10,
        fullName: 'Patient One',
        email: 'patient1@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STUDENT,
        role: AccessRole.PATIENT,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
    [
      20,
      {
        id: 20,
        fullName: 'Patient Two',
        email: 'patient2@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STUDENT,
        role: AccessRole.PATIENT,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
    [
      30,
      {
        id: 30,
        fullName: 'Staff One',
        email: 'staff1@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STAFF,
        role: AccessRole.STAFF,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
    [
      40,
      {
        id: 40,
        fullName: 'Staff Two',
        email: 'staff2@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STAFF,
        role: AccessRole.STAFF,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
    [
      50,
      {
        id: 50,
        fullName: 'Admin One',
        email: 'admin1@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STAFF,
        role: AccessRole.ADMIN,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
    [
      60,
      {
        id: 60,
        fullName: 'Admin Two',
        email: 'admin2@dlsud.edu.ph',
        affiliation: ClinicAffiliation.STAFF,
        role: AccessRole.ADMIN,
        isActive: true,
        passwordChangedAt: null,
      },
    ],
  ]);

  const notifications: Notification[] = [
    {
      id: 1,
      userId: 10,
      recipientRole: AccessRole.PATIENT,
      type: NotificationType.BOOKING_CONFIRMATION,
      title: 'Booking confirmed',
      message: 'Private notification for Patient One',
      appointmentId: 100,
      queueEntryId: null,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:00:00.000Z'),
    },
    {
      id: 2,
      userId: 20,
      recipientRole: AccessRole.PATIENT,
      type: NotificationType.QUEUE_CALL,
      title: 'Your turn is here',
      message: 'Private notification for Patient Two',
      appointmentId: null,
      queueEntryId: 200,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:05:00.000Z'),
    },
    {
      id: 3,
      userId: 30,
      recipientRole: AccessRole.STAFF,
      type: NotificationType.BOOKING_CONFIRMATION,
      title: 'Booking confirmed',
      message: 'Private notification for Staff One',
      appointmentId: 101,
      queueEntryId: null,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:10:00.000Z'),
    },
    {
      id: 4,
      userId: 40,
      recipientRole: AccessRole.STAFF,
      type: NotificationType.BOOKING_CANCELLATION,
      title: 'Booking cancelled',
      message: 'Private notification for Staff Two',
      appointmentId: 102,
      queueEntryId: null,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:15:00.000Z'),
    },
    {
      id: 5,
      userId: 50,
      recipientRole: AccessRole.ADMIN,
      type: NotificationType.ADMIN_ACCOUNT_EVENT,
      title: 'Account activity',
      message: 'Private notification for Admin One',
      appointmentId: null,
      queueEntryId: null,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:20:00.000Z'),
    },
    {
      id: 6,
      userId: 60,
      recipientRole: AccessRole.ADMIN,
      type: NotificationType.ADMIN_SYSTEM_ALERT,
      title: 'System alert',
      message: 'Private notification for Admin Two',
      appointmentId: null,
      queueEntryId: null,
      isRead: false,
      readAt: null,
      createdAt: new Date('2026-11-28T08:25:00.000Z'),
    },
  ];

  const prismaMock = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) => {
        return users.get(where.id) ?? null;
      }),
    },
    revokedToken: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    notification: {
      findMany: jest.fn(
        ({
          where,
        }: {
          where: {
            userId: number;
            recipientRole?: AccessRole;
            isRead?: boolean;
          };
        }) => {
          return notifications.filter(
            (n) =>
              n.userId === where.userId &&
              (where.recipientRole === undefined ||
                n.recipientRole === where.recipientRole) &&
              (where.isRead === undefined || n.isRead === where.isRead),
          );
        },
      ),
      count: jest.fn(
        ({
          where,
        }: {
          where: {
            userId: number;
            recipientRole?: AccessRole;
            isRead?: boolean;
          };
        }) => {
          return notifications.filter(
            (n) =>
              n.userId === where.userId &&
              (where.recipientRole === undefined ||
                n.recipientRole === where.recipientRole) &&
              (where.isRead === undefined || n.isRead === where.isRead),
          ).length;
        },
      ),
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { userId: number; recipientRole?: AccessRole; id: number };
        }) => {
          return (
            notifications.find(
              (n) =>
                n.userId === where.userId &&
                (where.recipientRole === undefined ||
                  n.recipientRole === where.recipientRole) &&
                n.id === where.id,
            ) ?? null
          );
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            userId: number;
            recipientRole?: AccessRole;
            id?: number;
            isRead?: boolean;
          };
          data: { isRead: boolean; readAt: Date };
        }) => {
          let count = 0;
          for (const item of notifications) {
            if (
              item.userId === where.userId &&
              (where.recipientRole === undefined ||
                item.recipientRole === where.recipientRole) &&
              (where.id === undefined || item.id === where.id) &&
              (where.isRead === undefined || item.isRead === where.isRead)
            ) {
              item.isRead = data.isRead;
              item.readAt = data.readAt;
              count += 1;
            }
          }
          return { count };
        },
      ),
    },
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = 'notifications-e2e-secret-with-length';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        PrismaModule,
        AuthModule,
        NotificationsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();

    const jwtService = moduleFixture.get(JwtService);
    patient1Token = jwtService.sign({
      sub: 10,
      email: 'patient1@dlsud.edu.ph',
      role: AccessRole.PATIENT,
      jti: 'p1-jti',
    });
    patient2Token = jwtService.sign({
      sub: 20,
      email: 'patient2@dlsud.edu.ph',
      role: AccessRole.PATIENT,
      jti: 'p2-jti',
    });
    staff1Token = jwtService.sign({
      sub: 30,
      email: 'staff1@dlsud.edu.ph',
      role: AccessRole.STAFF,
      jti: 's1-jti',
    });
    staff2Token = jwtService.sign({
      sub: 40,
      email: 'staff2@dlsud.edu.ph',
      role: AccessRole.STAFF,
      jti: 's2-jti',
    });
    admin1Token = jwtService.sign({
      sub: 50,
      email: 'admin1@dlsud.edu.ph',
      role: AccessRole.ADMIN,
      jti: 'a1-jti',
    });
    admin2Token = jwtService.sign({
      sub: 60,
      email: 'admin2@dlsud.edu.ph',
      role: AccessRole.ADMIN,
      jti: 'a2-jti',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns only the logged-in user notifications and prevents cross-user read updates', async () => {
    type ListBody = { notifications: Array<{ message: string }> };

    const p1List = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${patient1Token}`)
      .expect(200);
    const p1Body = p1List.body as ListBody;

    expect(p1Body.notifications).toHaveLength(1);
    expect(p1Body.notifications[0].message).toBe(
      'Private notification for Patient One',
    );

    const p2List = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${patient2Token}`)
      .expect(200);
    const p2Body = p2List.body as ListBody;

    expect(p2Body.notifications).toHaveLength(1);
    expect(p2Body.notifications[0].message).toBe(
      'Private notification for Patient Two',
    );

    // Patient 2 cannot mark Patient 1's notification as read
    await request(app.getHttpServer())
      .patch('/api/v1/notifications/1/read')
      .set('Authorization', `Bearer ${patient2Token}`)
      .expect(404);

    // Marking all as read for Patient 2 leaves Patient 1 unread
    await request(app.getHttpServer())
      .patch('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${patient2Token}`)
      .expect(200)
      .expect({ updatedCount: 1 });

    const p1Unread = await request(app.getHttpServer())
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${patient1Token}`)
      .expect(200);

    expect(p1Unread.body).toEqual({ unreadCount: 1 });
  });

  it('isolates staff notifications per user and blocks non-staff access', async () => {
    type ListBody = { notifications: Array<{ message: string }> };

    await request(app.getHttpServer())
      .get('/api/v1/staff/notifications')
      .set('Authorization', `Bearer ${patient1Token}`)
      .expect(403);

    const s1List = await request(app.getHttpServer())
      .get('/api/v1/staff/notifications')
      .set('Authorization', `Bearer ${staff1Token}`)
      .expect(200);
    const s1Body = s1List.body as ListBody;

    expect(s1Body.notifications).toHaveLength(1);
    expect(s1Body.notifications[0].message).toBe(
      'Private notification for Staff One',
    );

    await request(app.getHttpServer())
      .patch('/api/v1/staff/notifications/3/read')
      .set('Authorization', `Bearer ${staff2Token}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch('/api/v1/staff/notifications/read-all')
      .set('Authorization', `Bearer ${staff2Token}`)
      .expect(200)
      .expect({ updatedCount: 1 });

    const s1Unread = await request(app.getHttpServer())
      .get('/api/v1/staff/notifications/unread-count')
      .set('Authorization', `Bearer ${staff1Token}`)
      .expect(200);

    expect(s1Unread.body).toEqual({ unreadCount: 1 });
  });

  it('isolates admin notifications per user and separates staff vs admin routes', async () => {
    type ListBody = { notifications: Array<{ message: string }> };

    await request(app.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set('Authorization', `Bearer ${staff1Token}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/staff/notifications')
      .set('Authorization', `Bearer ${admin1Token}`)
      .expect(403);

    const a1List = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set('Authorization', `Bearer ${admin1Token}`)
      .expect(200);
    const a1Body = a1List.body as ListBody;

    expect(a1Body.notifications).toHaveLength(1);
    expect(a1Body.notifications[0].message).toBe(
      'Private notification for Admin One',
    );

    await request(app.getHttpServer())
      .patch('/api/v1/admin/notifications/5/read')
      .set('Authorization', `Bearer ${admin2Token}`)
      .expect(404);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/notifications/read-all')
      .set('Authorization', `Bearer ${admin2Token}`)
      .expect(200)
      .expect({ updatedCount: 1 });

    const a1Unread = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications/unread-count')
      .set('Authorization', `Bearer ${admin1Token}`)
      .expect(200);

    expect(a1Unread.body).toEqual({ unreadCount: 1 });
  });
});
