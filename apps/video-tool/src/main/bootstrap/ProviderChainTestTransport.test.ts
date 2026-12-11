import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { describe, expect, it } from 'vitest'
import { resolveProviderChainTestTransport } from './ProviderChainTestTransport'

describe('explicit isolated product-chain transport', () => {
  it('sequences accepted tasks without reusing output and captures native bodies only when opted in', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'provider-chain-sequence-'))
    mkdirSync(join(cwd, 'tmp'))
    mkdirSync(join(cwd, 'output'))
    const fixturePath = join(cwd, 'tmp', 'fixture.json')
    const logPath = join(cwd, 'output', 'requests.jsonl')
    writeFileSync(
      fixturePath,
      JSON.stringify({
        logPath,
        captureNativeRequests: true,
        routes: [1, 2].map((requestIndex) => ({
          host: 'fixture.invalid',
          path: '/tasks',
          method: 'POST',
          requestIndex,
          json: { id: `task-${requestIndex}` },
        })),
      }),
    )
    const transport = resolveProviderChainTestTransport(
      ['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath },
      cwd,
    )!
    const body = {
      model: 'synthetic',
      input: { media: [{ type: 'reference_video', url: 'https://fixture.invalid/source.mp4' }] },
    }
    for (const index of [1, 2])
      expect(
        await (
          await transport.fetchImpl('https://fixture.invalid/tasks', { method: 'POST', body: JSON.stringify(body) })
        ).json(),
      ).toEqual({ id: `task-${index}` })
    await expect(transport.fetchImpl('https://fixture.invalid/tasks', { method: 'POST' })).rejects.toThrow(
      'route_unknown',
    )
    const log = readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    expect(log.map((entry) => entry.requestIndex)).toEqual([1, 2, 3])
    expect(log[1].nativeBody).toEqual(body)
    expect(log[2].matched).toBe(false)
  })
  it.each([0, 1, 3])('selects a pending receipt by exact body identity after %s unrelated requests', async (count) => {
    const cwd = mkdtempSync(join(tmpdir(), 'provider-chain-independent-'))
    mkdirSync(join(cwd, 'tmp'))
    mkdirSync(join(cwd, 'output'))
    const fixturePath = join(cwd, 'tmp', 'fixture.json')
    const logPath = join(cwd, 'output', 'requests.jsonl')
    writeFileSync(fixturePath, JSON.stringify({
      logPath,
      routes: [
        { host: 'fixture.invalid', path: '/tasks', method: 'POST', bodyMatch: { prompt: 'explicit durable fixture' }, json: { id: 'independent-pending' } },
        ...Array.from({ length: count }, (_, index) => ({ host: 'fixture.invalid', path: '/tasks', method: 'POST', requestIndex: index + 1, json: { id: 'ordinary-' + index } })),
        { host: 'fixture.invalid', path: '/tasks/independent-pending', method: 'GET', json: { id: 'independent-pending', status: 'processing' } },
      ],
    }))
    const transport = resolveProviderChainTestTransport(
      ['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath },
      cwd,
    )!
    for (let index = 0; index < count; index++) {
      const response = await transport.fetchImpl('https://fixture.invalid/tasks', { method: 'POST', body: JSON.stringify({ prompt: 'ordinary' }) })
      expect(await response.json()).toEqual({ id: 'ordinary-' + index })
    }
    const accepted = await transport.fetchImpl('https://fixture.invalid/tasks', { method: 'POST', body: JSON.stringify({ prompt: 'explicit durable fixture' }) })
    expect(await accepted.json()).toEqual({ id: 'independent-pending' })
    const original = await transport.fetchImpl('https://fixture.invalid/tasks/independent-pending')
    expect(await original.json()).toEqual({ id: 'independent-pending', status: 'processing' })
    await expect(transport.fetchImpl('https://fixture.invalid/tasks', { method: 'POST', body: JSON.stringify({ prompt: 'not the durable fixture' }) })).rejects.toThrow('route_unknown')
    expect(readFileSync(logPath, 'utf8')).not.toContain('explicit durable fixture')
  })
  it('delivers serialized multipart bytes to an independent isolated HTTP receiver', async () => {
    const received: { names?: string[]; size?: FormDataEntryValue | null } = {}
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const data = await new Response(Buffer.concat(chunks), {
        headers: { 'content-type': req.headers['content-type']! },
      }).formData()
      received.names = [...data.keys()]
      received.size = data.get('size')
      res.setHeader('content-type', 'application/json')
      res.end('{"data":[]}')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const cwd = mkdtempSync(join(tmpdir(), 'provider-chain-http-'))
      mkdirSync(join(cwd, 'tmp'))
      mkdirSync(join(cwd, 'output'))
      const fixturePath = join(cwd, 'tmp', 'fixture.json')
      writeFileSync(
        fixturePath,
        JSON.stringify({
          logPath: join(cwd, 'output', 'requests.jsonl'),
          loopbackReceiverPort: (server.address() as { port: number }).port,
          routes: [{ host: 'fixture.invalid', path: '/v1/images/edits', method: 'POST' }],
        }),
      )
      const transport = resolveProviderChainTestTransport(
        ['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`],
        { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath },
        cwd,
      )!
      const body = new FormData()
      body.set('size', '1344x2016')
      body.append('image[]', new Blob(['first']), 'a.png')
      body.append('image[]', new Blob(['second']), 'b.png')
      await transport.fetchImpl('https://fixture.invalid/v1/images/edits', {
        method: 'POST',
        body,
        headers: { authorization: 'Bearer provider-chain-synthetic-test' },
      })
      expect(received).toEqual({ names: ['size', 'image[]', 'image[]'], size: '1344x2016' })
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
    }
  })
  it('does not activate from an environment variable alone', () => {
    expect(resolveProviderChainTestTransport([], { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: 'x' })).toBeUndefined()
  })
  it('rejects daily profiles and files outside the workspace temporary directory', () => {
    expect(() => resolveProviderChainTestTransport(['--provider-chain-test'], {})).toThrow('isolated')
  })
  it('blocks unknown requests and real credentials instead of falling back to network', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'provider-chain-transport-'))
    mkdirSync(join(cwd, 'tmp'))
    mkdirSync(join(cwd, 'output'))
    const fixturePath = join(cwd, 'tmp', 'fixture.json')
    writeFileSync(
      fixturePath,
      JSON.stringify({
        logPath: join(cwd, 'output', 'requests.jsonl'),
        routes: [{ host: 'api.openai.com', path: '/v1/models', method: 'GET', json: { data: [] } }],
      }),
    )
    const transport = resolveProviderChainTestTransport(
      ['--provider-chain-test', `--user-data-dir=${join(cwd, 'tmp', 'profile')}`],
      { HOODMAGIC_PROVIDER_CHAIN_FIXTURE: fixturePath },
      cwd,
    )
    expect(transport).toBeDefined()
    await expect(
      transport?.fetchImpl('https://api.openai.com/v1/models', {
        headers: { authorization: 'Bearer unexpected-credential' },
      }),
    ).rejects.toThrow('real_credentials_forbidden')
    await expect(
      transport?.fetchImpl('https://api.openai.com/v1/models', { headers: { 'X-Api-Key': 'unexpected-real-key' } }),
    ).rejects.toThrow('real_credentials_forbidden')
    await expect(
      transport?.fetchImpl('https://api.openai.com/v1/models', { headers: { 'X-Api-Key': 'test-real-key' } }),
    ).rejects.toThrow('real_credentials_forbidden')
    await expect(transport?.fetchImpl('https://api.openai.com/v1/unknown')).rejects.toThrow('route_unknown')
    await expect(transport?.lookup('unknown.invalid')).rejects.toThrow('host_unknown')
    const response = await transport?.fetchImpl('https://api.openai.com/v1/models', {
      headers: { authorization: 'Bearer provider-chain-synthetic-openai' },
    })
    expect(await response?.json()).toEqual({ data: [] })
    await transport?.fetchImpl('https://api.openai.com/v1/models', {
      headers: { 'X-Api-Key': 'provider-chain-synthetic-seed' },
    })
    await transport?.fetchImpl('https://api.openai.com/v1/models', {
      headers: { authorization: 'Bearer test-provider-chain-synthetic-openai' },
    })
    await transport?.fetchImpl('https://api.openai.com/v1/models', {
      headers: { 'X-Api-Key': 'test-provider-chain-synthetic-seed' },
    })
    const log = readFileSync(join(cwd, 'output', 'requests.jsonl'), 'utf8')
    expect(log).toContain('api-key-synthetic')
    expect(log).not.toContain('provider-chain-synthetic-seed')
    expect(log).not.toContain('test-provider-chain-synthetic-openai')
    expect(log).not.toContain('unexpected-real-key')
  })
})
