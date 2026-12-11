export const CANONICAL_USAGE_IPC_CHANNELS = Object.freeze({
  query: 'hoodmagic:usage:query-history',
  locate: 'hoodmagic:usage:locate-source',
  taskDetails: 'hoodmagic:usage:read-task-details',
  changed: 'hoodmagic:usage:changed',
})
export type CanonicalUsageReply<T> = Readonly<{ ok: true; value: T } | { ok: false; error: { code: string; message: string } }>
/** Electron may clone Error prototypes/custom properties; the bounded code remains in its message. */
export function canonicalUsageErrorCode(error: unknown): string | undefined {
  if (error === null || typeof error !== 'object') return undefined
  if ('code' in error && typeof error.code === 'string' && /^[a-z_]{1,80}$/u.test(error.code)) return error.code
  return 'message' in error && typeof error.message === 'string' ? /\[hoodmagic-usage:([a-z_]{1,80})\]/u.exec(error.message)?.[1] : undefined
}
export class CanonicalUsageClientError extends Error {
  constructor(readonly code: string, message: string) { super(`[hoodmagic-usage:${code}] ${message}`); this.name = 'CanonicalUsageClientError' }
}
