import { AppError, type ToolFailure } from './types.js';

type GoogleLikeError = {
  code?: number | string;
  status?: number;
  message?: string;
  errors?: Array<{ message?: string; reason?: string }>;
  response?: {
    status?: number;
    data?: {
      error?: {
        message?: string;
        status?: string;
      };
    };
  };
};

function httpStatus(err: GoogleLikeError): number | undefined {
  if (typeof err.code === 'number') return err.code;
  if (typeof err.status === 'number') return err.status;
  if (typeof err.response?.status === 'number') return err.response.status;
  if (typeof err.code === 'string' && /^\d+$/.test(err.code)) return Number(err.code);
  return undefined;
}

function googleMessage(err: GoogleLikeError): string {
  return (
    err.response?.data?.error?.message ||
    err.errors?.[0]?.message ||
    err.message ||
    'Unknown Google API error'
  );
}

export function mapGoogleError(err: unknown, surface: 'gmail' | 'docs'): ToolFailure {
  if (err instanceof AppError) {
    return { success: false, error: err.code, message: err.message };
  }

  const googleErr = (err ?? {}) as GoogleLikeError;
  const status = httpStatus(googleErr);
  const detail = googleMessage(googleErr);

  if (status === 401) {
    return {
      success: false,
      error: 'REAUTH_REQUIRED',
      message: `Google rejected the access token (${detail}). Run \`npm run auth\` to reconnect.`,
    };
  }

  if (status === 403) {
    return {
      success: false,
      error: surface === 'gmail' ? 'GMAIL_PERMISSION_DENIED' : 'DOCS_PERMISSION_DENIED',
      message:
        surface === 'gmail'
          ? `The authenticated Google account is not allowed to send this message. Reconnect or check account permissions. (${detail})`
          : `The authenticated Google account cannot edit this document. Check sharing permissions or reconnect with Docs scope. (${detail})`,
    };
  }

  if (status === 404) {
    return {
      success: false,
      error: surface === 'docs' ? 'DOCS_NOT_FOUND' : 'GOOGLE_API_ERROR',
      message:
        surface === 'docs'
          ? `Google Doc not found. Confirm the document ID/URL and that the account can access it. (${detail})`
          : `Google API resource not found. (${detail})`,
    };
  }

  if (status === 429) {
    return {
      success: false,
      error: 'RATE_LIMITED',
      message: `Google API rate limit exceeded. Wait and try once more manually — this server does not auto-retry write operations. (${detail})`,
    };
  }

  if (status !== undefined && status >= 500) {
    return {
      success: false,
      error: 'GOOGLE_API_ERROR',
      message: `Google API upstream failure (HTTP ${status}). Success cannot be confirmed; do not assume the write completed. (${detail})`,
    };
  }

  return {
    success: false,
    error: 'GOOGLE_API_ERROR',
    message: `Google API error: ${detail}. Success cannot be confirmed; this server does not auto-retry write operations.`,
  };
}

export function toToolFailure(err: unknown, surface: 'gmail' | 'docs' | 'auth' = 'auth'): ToolFailure {
  if (err instanceof AppError) {
    return { success: false, error: err.code, message: err.message };
  }
  if (surface === 'auth') {
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      error: 'UNKNOWN_ERROR',
      message: `Unexpected authentication error: ${message}`,
    };
  }
  return mapGoogleError(err, surface);
}
