export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_JSON'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'NOTE_NOT_FOUND'
  | 'FOLDER_NOT_FOUND'
  | 'TAG_NOT_FOUND'
  | 'TAG_EXISTS'
  | 'PROPERTY_NOT_FOUND'
  | 'PROPERTY_EXISTS'
  | 'PROPERTY_NOT_ASSIGNED'
  | 'PROPERTY_VALUE_INVALID'
  | 'ATTACHMENT_NOT_FOUND'
  | 'FILE_TOO_LARGE'
  | 'FILE_EMPTY'
  | 'TRASH_ITEM_NOT_FOUND'
  | 'VERSION_NOT_FOUND'
  | 'SYSTEM_FOLDER'
  | 'PROTECTED_FOLDER'
  | 'CYCLE'
  | 'INVALID_MOVE'
  | 'NOTE_REQUIRES_FOLDER'
  | 'VERSION_CONFLICT'
  | 'INVALID_DATE'
  | 'STORAGE_ERROR'
  | 'NOT_INITIALIZED'
  | 'FILE_TYPE_NOT_ALLOWED'
  | 'BASE_NOT_FOUND'
  | 'CANVAS_NOT_FOUND'
  | 'NOTE_EMPTY'
  | 'PDF_FONT_MISSING'
  | 'BACKUP_INVALID'
  | 'BACKUP_TOO_LARGE'
  | 'CROSS_ORIGIN_REQUEST'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'PAYLOAD_TOO_LARGE'
  | 'AUTH_DISABLED'
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHORIZED'
  | 'ASSET_IN_USE'
  | 'TEMPLATE_NOT_FOUND'
  | 'TEMPLATE_EXISTS'
  | 'SAVED_SEARCH_EXISTS'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function notFound(code: ErrorCode = 'NOT_FOUND', message = 'Resource not found'): AppError {
  return new AppError(code, message, 404);
}
