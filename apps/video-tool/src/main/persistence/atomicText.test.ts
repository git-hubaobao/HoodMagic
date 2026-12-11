import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { atomicPublishTextIfAbsent, atomicWriteText } from './atomicText'

const directories: string[] = []

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-atomic-text-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('atomic UTF-8 text persistence', () => {
  it('publishes exact UTF-8 bytes without BOM or newline rewriting and removes its temporary file', async () => {
    const directory = await temporaryDirectory()
    const target = join(directory, 'usage.csv')
    const contents = '标题,Tokens\r\n视频,108000'

    await expect(atomicPublishTextIfAbsent(target, contents)).resolves.toBe('published')
    expect(await readFile(target)).toEqual(Buffer.from(contents, 'utf8'))
    expect(await readdir(directory)).toEqual([basename(target)])
  })

  it('preserves an existing target and unrelated stale temporary files', async () => {
    const directory = await temporaryDirectory()
    const target = join(directory, 'usage.csv')
    const stale = join(directory, '.usage.csv.stale.tmp')
    await writeFile(target, 'existing', 'utf8')
    await writeFile(stale, 'stale', 'utf8')

    await expect(atomicPublishTextIfAbsent(target, 'replacement')).resolves.toBe('exists')
    expect(await readFile(target, 'utf8')).toBe('existing')
    expect(await readFile(stale, 'utf8')).toBe('stale')
  })

  it('allows exactly one concurrent absent-target publisher to win completely', async () => {
    const directory = await temporaryDirectory()
    const target = join(directory, 'usage.csv')
    const results = await Promise.all([
      atomicPublishTextIfAbsent(target, 'first-complete'),
      atomicPublishTextIfAbsent(target, 'second-complete'),
    ])

    expect(results.sort()).toEqual(['exists', 'published'])
    expect(['first-complete', 'second-complete']).toContain(await readFile(target, 'utf8'))
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('atomically replaces a confirmed target with exact complete bytes', async () => {
    const directory = await temporaryDirectory()
    const target = join(directory, 'usage.csv')
    await writeFile(target, 'before', 'utf8')

    await atomicWriteText(target, 'after\r\n完整')

    expect(await readFile(target)).toEqual(Buffer.from('after\r\n完整', 'utf8'))
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
})
