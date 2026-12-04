import type { gmail_v1 } from 'googleapis';
import nodemailer from 'nodemailer';
import { getAuthClient, getGmailClient } from './auth.js';
import { mapGoogleError, toToolFailure } from './errors.js';
import type { SendEmailSuccess, ToolResult } from './types.js';
import { sendEmailInputSchema, type SendEmailInput } from './validation.js';

export type SendEmailDeps = {
  getClient?: () => Promise<gmail_v1.Gmail>;
};

async function buildRawMimeMessage(input: SendEmailInput): Promise<string> {
  const transporter = nodemailer.createTransport({
    streamTransport: true,
    newline: 'unix',
    buffer: true,
  });

  const info = await transporter.sendMail({
    // Sender is always the authenticated account; Gmail ignores/overrides From for "me".
    from: 'me',
    to: input.to,
    subject: input.subject,
    text: input.body,
  });

  const message = info.message;
  const buffer = Buffer.isBuffer(message)
    ? message
    : Buffer.from(typeof message === 'string' ? message : await streamToBuffer(message));

  return buffer.toString('base64url');
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Send one plain-text email via the authenticated Gmail account.
 * Does not auto-retry ambiguous failures (duplicate delivery risk).
 */
export async function sendEmail(
  rawInput: SendEmailInput,
  deps: SendEmailDeps = {},
): Promise<ToolResult<{ messageId: string; threadId: string }>> {
  const parsed = sendEmailInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join('; ');
    return { success: false, error: 'VALIDATION_ERROR', message };
  }

  try {
    const gmail =
      (await deps.getClient?.()) ?? getGmailClient(await getAuthClient());

    const raw = await buildRawMimeMessage(parsed.data);
    const response = await gmail.users.messages.send({
      userId: 'me',
      requestBody: { raw },
    });

    const messageId = response.data.id;
    const threadId = response.data.threadId;

    if (!messageId || !threadId) {
      return {
        success: false,
        error: 'GOOGLE_API_ERROR',
        message:
          'Gmail accepted the request but did not return messageId/threadId. Success cannot be confirmed; do not retry automatically.',
      };
    }

    const result: SendEmailSuccess = {
      success: true,
      message: 'Email sent successfully',
      messageId,
      threadId,
    };
    return result;
  } catch (err) {
    if (deps.getClient) {
      return mapGoogleError(err, 'gmail');
    }
    return toToolFailure(err, 'gmail');
  }
}
