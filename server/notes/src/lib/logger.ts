/* Structured server-side error log (one JSON line per entry). */

export function logError(scope: string, error: unknown, meta?: Record<string, unknown>): void {
  const entry = {
    ts: new Date().toISOString(),
    level: 'error',
    scope,
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error && error.stack ? { stack: error.stack.split('\n').slice(0, 5).join(' | ') } : {}),
    ...(meta ?? {}),
  };
  console.error(JSON.stringify(entry));
}
