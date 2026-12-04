import { ConfigService } from '@nestjs/config';
import { NotificationType } from '@prisma/client';
import { SmsChannelService } from './sms-channel.service';

describe('SmsChannelService', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  function makeConfig(
    values: Record<string, string | undefined>,
  ): ConfigService {
    return {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
  }

  it('disables itself safely when SMS_API_KEY is missing', async () => {
    const missingKey = new SmsChannelService(makeConfig({}));
    const enabledWithoutKey = new SmsChannelService(
      makeConfig({ SMS_ENABLED: 'true' }),
    );

    expect(missingKey.isEnabled()).toBe(false);
    expect(enabledWithoutKey.isEnabled()).toBe(false);
    await expect(
      enabledWithoutKey.send({
        to: '+639171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 is called.',
      }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('auto-resolves and caches the default sender name from SMS Philippines when SMS_SENDER_NAME is omitted', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({
          data: [
            { sender_name: 'Zenglobal', status: 'approved', is_default: false },
            { sender_name: 'SMSPH', status: 'approved', is_default: true },
          ],
        }),
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        text: jest.fn().mockResolvedValue(
          JSON.stringify({
            success: true,
            data: { batch_id: 'batch-default', credits_deducted: 1, queued_count: 1 },
            error: null,
          }),
        ),
      });

    const service = new SmsChannelService(
      makeConfig({
        SMS_ENABLED: 'true',
        SMS_API_KEY: 'zg_live_test_key',
      }),
    );

    expect(service.isEnabled()).toBe(true);
    await expect(
      service.send({
        to: '09171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(true);
    await expect(
      service.send({
        to: '09171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-002 called.',
      }),
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.gateway.smsphilippines.com/sender-name/sender-names?status=approved',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer zg_live_test_key' },
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const sendBody = JSON.parse(
      (fetchMock.mock.calls[1] as unknown[])[1]
        ? ((fetchMock.mock.calls[1] as [string, { body: string }])[1].body)
        : '{}',
    ) as { sender_name: string };
    expect(sendBody.sender_name).toBe('SMSPH');
  });

  it('normalizes PH mobile number, strips braces, clamps to 160 chars, and sends Bearer + sender_name', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify({
          success: true,
          data: { batch_id: 'batch-1', credits_deducted: 1, queued_count: 1 },
          error: null,
        }),
      ),
    });

    const service = new SmsChannelService(
      makeConfig({
        SMS_ENABLED: 'true',
        SMS_API_KEY: 'zg_live_test_key',
        SMS_SENDER_NAME: 'CLINICQ',
      }),
    );

    const longMessage = `{alert} ${'A'.repeat(220)}`;
    const ok = await service.send({
      to: '0917 123 4567',
      type: NotificationType.QUEUE_CALL,
      title: 'Your turn is here',
      message: longMessage,
    });

    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.gateway.smsphilippines.com/sms-broadcast/',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer zg_live_test_key',
          'Content-Type': 'application/json',
        },
      }),
    );

    const firstCall = fetchMock.mock.calls[0] as unknown[];
    const requestInit = firstCall[1] as { body: string };
    const parsedBody = JSON.parse(requestInit.body) as {
      mobiles: string;
      message: string;
      sender_name: string;
    };
    expect(parsedBody.mobiles).toBe('+639171234567');
    expect(parsedBody.sender_name).toBe('CLINICQ');
    expect(parsedBody.message).not.toContain('{');
    expect(parsedBody.message).not.toContain('}');
    expect(parsedBody.message.length).toBeLessThanOrEqual(160);
    expect(parsedBody.message.endsWith('...')).toBe(true);
  });

  it('skips invalid or placeholder numbers without calling the API', async () => {
    const service = new SmsChannelService(
      makeConfig({
        SMS_ENABLED: 'true',
        SMS_API_KEY: 'zg_live_test_key',
        SMS_SENDER_NAME: 'CLINICQ',
      }),
    );

    await expect(
      service.send({
        to: '+639000000000',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(false);
    await expect(
      service.send({
        to: '12345',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns false gracefully when SMS Philippines returns HTTP error, success:false, or rejects', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      text: jest.fn().mockResolvedValue('Rate limit exceeded'),
    });

    const service = new SmsChannelService(
      makeConfig({
        SMS_ENABLED: 'true',
        SMS_API_KEY: 'zg_live_test_key',
        SMS_SENDER_NAME: 'CLINICQ',
      }),
    );

    await expect(
      service.send({
        to: '+639171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(false);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: jest.fn().mockResolvedValue(
        JSON.stringify({
          success: false,
          data: null,
          error: { code: 'SENDER_NAME_NOT_APPROVED', message: 'Sender not approved' },
        }),
      ),
    });

    await expect(
      service.send({
        to: '+639171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(false);

    fetchMock.mockRejectedValueOnce(new Error('Network timeout'));
    await expect(
      service.send({
        to: '+639171234567',
        type: NotificationType.QUEUE_CALL,
        title: 'Your turn is here',
        message: 'Ticket A-001 called.',
      }),
    ).resolves.toBe(false);
  });
});
