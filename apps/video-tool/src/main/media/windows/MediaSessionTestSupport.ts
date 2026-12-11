import { vi } from 'vitest'

/** Capture real open receipts, rather than inventing child identities in business tests. */
export function trackOpenedMediaSessions(service: {
  open(owner: number, input: unknown): Promise<{ sessionId: string }>
}, sessions: { owner: number; sessionId: string }[] = []) {
  const open = service.open.bind(service)
  vi.spyOn(service, 'open').mockImplementation(async (owner, input) => {
    const result = await open(owner, input)
    if (!sessions.some(session => session.sessionId === result.sessionId)) sessions.push({ owner, ...result })
    return result
  })
  return sessions
}
