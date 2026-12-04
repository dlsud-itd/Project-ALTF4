import { NotificationType } from '@prisma/client';
import { isValidPhMobile } from '../common/phone-number.util';
import { EmailChannelService } from '../notifications/channels/email-channel.service';
import { SmsChannelService } from '../notifications/channels/sms-channel.service';

export enum OtpDeliveryChannel {
  EMAIL = 'EMAIL',
  SMS = 'SMS',
}

export async function deliverOtpCode(params: {
  channel: OtpDeliveryChannel;
  emailChannel: EmailChannelService;
  smsChannel?: SmsChannelService;
  recipient: {
    email: string;
    fullName: string;
    phoneNumber?: string | null;
  };
  emailTemplate: { title: string; message: string };
  smsTemplate: { title: string; message: string };
}): Promise<boolean> {
  if (params.channel === OtpDeliveryChannel.SMS) {
    if (
      !params.smsChannel?.isEnabled() ||
      !isValidPhMobile(params.recipient.phoneNumber)
    ) {
      return false;
    }

    return params.smsChannel.send({
      to: params.recipient.phoneNumber,
      type: NotificationType.GENERAL,
      title: params.smsTemplate.title,
      message: params.smsTemplate.message,
    });
  }

  return params.emailChannel.send({
    to: params.recipient.email,
    recipientName: params.recipient.fullName,
    type: NotificationType.GENERAL,
    title: params.emailTemplate.title,
    message: params.emailTemplate.message,
  });
}
