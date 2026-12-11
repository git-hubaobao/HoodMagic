import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { CrashMarkerWriter, createSafeCrashSummary } from './CrashMarkerWriter'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-crash-marker-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('CrashMarkerWriter', () => {
  it('writes an atomic private marker with a bounded redacted summary and stack fingerprint', async () => {
    const directory = await temporaryDirectory()
    const markerPath = join(directory, 'crash-marker.json')
    const error = new Error(
      'Provider failed with Bearer raw-token at https://user:pass@example.test/task?api_key=secret#trace',
    )
    Object.assign(error, { code: 'provider_secret=do-not-store' })
    const writer = new CrashMarkerWriter({
      markerPath,
      clock: () => '2026-07-30T04:30:00.000Z',
    })

    writer.write({ processType: 'main', kind: 'uncaught_exception', component: 'generation-main', reason: error })

    const raw = await readFile(markerPath, 'utf8')
    const marker = JSON.parse(raw) as { occurredAt: string; summary: Record<string, unknown> }
    expect(marker.occurredAt).toBe('2026-07-30T04:30:00.000Z')
    expect(marker.summary.stackSha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(raw).not.toContain('raw-token')
    expect(raw).not.toContain('do-not-store')
    expect(raw).not.toContain('example.test')
    expect(raw).not.toContain(error.stack ?? 'unavailable-stack')
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    if (process.platform !== 'win32') {
      expect((await stat(markerPath)).mode & 0o777).toBe(0o600)
      expect((await stat(directory)).mode & 0o777).toBe(0o700)
    }
  })

  it('redacts non-Error rejection values recursively', () => {
    const summary = createSafeCrashSummary({
      authorization: 'Bearer rejection-secret',
      requestHeaders: { custom: 'private-header' },
      url: 'https://private.example/path?token=secret',
    })
    const serialized = JSON.stringify(summary)
    expect(serialized).not.toContain('rejection-secret')
    expect(serialized).not.toContain('private-header')
    expect(serialized).not.toContain('private.example')
    expect(summary.valueSha256).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('atomically replaces an earlier marker', async () => {
    const directory = await temporaryDirectory()
    const markerPath = join(directory, 'crash-marker.json')
    let timestamp = '2026-07-30T04:30:00.000Z'
    const writer = new CrashMarkerWriter({ markerPath, clock: () => timestamp })
    writer.write({
      processType: 'main',
      kind: 'uncaught_exception',
      component: 'main',
      reason: new Error('first'),
    })
    timestamp = '2026-07-30T04:31:00.000Z'
    writer.write({
      processType: 'main',
      kind: 'unhandled_rejection',
      component: 'main',
      reason: new Error('second'),
    })

    const marker = JSON.parse(await readFile(markerPath, 'utf8')) as { occurredAt: string; kind: string }
    expect(marker).toMatchObject({ occurredAt: timestamp, kind: 'unhandled_rejection' })
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('cleans temporary files when the marker cannot be published', async () => {
    const directory = await temporaryDirectory()
    const markerPath = join(directory, 'occupied')
    await mkdir(markerPath)
    const writer = new CrashMarkerWriter({ markerPath, clock: () => '2026-07-30T04:30:00.000Z' })

    expect(() =>
      writer.write({
        processType: 'main',
        kind: 'unhandled_rejection',
        component: 'main',
        reason: new Error('failure'),
      }),
    ).toThrow()
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    expect((await stat(markerPath)).isDirectory()).toBe(true)
  })
})
