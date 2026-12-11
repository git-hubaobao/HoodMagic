import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient } from '@hoodmagic/video-core'

// WHATWG Fetch forbidden ports, matching the pinned Undici fetch constants.
// Windows can allocate these through listen(0) when its dynamic range is low.
const fetchForbiddenPorts = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

/** Loopback fixture only. Production URL policy is never weakened for tests. */
export const listenTextProvider = async (
  handler: (request: IncomingMessage, response: ServerResponse, body: string) => void | Promise<void>,
  portCandidate: (attempt: number) => number = () => 0,
): Promise<{ baseUrl: string; close: () => Promise<void> }> => {
  let receivedRequests = 0
  const server = createServer((request, response) => {
    receivedRequests++
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      body += chunk
    })
    request.on('end', () => {
      Promise.resolve()
        .then(() => handler(request, response, body))
        .catch(() => response.destroy())
    })
  })
  const close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
      server.closeAllConnections()
    })
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      try {
        server.listen(portCandidate(attempt), '127.0.0.1')
      } catch (error) {
        server.off('error', onError)
        server.off('listening', onListening)
        reject(error)
      }
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      await close()
      throw new Error('Local provider server did not expose a port.')
    }
    if (!fetchForbiddenPorts.has(address.port)) return { baseUrl: `http://127.0.0.1:${address.port}/v1`, close }
    // Only an unused test listener may be rebound. Never retry a submitted
    // provider request or move an endpoint that already received a request.
    await close()
    if (receivedRequests) throw new Error('text_fixture_forbidden_port_received_request')
  }
  throw new Error('text_fixture_fetch_safe_port_unavailable')
}

export const jsonOnlyHttpClient = (): ProviderHttpClient => {
  const client = new FetchProviderHttpClient({ compatibleContentTypes: { json: ['text/event-stream'] } })
  return { request: (request) => client.request(request) }
}
