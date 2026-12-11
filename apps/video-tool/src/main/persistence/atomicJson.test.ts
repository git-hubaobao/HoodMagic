import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { afterEach, describe, expect, test, vi } from 'vitest'

import * as atomicJson from './atomicJson'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

type AtomicPublisher = (targetPath: string, contents: Uint8Array) => Promise<'published' | 'exists'>
type AtomicRenameOperation = (temporaryPath: string, targetPath: string) => Promise<void>
type AtomicRenameRetryOptions = Readonly<{
  isWindows?: boolean
  renameOperation?: AtomicRenameOperation
  retryDelaysMs?: readonly number[]
  sleep?: (delayMs: number) => Promise<void>
}>
type AtomicRenameRetrier = (
  temporaryPath: string,
  targetPath: string,
  options?: AtomicRenameRetryOptions,
) => Promise<void>

const getPublisher = (): AtomicPublisher => {
  const publisher = (
    atomicJson as typeof atomicJson & {
      atomicPublishFileIfAbsent?: AtomicPublisher
    }
  ).atomicPublishFileIfAbsent
  expect(publisher).toBeTypeOf('function')
  return publisher as AtomicPublisher
}

const getRenameRetrier = (): AtomicRenameRetrier => {
  const retrier = (
    atomicJson as typeof atomicJson & {
      retryAtomicJsonRename?: AtomicRenameRetrier
    }
  ).retryAtomicJsonRename
  expect(retrier).toBeTypeOf('function')
  return retrier as AtomicRenameRetrier
}

describe('retryAtomicJsonRename', () => {
  test('retries a bounded Windows EPERM replacement conflict before publishing the completed file', async () => {
    const renameOperation = vi
      .fn<AtomicRenameOperation>()
      .mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EPERM' }))
      .mockResolvedValueOnce(undefined)
    const sleep = vi.fn(async (_delayMs: number) => undefined)

    await expect(
      getRenameRetrier()('temporary.json', 'target.json', {
        isWindows: true,
        renameOperation,
        retryDelaysMs: [7, 11],
        sleep,
      }),
    ).resolves.toBeUndefined()

    expect(renameOperation).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledExactlyOnceWith(7)
  })

  test('does not retry a non-lock replacement failure', async () => {
    const renameOperation = vi
      .fn<AtomicRenameOperation>()
      .mockRejectedValueOnce(Object.assign(new Error('access denied'), { code: 'EACCES' }))
    const sleep = vi.fn(async (_delayMs: number) => undefined)

    await expect(
      getRenameRetrier()('temporary.json', 'target.json', {
        isWindows: true,
        renameOperation,
        retryDelaysMs: [7, 11],
        sleep,
      }),
    ).rejects.toThrow('access denied')

    expect(renameOperation).toHaveBeenCalledOnce()
    expect(sleep).not.toHaveBeenCalled()
  })
})

describe('atomicPublishFileIfAbsent', () => {
  test('publishes exactly one complete file when writers race for an absent target', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-atomic-publish-race-'))
    temporaryDirectories.push(directory)
    const targetPath = join(directory, 'data.v1.backup.json')
    const first = Buffer.from('first-complete-backup\n'.repeat(16_384), 'utf8')
    const second = Buffer.from('second-complete-backup\n'.repeat(16_384), 'utf8')
    const publish = getPublisher()

    const outcomes = await Promise.all([publish(targetPath, first), publish(targetPath, second)])

    expect(outcomes.sort()).toEqual(['exists', 'published'])
    const published = await readFile(targetPath)
    expect(published.equals(first) || published.equals(second)).toBe(true)
    const temporaryPrefix = `.${basename(targetPath)}.`
    expect(
      (await readdir(directory)).filter((name) => name.startsWith(temporaryPrefix) && name.endsWith('.tmp')),
    ).toEqual([])
  })

  test('does not treat an interrupted writers temporary file as the published backup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-atomic-publish-stale-'))
    temporaryDirectories.push(directory)
    const targetPath = join(directory, 'data.v1.backup.json')
    const staleTemporaryPath = join(directory, '.data.v1.backup.json.crashed.tmp')
    await writeFile(staleTemporaryPath, 'partial', 'utf8')
    const complete = Buffer.from('complete-backup', 'utf8')

    await expect(getPublisher()(targetPath, complete)).resolves.toBe('published')

    expect(await readFile(targetPath)).toEqual(complete)
    await expect(readFile(staleTemporaryPath, 'utf8')).resolves.toBe('partial')
  })

  test('reports an existing target without replacing its bytes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-atomic-publish-existing-'))
    temporaryDirectories.push(directory)
    const targetPath = join(directory, 'data.v1.backup.json')
    const original = Buffer.from('original-backup', 'utf8')
    await writeFile(targetPath, original)

    await expect(getPublisher()(targetPath, Buffer.from('replacement', 'utf8'))).resolves.toBe('exists')

    expect(await readFile(targetPath)).toEqual(original)
  })
})
