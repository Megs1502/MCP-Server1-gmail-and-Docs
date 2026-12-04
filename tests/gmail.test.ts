import { describe, expect, it, vi } from 'vitest';
import type { gmail_v1 } from 'googleapis';
import { sendEmail } from '../src/gmail.js';

function mockGmail(sendImpl: gmail_v1.Resource$Users$Messages['send']) {
  const send = vi.fn(sendImpl);
  const gmail = {
    users: {
      messages: {
        send,
      },
    },
  } as unknown as gmail_v1.Gmail;
  return { gmail, send };
}

describe('sendEmail', () => {
  it('sends exactly one correctly encoded Gmail request for valid input', async () => {
    const { gmail, send } = mockGmail(
      async () =>
        ({
          data: { id: 'msg-1', threadId: 'thr-1' },
        }) as never,
    );

    const result = await sendEmail(
      {
        to: 'alex@example.com',
        subject: 'Project update',
        body: 'The first milestone is complete.',
      },
      { getClient: async () => gmail },
    );

    expect(result).toEqual({
      success: true,
      message: 'Email sent successfully',
      messageId: 'msg-1',
      threadId: 'thr-1',
    });
    expect(send).toHaveBeenCalledTimes(1);

    const call = send.mock.calls[0]?.[0] as {
      userId: string;
      requestBody: { raw: string };
    };
    expect(call.userId).toBe('me');
    expect(call.requestBody.raw).toMatch(/^[A-Za-z0-9_-]+$/);

    const decoded = Buffer.from(call.requestBody.raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: alex@example.com');
    expect(decoded).toContain('Subject: Project update');
    expect(decoded).toContain('The first milestone is complete.');
  });

  it('rejects invalid recipient before contacting Gmail', async () => {
    const { gmail, send } = mockGmail(async () => ({ data: {} }) as never);

    const result = await sendEmail(
      {
        to: 'alex@example.com\nBcc: evil@example.com',
        subject: 'Hi',
        body: 'Hello',
      },
      { getClient: async () => gmail },
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBe('VALIDATION_ERROR');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects empty subject/body before contacting Gmail', async () => {
    const { gmail, send } = mockGmail(async () => ({ data: {} }) as never);

    const result = await sendEmail(
      { to: 'alex@example.com', subject: '', body: '' },
      { getClient: async () => gmail },
    );

    expect(result.success).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('maps permission failures without false success', async () => {
    const { gmail, send } = mockGmail(async () => {
      const err = Object.assign(new Error('Insufficient Permission'), { code: 403 });
      throw err;
    });

    const result = await sendEmail(
      {
        to: 'alex@example.com',
        subject: 'Hi',
        body: 'Hello',
      },
      { getClient: async () => gmail },
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      success: false,
      error: 'GMAIL_PERMISSION_DENIED',
    });
  });
});
