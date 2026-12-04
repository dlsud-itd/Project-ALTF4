import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AccessRole } from '@prisma/client';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import { PrismaService } from '../prisma/prisma.service';
import { SystemService } from './system.service';

const EXEMPT_EXACT_PATHS = new Set([
  '/health',
  '/api/v1/system/status',
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
]);

const EXEMPT_PREFIXES = ['/api/v1/admin', '/api/docs'];

export const MAINTENANCE_MODE_MESSAGE =
  'ClinicQueue is currently under maintenance. Only administrators may sign in or access the portal.';

@Injectable()
export class MaintenanceGuard implements CanActivate {
  private readonly jwtSecret: string;

  constructor(
    private readonly systemService: SystemService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.jwtSecret =
      this.configService.get<string>('JWT_SECRET') ||
      'clinicqueue-dev-secret-key-change-in-production';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const rawPath = (request.originalUrl || request.url || '').split('?')[0];

    if (
      EXEMPT_EXACT_PATHS.has(rawPath) ||
      EXEMPT_PREFIXES.some((prefix) => rawPath.startsWith(prefix))
    ) {
      return true;
    }

    const isMaintenance = await this.systemService.isMaintenanceMode();
    if (!isMaintenance) {
      return true;
    }

    const isAdminSession = await this.hasValidAdminToken(request);
    if (isAdminSession) {
      return true;
    }

    throw new ServiceUnavailableException({
      code: 'MAINTENANCE_MODE',
      message: MAINTENANCE_MODE_MESSAGE,
    });
  }

  private async hasValidAdminToken(request: Request): Promise<boolean> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return false;
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return false;
    }

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.jwtSecret,
      });

      if (
        !Number.isInteger(payload.sub) ||
        typeof payload.jti !== 'string' ||
        !payload.jti
      ) {
        return false;
      }

      const [revoked, user] = await Promise.all([
        this.prisma.revokedToken.findUnique({
          where: { tokenId: payload.jti },
          select: { tokenId: true },
        }),
        this.prisma.user.findUnique({
          where: { id: payload.sub },
          select: {
            role: true,
            isActive: true,
            passwordChangedAt: true,
          },
        }),
      ]);

      if (revoked || !user || !user.isActive || user.role !== AccessRole.ADMIN) {
        return false;
      }

      if (user.passwordChangedAt) {
        const changedAtSeconds = Math.floor(
          user.passwordChangedAt.getTime() / 1000,
        );
        if (typeof payload.iat !== 'number' || payload.iat < changedAtSeconds) {
          return false;
        }
      }

      return true;
    } catch {
      return false;
    }
  }
}
