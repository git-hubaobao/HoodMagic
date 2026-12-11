import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { RollingJsonlLogWriter } from './RollingJsonlLogWriter'
import { StructuredJsonlLogger } from './StructuredJsonlLogger'
import { createLogRecord, serializeLogRecord } from './StructuredLogRecord'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-observability-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('structured JSONL logs', () => {
  it('recursively redacts secrets, authorization data, JWTs, headers, and full URLs before serialization', () => {
    const apiKey = 'sk-abcdefghijklmnop'
    const bearer = 'Bearer bearer-token-value'
    const jwt = 'abcdefghijklmnop.qrstuvwxyzabcdef.ghijklmnopqrstuv'
    const record = createLogRecord(
      {
        level: 'error',
        component: `provider ${apiKey}`,
        event: 'request_failed',
        correlationId: 'correlation-1',
        durationMs: 42,
        retryable: true,
        fields: {
          apiKey,
          authorization: bearer,
          nested: {
            jwt,
            requestHeaders: { 'x-api-key': 'header-secret', custom: 'also-private' },
            sourceUrl: 'https://user:pass@provider.example/path?signature=top-secret#fragment',
            message: `download https://cdn.example/video.mp4?token=media-secret using ${bearer}`,
          },
          nullable: null,
          count: 2,
          finite: true,
        },
      },
      '2026-07-30T04:00:00.000Z',
    )

    const line = serializeLogRecord(record)
    const parsed = JSON.parse(line) as { fields: Record<string, unknown>; component: string }
    expect(line.endsWith('\n')).toBe(true)
    expect(line).not.toContain(apiKey)
    expect(line).not.toContain('bearer-token-value')
    expect(line).not.toContain(jwt)
    expect(line).not.toContain('header-secret')
    expect(line).not.toContain('also-private')
    expect(line).not.toContain('provider.example')
    expect(line).not.toContain('cdn.example')
    expect(parsed.component).toContain('[REDACTED]')
    expect(parsed.fields.apiKey).toBe('[REDACTED]')
    expect(typeof parsed.fields.nested).toBe('string')
    expect(
      Object.values(parsed.fields).every(
        (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value),
      ),
    ).toBe(true)
  })

  it('enforces strict levels, labels, scalar duration and record-shaped fields', () => {
    const base = { level: 'info', component: 'main', event: 'ready' } as const
    expect(() => createLogRecord({ ...base, durationMs: Number.NaN }, '2026-07-30T04:00:00.000Z')).toThrow(
      /durationMs/u,
    )
    expect(() => createLogRecord({ ...base, level: 'trace' } as never, '2026-07-30T04:00:00.000Z')).toThrow(/level/u)
    expect(() => createLogRecord({ ...base, component: '' }, '2026-07-30T04:00:00.000Z')).toThrow(/component/u)
    expect(() => createLogRecord({ ...base, fields: [] } as never, '2026-07-30T04:00:00.000Z')).toThrow(/fields/u)
  })

  it('writes private JSONL files and rotates by size without splitting records', async () => {
    const directory = await temporaryDirectory()
    const logger = new StructuredJsonlLogger({
      directory,
      baseName: 'app',
      maxFileBytes: 320,
      maxTotalBytes: 2_000,
      maxFiles: 10,
      retentionDays: 7,
      clock: () => '2026-07-30T04:00:00.000Z',
      now: () => new Date('2026-07-30T04:00:00.000Z'),
    })
    await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        logger.write({
          level: 'info',
          component: 'rotation',
          event: `record_${index}`,
          fields: { index, detail: 'bounded diagnostic detail' },
        }),
      ),
    )
    await logger.flush()

    const files = (await readdir(directory)).sort()
    expect(files.length).toBeGreaterThan(1)
    const records = (
      await Promise.all(files.map(async (name) => (await readFile(join(directory, name), 'utf8')).trim().split('\n')))
    ).flat()
    expect(records).toHaveLength(5)
    expect(records.map((line) => JSON.parse(line).event)).toEqual([
      'record_0',
      'record_1',
      'record_2',
      'record_3',
      'record_4',
    ])
    if (process.platform !== 'win32') {
      for (const name of files) expect((await stat(join(directory, name))).mode & 0o777).toBe(0o600)
    }
  })

  it('removes expired files and bounds retained file count and total bytes', async () => {
    const directory = await temporaryDirectory()
    await writeFile(join(directory, 'app-2026-07-01.000.jsonl'), `${'x'.repeat(80)}\n`)
    await writeFile(join(directory, 'app-2026-07-29.000.jsonl'), `${'y'.repeat(80)}\n`)
    const writer = new RollingJsonlLogWriter({
      directory,
      baseName: 'app',
      maxFileBytes: 100,
      maxTotalBytes: 180,
      maxFiles: 2,
      retentionDays: 7,
      now: () => new Date('2026-07-30T04:00:00.000Z'),
    })
    await writer.append(`${'z'.repeat(80)}\n`)
    await writer.append(`${'w'.repeat(80)}\n`)
    await writer.flush()

    const files = (await readdir(directory)).sort()
    expect(files).not.toContain('app-2026-07-01.000.jsonl')
    expect(files.length).toBeLessThanOrEqual(2)
    const totalBytes = (await Promise.all(files.map(async (name) => (await stat(join(directory, name))).size))).reduce(
      (sum, bytes) => sum + bytes,
      0,
    )
    expect(totalBytes).toBeLessThanOrEqual(180)
  })
})
