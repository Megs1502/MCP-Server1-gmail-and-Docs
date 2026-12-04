import * as z from 'zod/v4';
import { AppError } from './types.js';

const MAX_SUBJECT_LENGTH = 998;
const MAX_BODY_LENGTH = 100_000;
const MAX_CONTENT_LENGTH = 100_000;

const noCrLf = (value: string) => !/[\r\n]/.test(value);

/** Zod schema advertised to MCP hosts for send_email. */
export const sendEmailInputSchema = z.object({
  to: z
    .email()
    .describe('Recipient email address')
    .refine(noCrLf, { message: 'Recipient must not contain newlines (header injection)' }),
  subject: z
    .string()
    .min(1, 'Subject must be nonempty')
    .max(MAX_SUBJECT_LENGTH, `Subject must be at most ${MAX_SUBJECT_LENGTH} characters`)
    .refine(noCrLf, { message: 'Subject must not contain newlines (header injection)' })
    .describe('Email subject line'),
  body: z
    .string()
    .min(1, 'Body must be nonempty')
    .max(MAX_BODY_LENGTH, `Body must be at most ${MAX_BODY_LENGTH} characters`)
    .describe('Plain-text email body; line breaks are preserved'),
});

export type SendEmailInput = z.infer<typeof sendEmailInputSchema>;

/** Zod schema advertised to MCP hosts for append_to_google_doc. */
export const appendDocInputSchema = z.object({
  documentId: z
    .string()
    .min(1, 'documentId must be nonempty')
    .describe('Google Docs document ID or a docs.google.com/document/d/... URL'),
  content: z
    .string()
    .min(1, 'content must be nonempty')
    .max(MAX_CONTENT_LENGTH, `content must be at most ${MAX_CONTENT_LENGTH} characters`)
    .describe('Plain text to append; line breaks are preserved'),
});

export type AppendDocInput = z.infer<typeof appendDocInputSchema>;

const DOC_URL_PATTERN =
  /(?:https?:\/\/)?(?:www\.)?docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i;
const DOC_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

/**
 * Accept a raw Google Docs ID or a docs.google.com URL and return the document ID.
 */
export function extractDocumentId(documentIdOrUrl: string): string {
  const trimmed = documentIdOrUrl.trim();
  if (!trimmed) {
    throw new AppError('VALIDATION_ERROR', 'documentId must be nonempty');
  }

  const urlMatch = trimmed.match(DOC_URL_PATTERN);
  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  // Reject values that look like URLs but are not Docs URLs.
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('/')) {
    throw new AppError(
      'VALIDATION_ERROR',
      'documentId must be a Google Docs document ID or a valid docs.google.com/document/d/... URL',
    );
  }

  if (!DOC_ID_PATTERN.test(trimmed)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'documentId contains invalid characters; expected a Google Docs ID or URL',
    );
  }

  return trimmed;
}

/** Build the public edit URL for a document ID. */
export function documentUrlFor(documentId: string): string {
  return `https://docs.google.com/document/d/${documentId}/edit`;
}

/**
 * Ensure appended text starts on a new line so it does not glue to existing content.
 * Callers that already include a leading newline are left unchanged.
 */
export function normalizeAppendText(content: string): string {
  return content.startsWith('\n') ? content : `\n${content}`;
}

export function validationFailure(message: string) {
  return {
    success: false as const,
    error: 'VALIDATION_ERROR',
    message,
  };
}
