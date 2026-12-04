import { describe, expect, it } from 'vitest';
import {
  appendDocInputSchema,
  extractDocumentId,
  normalizeAppendText,
  sendEmailInputSchema,
} from '../src/validation.js';
import { AppError } from '../src/types.js';

describe('sendEmailInputSchema', () => {
  it('accepts valid input', () => {
    const result = sendEmailInputSchema.safeParse({
      to: 'alex@example.com',
      subject: 'Project update',
      body: 'Hi Alex,\nThe first milestone is complete.',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty subject/body', () => {
    const result = sendEmailInputSchema.safeParse({
      to: 'alex@example.com',
      subject: '',
      body: '',
    });
    expect(result.success).toBe(false);
  });

  it('rejects header injection in to/subject', () => {
    const toInject = sendEmailInputSchema.safeParse({
      to: 'alex@example.com\nBcc: evil@example.com',
      subject: 'Hi',
      body: 'Hello',
    });
    expect(toInject.success).toBe(false);

    const subjectInject = sendEmailInputSchema.safeParse({
      to: 'alex@example.com',
      subject: 'Hi\nBcc: evil@example.com',
      body: 'Hello',
    });
    expect(subjectInject.success).toBe(false);
  });

  it('rejects invalid email', () => {
    const result = sendEmailInputSchema.safeParse({
      to: 'not-an-email',
      subject: 'Hi',
      body: 'Hello',
    });
    expect(result.success).toBe(false);
  });
});

describe('extractDocumentId', () => {
  it('returns a raw document ID', () => {
    expect(extractDocumentId('AbCdEfGhIjK_0123456789')).toBe('AbCdEfGhIjK_0123456789');
  });

  it('extracts ID from a Docs URL', () => {
    expect(
      extractDocumentId('https://docs.google.com/document/d/DOCID123/edit'),
    ).toBe('DOCID123');
  });

  it('extracts ID from a URL with query params', () => {
    expect(
      extractDocumentId('https://docs.google.com/document/d/DOCID456/edit?usp=sharing'),
    ).toBe('DOCID456');
  });

  it('rejects invalid URLs/IDs', () => {
    expect(() => extractDocumentId('https://example.com/not-a-doc')).toThrow(AppError);
    expect(() => extractDocumentId('bad id with spaces')).toThrow(AppError);
    expect(() => extractDocumentId('')).toThrow(AppError);
  });
});

describe('appendDocInputSchema', () => {
  it('rejects empty content', () => {
    const result = appendDocInputSchema.safeParse({
      documentId: 'DOCID',
      content: '',
    });
    expect(result.success).toBe(false);
  });
});

describe('normalizeAppendText', () => {
  it('prefixes a newline when missing', () => {
    expect(normalizeAppendText('Weekly update')).toBe('\nWeekly update');
  });

  it('keeps an existing leading newline', () => {
    expect(normalizeAppendText('\nWeekly update')).toBe('\nWeekly update');
  });
});
