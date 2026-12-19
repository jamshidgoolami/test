import type { ApiErrorBody } from './types.ts';
import { translate, type TranslationKey } from './i18n.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface ApiFetchOptions {
  method?: string;
  body?: unknown;
  formData?: FormData;
  keepalive?: boolean;
  signal?: AbortSignal;
}

/** همهٔ درخواست‌های یادداشت زیر /api/negar سرو می‌شوند تا با API اصلی تداخل نکنند. */
export function notesApiUrl(url: string): string {
  if (url.startsWith('/api/') && !url.startsWith('/api/negar/')) {
    return `/api/negar${url.slice(4)}`;
  }
  return url;
}

/** توکن CSRF برنامهٔ اصلی از کوکی خوانده می‌شود (کوکی عمداً HttpOnly نیست). */
export function notesCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(/(?:^|;\s*)nw_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export async function apiFetch<T>(url: string, options: ApiFetchOptions = {}): Promise<T> {
  const { method = 'GET', body, formData, keepalive, signal } = options;
  const headers = new Headers();
  if (!formData && body !== undefined) headers.set('Content-Type', 'application/json');
  const safe = ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  if (!safe) {
    const token = notesCsrfToken();
    if (token) headers.set('X-CSRF-Token', token);
  }
  let response: Response;
  try {
    response = await fetch(notesApiUrl(url), {
      method,
      headers,
      body: formData ?? (body !== undefined ? JSON.stringify(body) : undefined),
      keepalive,
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the server');
  }

  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    // Notes errors use { error: { code, message, details } }. NetWatch middleware
    // may still return { error: "..." } or a plain body; map both to a stable code
    // so the UI always shows a clear localized message instead of a generic one.
    const rawError = (payload as { error?: unknown } | null)?.error;
    const errorBody = rawError && typeof rawError === 'object' ? (rawError as ApiErrorBody['error']) : null;
    const fallbackCodeByStatus: Record<number, string> = {
      400: 'VALIDATION_ERROR',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      405: 'METHOD_NOT_ALLOWED',
      409: 'CONFLICT',
      413: 'PAYLOAD_TOO_LARGE',
      415: 'UNSUPPORTED_MEDIA_TYPE',
      422: 'VALIDATION_ERROR',
    };
    const plainMessage = typeof rawError === 'string' ? rawError : null;
    throw new ApiError(
      response.status,
      errorBody?.code || fallbackCodeByStatus[response.status] || 'INTERNAL_ERROR',
      errorBody?.message || plainMessage || response.statusText || 'Request failed',
      errorBody?.details,
    );
  }
  return payload as T;
}

export function errorMessage(error: unknown, locale: 'fa' | 'en'): string {
  if (error instanceof ApiError) {
    const key = `err.${error.code}` as TranslationKey;
    const translated = translate(locale, key);
    if (translated !== key) return translated;
    if (error.status === 403) return translate(locale, 'err.FORBIDDEN');
    if (error.status === 401) return translate(locale, 'err.UNAUTHORIZED');
    if (error.status === 413) return translate(locale, 'err.PAYLOAD_TOO_LARGE');
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return translate(locale, 'err.INTERNAL_ERROR');
}
