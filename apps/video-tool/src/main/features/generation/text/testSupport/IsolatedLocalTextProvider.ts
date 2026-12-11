import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Agent } from 'undici'

export type IsolatedLocalTextProvider = Readonly<{ baseUrl: string; fetch: typeof fetch; close(): Promise<void> }>
let portSequence = 0

/** This transport fixture owns its loopback listener and HTTP connections.
 * Windows port 0 can allocate Fetch-forbidden ports; these explicit ports are
 * outside that list. No global dispatcher or production URL policy changes. */
export async function listenIsolatedTextProvider(
  handler: (request: IncomingMessage, response: ServerResponse, body: string) => void | Promise<void>,
): Promise<IsolatedLocalTextProvider> {
  const server = createServer((request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => { body += chunk })
    request.on('end', () => { Promise.resolve().then(() => handler(request, response, body)).catch(() => response.destroy()) })
  })
  let port: number | undefined
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidate = 49344 + portSequence++ % 64
    try {
      await new Promise<void>((accept, reject) => {
        const onError = (error: Error): void => { server.off('listening', onListening); reject(error) }
        const onListening = (): void => { server.off('error', onError); accept() }
        server.once('error', onError); server.once('listening', onListening)
        server.listen(candidate, '127.0.0.1')
      })
      port = candidate; break
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error }
  }
  if (port === undefined) throw new Error('text_fixture_safe_port_unavailable')
  const origin = `http://127.0.0.1:${port}`, dispatcher = new Agent({ connections: 1, pipelining: 0 })
  let closing: Promise<void> | undefined
  return {
    baseUrl: `${origin}/v1`,
    fetch: async (input, init) => {
      const target = new URL(input instanceof Request ? input.url : String(input))
      if (target.origin !== origin || target.username || target.password) throw new Error('Text fixture refuses any other network origin.')
      const request: RequestInit & { dispatcher: Agent } = { ...init, dispatcher }
      return globalThis.fetch(input, request)
    },
    close: () => closing ??= (async () => {
      // Destroy the owned client before releasing its port to another fixture.
      try { await dispatcher.destroy() } finally {
        await new Promise<void>((accept, reject) => {
          server.close(error => error ? reject(error) : accept())
          server.closeAllConnections()
        })
      }
    })(),
  }
}
