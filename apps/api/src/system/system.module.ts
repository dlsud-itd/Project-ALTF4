import { Module, forwardRef } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NotificationsModule } from '../notifications/notifications.module';
import { QueueModule } from '../queue/queue.module';
import { SlotsModule } from '../slots/slots.module';
import { SystemController } from './system.controller';
import { SystemService } from './system.service';
import { MaintenanceGuard } from './maintenance.guard';

@Module({
  imports: [
    ConfigModule,
    QueueModule,
    SlotsModule,
    forwardRef(() => NotificationsModule),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret:
          config.get<string>('JWT_SECRET') ||
          'clinicqueue-dev-secret-key-change-in-production',
      }),
    }),
  ],
  controllers: [SystemController],
  providers: [SystemService, MaintenanceGuard],
  exports: [SystemService, MaintenanceGuard],
})
export class SystemModule {}
