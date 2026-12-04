import { describe, expect, it, vi } from 'vitest';
import type { docs_v1 } from 'googleapis';
import { appendToGoogleDoc } from '../src/docs.js';

function mockDocs(batchUpdateImpl: docs_v1.Resource$Documents['batchUpdate']) {
  const batchUpdate = vi.fn(batchUpdateImpl);
  const docs = {
    documents: {
      batchUpdate,
    },
  } as unknown as docs_v1.Docs;
  return { docs, batchUpdate };
}

describe('appendToGoogleDoc', () => {
  it('issues exactly one Docs batchUpdate insert at end of body for a valid ID', async () => {
    const { docs, batchUpdate } = mockDocs(async () => ({ data: {} }) as never);

    const result = await appendToGoogleDoc(
      {
        documentId: 'DOCID123',
        content: 'Weekly update\nCompleted the first milestone.',
      },
      { getClient: async () => docs },
    );

    expect(result).toEqual({
      success: true,
      message:
        'Content appended successfully (first document tab / body segment; append is not idempotent)',
      documentId: 'DOCID123',
      documentUrl: 'https://docs.google.com/document/d/DOCID123/edit',
    });
    expect(batchUpdate).toHaveBeenCalledTimes(1);

    const call = batchUpdate.mock.calls[0]?.[0] as {
      documentId: string;
      requestBody: {
        requests: Array<{
          insertText: { endOfSegmentLocation: object; text: string };
        }>;
      };
    };
    expect(call.documentId).toBe('DOCID123');
    expect(call.requestBody.requests).toHaveLength(1);
    expect(call.requestBody.requests[0]?.insertText.endOfSegmentLocation).toEqual({});
    expect(call.requestBody.requests[0]?.insertText.text).toBe(
      '\nWeekly update\nCompleted the first milestone.',
    );
  });

  it('extracts document ID from a Docs URL before calling the API', async () => {
    const { docs, batchUpdate } = mockDocs(async () => ({ data: {} }) as never);

    const result = await appendToGoogleDoc(
      {
        documentId: 'https://docs.google.com/document/d/URLDOC999/edit',
        content: 'Note',
      },
      { getClient: async () => docs },
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.documentId).toBe('URLDOC999');
    }
    expect(batchUpdate.mock.calls[0]?.[0]).toMatchObject({ documentId: 'URLDOC999' });
  });

  it('rejects invalid Docs URL/ID or empty content before API call', async () => {
    const { docs, batchUpdate } = mockDocs(async () => ({ data: {} }) as never);

    const badUrl = await appendToGoogleDoc(
      { documentId: 'https://example.com/x', content: 'Hello' },
      { getClient: async () => docs },
    );
    expect(badUrl.success).toBe(false);
    expect(batchUpdate).not.toHaveBeenCalled();

    const empty = await appendToGoogleDoc(
      { documentId: 'DOCID', content: '' },
      { getClient: async () => docs },
    );
    expect(empty.success).toBe(false);
    expect(batchUpdate).not.toHaveBeenCalled();
  });

  it('maps permission failures without false success', async () => {
    const { docs, batchUpdate } = mockDocs(async () => {
      const err = Object.assign(new Error('The caller does not have permission'), {
        code: 403,
      });
      throw err;
    });

    const result = await appendToGoogleDoc(
      { documentId: 'DOCID', content: 'Hello' },
      { getClient: async () => docs },
    );

    expect(batchUpdate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      success: false,
      error: 'DOCS_PERMISSION_DENIED',
    });
  });
});
