import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminNotificationsController } from './admin/admin-notifications.controller';
import { AdminNotificationsService } from './admin/admin-notifications.service';
import { EmailChannelService } from './channels/email-channel.service';
import { SmsChannelService } from './channels/sms-channel.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { StaffNotificationsController } from './staff/staff-notifications.controller';
import { StaffNotificationsService } from './staff/staff-notifications.service';

@Module({
  imports: [forwardRef(() => AuthModule)],
  controllers: [
    NotificationsController,
    StaffNotificationsController,
    AdminNotificationsController,
  ],
  providers: [
    NotificationsService,
    StaffNotificationsService,
    AdminNotificationsService,
    EmailChannelService,
    SmsChannelService,
  ],
  exports: [
    NotificationsService,
    StaffNotificationsService,
    AdminNotificationsService,
    EmailChannelService,
    SmsChannelService,
  ],
})
export class NotificationsModule {}
