import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { CleanShutdownMarker } from './CleanShutdownMarker'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-clean-shutdown-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('CleanShutdownMarker', () => {
  it('treats a missing marker as strict, marks the process running immediately, and recognizes a later clean shutdown', async () => {
    const directory = await temporaryDirectory()
    const first = new CleanShutdownMarker({ dataDirectory: directory, now: () => '2026-08-01T00:00:00.000Z' })

    await expect(first.beginStartup()).resolves.toBe('strict')
    expect(JSON.parse(await readFile(join(directory, 'clean-shutdown.json'), 'utf8'))).toEqual({
      format: 'hoodmagic-clean-shutdown-v1',
      state: 'running',
      recordedAt: '2026-08-01T00:00:00.000Z',
    })
    await expect(first.markClean()).resolves.toBe(true)

    const second = new CleanShutdownMarker({ dataDirectory: directory, now: () => '2026-08-01T00:01:00.000Z' })
    await expect(second.beginStartup()).resolves.toBe('normal')
    expect(JSON.parse(await readFile(join(directory, 'clean-shutdown.json'), 'utf8'))).toMatchObject({
      state: 'running',
      recordedAt: '2026-08-01T00:01:00.000Z',
    })
  })

  it.each([
    [{ format: 'hoodmagic-clean-shutdown-v1', state: 'running', recordedAt: '2026-08-01T00:00:00.000Z' }],
    [{ format: 'hoodmagic-clean-shutdown-v1', state: 'clean', recordedAt: 'not-a-time' }],
    [{ unexpected: true }],
  ])('uses strict recovery for a non-clean or invalid previous marker', async (previous) => {
    const directory = await temporaryDirectory()
    await writeFile(join(directory, 'clean-shutdown.json'), JSON.stringify(previous), 'utf8')
    const marker = new CleanShutdownMarker({ dataDirectory: directory })

    await expect(marker.beginStartup()).resolves.toBe('strict')
  })

  it('cannot publish clean state until this process has marked itself running', async () => {
    const directory = await temporaryDirectory()
    const marker = new CleanShutdownMarker({ dataDirectory: directory })

    await expect(marker.markClean()).resolves.toBe(false)
    await expect(readFile(join(directory, 'clean-shutdown.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('uses atomic replacement without leaving a temporary marker behind', async () => {
    const directory = await temporaryDirectory()
    const marker = new CleanShutdownMarker({ dataDirectory: directory })

    await marker.beginStartup()
    await marker.markClean()

    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})
