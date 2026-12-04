/** Shared structured results returned by tool implementations. */

export type ToolSuccess<T extends Record<string, unknown>> = {
  success: true;
  message: string;
} & T;

export type ToolFailure = {
  success: false;
  error: string;
  message: string;
};

export type ToolResult<T extends Record<string, unknown> = Record<string, unknown>> =
  | ToolSuccess<T>
  | ToolFailure;

export type SendEmailSuccess = ToolSuccess<{
  messageId: string;
  threadId: string;
}>;

export type AppendDocSuccess = ToolSuccess<{
  documentId: string;
  documentUrl: string;
}>;

export class AppError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }
}
