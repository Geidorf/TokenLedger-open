import { errorMessage, errorText } from './errorText';

export interface ReportedError {
  message: string;
  context: string;
}

/** Normalize an unknown failure and emit development-only diagnostics; UI reporting stays with the caller. */
export function reportError(cause: unknown, context: string, fallback?: string): ReportedError {
  const message = fallback === undefined
    ? errorText(cause, errorMessage(cause))
    : typeof cause === 'string'
      ? errorText(cause, fallback)
      : fallback;
  if (import.meta.env.DEV) console.warn(`[${context}]`, cause);
  return { message, context };
}
