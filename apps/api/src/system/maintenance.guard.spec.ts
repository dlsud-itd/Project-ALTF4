import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccessRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceGuard } from './maintenance.guard';
import { SystemService } from './system.service';

describe('MaintenanceGuard', () => {
  const systemService = {
    isMaintenanceMode: jest.fn(),
  };
  const jwtService = {
    verifyAsync: jest.fn(),
  };
  const configService = {
    get: jest.fn().mockReturnValue('test-secret'),
  };
  const prisma = {
    revokedToken: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
  };

  let guard: MaintenanceGuard;

  const createHttpContext = (
    url: string,
    authorization?: string,
  ): ExecutionContext =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          originalUrl: url,
          url,
          headers: authorization ? { authorization } : {},
        }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new MaintenanceGuard(
      systemService as unknown as SystemService,
      jwtService as unknown as JwtService,
      configService as unknown as ConfigService,
      prisma as unknown as PrismaService,
    );
  });

  it('allows non-exempt requests when maintenance mode is off', async () => {
    systemService.isMaintenanceMode.mockResolvedValue(false);

    await expect(
      guard.canActivate(createHttpContext('/api/v1/appointments/my')),
    ).resolves.toBe(true);
  });

  it('always allows exempt routes even when maintenance mode is on', async () => {
    systemService.isMaintenanceMode.mockResolvedValue(true);

    await expect(
      guard.canActivate(createHttpContext('/api/v1/system/status')),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(createHttpContext('/api/v1/auth/login')),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(createHttpContext('/api/v1/admin/users')),
    ).resolves.toBe(true);
  });

  it('allows an active ADMIN token during maintenance mode', async () => {
    systemService.isMaintenanceMode.mockResolvedValue(true);
    jwtService.verifyAsync.mockResolvedValue({
      sub: 1,
      jti: 'jti-1',
      iat: 2000,
    });
    prisma.revokedToken.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({
      role: AccessRole.ADMIN,
      isActive: true,
      passwordChangedAt: null,
    });

    await expect(
      guard.canActivate(
        createHttpContext('/api/v1/users/me', 'Bearer valid-admin-jwt'),
      ),
    ).resolves.toBe(true);
  });

  it('blocks PATIENT, STAFF, and unauthenticated callers with 503 MAINTENANCE_MODE', async () => {
    systemService.isMaintenanceMode.mockResolvedValue(true);

    await expect(
      guard.canActivate(createHttpContext('/api/v1/appointments/my')),
    ).rejects.toThrow(ServiceUnavailableException);

    jwtService.verifyAsync.mockResolvedValue({
      sub: 5,
      jti: 'jti-2',
      iat: 2000,
    });
    prisma.revokedToken.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({
      role: AccessRole.PATIENT,
      isActive: true,
      passwordChangedAt: null,
    });

    await expect(
      guard.canActivate(
        createHttpContext('/api/v1/users/me', 'Bearer patient-jwt'),
      ),
    ).rejects.toThrow(ServiceUnavailableException);

    prisma.user.findUnique.mockResolvedValue({
      role: AccessRole.STAFF,
      isActive: true,
      passwordChangedAt: null,
    });

    await expect(
      guard.canActivate(
        createHttpContext('/api/v1/queues/1/status', 'Bearer staff-jwt'),
      ),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});
