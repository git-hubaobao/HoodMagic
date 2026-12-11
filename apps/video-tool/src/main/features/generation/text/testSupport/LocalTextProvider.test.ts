import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { listenTextProvider } from './LocalTextProvider'

describe('local text provider Fetch port selection', () => {
  it('releases a real forbidden first port before one actual fetch reaches the handler', async () => {
    const candidates: number[] = [],
      requests: unknown[] = []
    const local = await listenTextProvider(
      (request, response, body) => {
        requests.push({ path: request.url, method: request.method, body })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ accepted: true }))
      },
      (attempt) => {
        const port = attempt === 0 ? 6667 : 0
        candidates.push(port)
        return port
      },
    )
    try {
      expect(candidates[0]).toBe(6667)
      expect(candidates.length).toBeGreaterThanOrEqual(2)
      expect(new URL(local.baseUrl).port).not.toBe('6667')
      const response = await fetch(`${local.baseUrl}/responses`, { method: 'POST', body: 'one original request' })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ accepted: true })
      expect(requests).toEqual([{ path: '/v1/responses', method: 'POST', body: 'one original request' }])
    } finally {
      await local.close()
    }
  })

  it('bounds repeated forbidden allocations and releases its final unused listener', async () => {
    let allocations = 0,
      requests = 0
    await expect(
      listenTextProvider(
        (_request, response) => {
          requests++
          response.end('unexpected request')
        },
        () => {
          allocations++
          return 6667
        },
      ),
    ).rejects.toThrow('text_fixture_fetch_safe_port_unavailable')
    expect(allocations).toBeGreaterThan(1)
    expect(allocations).toBeLessThanOrEqual(32)
    expect(requests).toBe(0)
    const probe = createServer()
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject)
      probe.listen(6667, '127.0.0.1', resolve)
    })
    await new Promise<void>((resolve, reject) => probe.close((error) => (error ? reject(error) : resolve())))
  })

  it('propagates a real bind failure without retrying or closing another listener', async () => {
    const occupied = createServer()
    await new Promise<void>((resolve, reject) => {
      occupied.once('error', reject)
      occupied.listen(0, '127.0.0.1', resolve)
    })
    const address = occupied.address()
    if (!address || typeof address === 'string') throw new Error('Missing own occupied port.')
    let allocations = 0
    try {
      await expect(
        listenTextProvider(
          (_request, response) => {
            response.end()
          },
          () => {
            allocations++
            return address.port
          },
        ),
      ).rejects.toMatchObject({ code: 'EADDRINUSE' })
      expect(allocations).toBe(1)
      expect(occupied.listening).toBe(true)
    } finally {
      await new Promise<void>((resolve, reject) => occupied.close((error) => (error ? reject(error) : resolve())))
    }
  })
})
