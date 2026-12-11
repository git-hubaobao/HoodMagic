import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { FileTextContentStore } from './FileTextContentStore'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('FileTextContentStore', () => {
  it('publishes concurrent identical content once and reads it by hash', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-text-content-'))
    temporaryDirectories.push(directory)
    const store = new FileTextContentStore(directory)
    const text = 'durable text'.repeat(10_000)
    const sha256 = createHash('sha256').update(text, 'utf8').digest('hex')

    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => store.putText({ runId: `run-${index}`, sha256, text })),
    )

    expect(new Set(results.map((result) => result.blobId))).toEqual(new Set([sha256]))
    await expect(store.getText(sha256)).resolves.toBe(text)
    await expect(readdir(store.directory)).resolves.toEqual([`${sha256}.txt`])
  })

  it('reuses an existing valid blob without changing its content', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-text-content-existing-'))
    temporaryDirectories.push(directory)
    const store = new FileTextContentStore(directory)
    const text = 'already durable'
    const sha256 = createHash('sha256').update(text, 'utf8').digest('hex')

    const first = await store.putText({ runId: 'run-1', sha256, text })
    const second = await store.putText({ runId: 'run-2', sha256, text })

    expect(second).toEqual(first)
    await expect(readFile(join(store.directory, `${sha256}.txt`), 'utf8')).resolves.toBe(text)
    await expect(readdir(store.directory)).resolves.toEqual([`${sha256}.txt`])
  })

  it('rejects an existing blob whose bytes do not match its content address', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-text-content-conflict-'))
    temporaryDirectories.push(directory)
    const store = new FileTextContentStore(directory)
    const expected = 'expected'
    const sha256 = createHash('sha256').update(expected, 'utf8').digest('hex')
    await store.putText({ runId: 'run-1', sha256, text: expected })
    await writeFile(join(store.directory, `${sha256}.txt`), 'tampered', 'utf8')

    await expect(store.putText({ runId: 'run-2', sha256, text: expected })).rejects.toThrow(
      'Stored text content conflicts with its hash.',
    )
    await expect(readFile(join(store.directory, `${sha256}.txt`), 'utf8')).resolves.toBe('tampered')
  })

  it('rejects traversal-shaped blob identifiers', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-text-content-invalid-'))
    temporaryDirectories.push(directory)
    const store = new FileTextContentStore(directory)
    expect(() => store.getText('../outside')).toThrow('Text content hash is invalid.')
  })
})
