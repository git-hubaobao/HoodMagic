import { canvasMediaIdentifier } from '../../../shared/ipc/canvasMediaWindow'

type Resource = { owner: number; scope: 'canvas'; url: string; verify(): Promise<void> }
const resources = new Map<string, Resource>()
const parameter = 'mediaSession'

/** A display locator does not become a business source. Main retains the source/owner verifier. */
export function mediaSessionResourceUrl(owner: number, scope: Resource['scope'], sessionId: string, original: string, verify: Resource['verify']): string {
  if (!canvasMediaIdentifier(sessionId)) throw new TypeError('Invalid media session resource.')
  const url = new URL(original)
  if (!['hoodmagic-image:', 'hoodmagic-media:', 'hoodmagic-workbench:'].includes(url.protocol) ||
    url.searchParams.has(parameter)) throw new TypeError('Invalid media session resource.')
  const previous = resources.get(sessionId)
  // Repeated session publications must not revoke an unchanged in-flight read.
  if (!previous || previous.owner !== owner || previous.scope !== scope || previous.url !== url.href)
    resources.set(sessionId, { owner, scope, url: url.href, verify })
  url.searchParams.set(parameter, sessionId)
  return url.href
}

export function releaseMediaSessionResource(sessionId: string): void { resources.delete(sessionId) }

/** Wraps the existing byte/MIME/hash readers; it never expands their accepted locators. */
export function withMediaSessionResourceGuard(handler: (request: Request) => Promise<Response>, projectLifetime?: AbortSignal): (request: Request) => Promise<Response> {
  return async request => {
    const url = new URL(request.url)
    if (projectLifetime?.aborted) return new Response(null, { status: 403 })
    if (!url.searchParams.has(parameter)) {
      if (!projectLifetime) return handler(request)
      const response = await handler(request)
      if (projectLifetime.aborted) {
        await response.body?.cancel().catch(() => {})
        return new Response(null, { status: 403 })
      }
      // A reopened domain must resolve the current bytes, including thumbnails and Range requests.
      response.headers.set('cache-control', 'private, no-store')
      return response
    }
    const ids = url.searchParams.getAll(parameter), id = ids[0]
    if (ids.length !== 1 || !canvasMediaIdentifier(id)) return new Response(null, { status: 403 })
    const resource = resources.get(id)
    url.searchParams.delete(parameter)
    if (!resource || resource.url !== url.href) return new Response(null, { status: 403 })
    try {
      // Verifier closes over the Main-issued owner, scope and exact immutable source/target.
      await resource.verify()
      if (projectLifetime?.aborted || resources.get(id) !== resource) return new Response(null, { status: 403 })
      const response = await handler(new Request(url.href, request))
      if (projectLifetime?.aborted || resources.get(id) !== resource) {
        await response.body?.cancel().catch(() => {})
        return new Response(null, { status: 403 })
      }
      // Workbench originals are normally immutable-cacheable, but a session
      // locator must reach its live owner/source verifier on every request.
      response.headers.set('cache-control', 'private, no-store')
      return response
    } catch { return new Response(null, { status: 403 }) }
  }
}
