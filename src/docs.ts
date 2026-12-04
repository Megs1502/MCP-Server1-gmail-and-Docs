import type { docs_v1 } from 'googleapis';
import { getAuthClient, getDocsClient } from './auth.js';
import { mapGoogleError, toToolFailure } from './errors.js';
import type { AppendDocSuccess, ToolResult } from './types.js';
import {
  appendDocInputSchema,
  documentUrlFor,
  extractDocumentId,
  normalizeAppendText,
  type AppendDocInput,
} from './validation.js';
import { AppError } from './types.js';

export type AppendDocDeps = {
  getClient?: () => Promise<docs_v1.Docs>;
};

/**
 * Append plain text to the end of an existing Google Doc body (first tab in MVP).
 * Append-only and not idempotent — a second call appends again.
 * Does not auto-retry ambiguous failures (duplicate content risk).
 */
export async function appendToGoogleDoc(
  rawInput: AppendDocInput,
  deps: AppendDocDeps = {},
): Promise<ToolResult<{ documentId: string; documentUrl: string }>> {
  const parsed = appendDocInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => i.message).join('; ');
    return { success: false, error: 'VALIDATION_ERROR', message };
  }

  let documentId: string;
  try {
    documentId = extractDocumentId(parsed.data.documentId);
  } catch (err) {
    if (err instanceof AppError) {
      return { success: false, error: err.code, message: err.message };
    }
    return { success: false, error: 'VALIDATION_ERROR', message: String(err) };
  }

  try {
    const docs = (await deps.getClient?.()) ?? getDocsClient(await getAuthClient());
    const text = normalizeAppendText(parsed.data.content);

    await docs.documents.batchUpdate({
      documentId,
      requestBody: {
        requests: [
          {
            insertText: {
              // Inserts immediately before the body segment's final newline.
              endOfSegmentLocation: {},
              text,
            },
          },
        ],
      },
    });

    const result: AppendDocSuccess = {
      success: true,
      message:
        'Content appended successfully (first document tab / body segment; append is not idempotent)',
      documentId,
      documentUrl: documentUrlFor(documentId),
    };
    return result;
  } catch (err) {
    if (deps.getClient) {
      return mapGoogleError(err, 'docs');
    }
    return toToolFailure(err, 'docs');
  }
}
