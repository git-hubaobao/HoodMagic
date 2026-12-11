import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  ManagedMarkdownInputStore,
  ManagedMarkdownInputStoreError,
  type ManagedMarkdownInputDescriptor,
} from './ManagedMarkdownInputStore'

const temporaryDirectories: string[] = []
const temporaryRoot = join(process.cwd(), '..', '..', 'tmp', 'main-tests')

const createTemporaryDirectory = async (prefix: string): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, prefix))
  temporaryDirectories.push(directory)
  return directory
}

const expectCode = async (promise: Promise<unknown>, code: ManagedMarkdownInputStoreError['code']): Promise<void> => {
  const error = await promise.catch((value) => value as unknown)
  expect(error).toBeInstanceOf(ManagedMarkdownInputStoreError)
  expect(error).toMatchObject({ code })
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('ManagedMarkdownInputStore', () => {
  it('content-addresses, deduplicates, and revalidates Markdown after restart', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-managed-markdown-')
    const store = new ManagedMarkdownInputStore(directory)
    const bytes = new TextEncoder().encode('# Context\n\nUse this factual material.')

    const [first, second] = await Promise.all([store.put(bytes, 'brief.md'), store.put(bytes, 'brief.md')])
    expect(first).toEqual(second)
    expect(first).toMatchObject({
      kind: 'markdown',
      inputId: expect.stringMatching(/^[a-f0-9]{64}$/u),
      contentIdentity: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
      name: 'brief.md',
      sizeBytes: bytes.byteLength,
      characterCount: '# Context\n\nUse this factual material.'.length,
    })
    expect(Object.isFrozen(first)).toBe(true)

    const restarted = new ManagedMarkdownInputStore(directory)
    await expect(restarted.read(first)).resolves.toBe('# Context\n\nUse this factual material.')
    await expect(readFile(join(restarted.directory, `${first.inputId}.md`))).resolves.toEqual(Buffer.from(bytes))
  })

  it('rejects invalid UTF-8, non-Markdown names, and path-shaped descriptors before reading', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-managed-markdown-invalid-')
    const store = new ManagedMarkdownInputStore(directory)
    await expectCode(store.put(new Uint8Array([0xc3, 0x28]), 'brief.md'), 'managed_markdown_input_invalid')
    await expectCode(store.put(new TextEncoder().encode('content'), 'brief.txt'), 'managed_markdown_input_invalid')

    const descriptor = await store.put(new TextEncoder().encode('safe'), 'safe.md')
    const escapedDescriptor = {
      ...descriptor,
      inputId: '../outside',
      contentHash: '../outside',
    } as ManagedMarkdownInputDescriptor
    await expectCode(store.read(escapedDescriptor), 'managed_markdown_input_invalid')
  })

  it('fails closed when stored Markdown content is removed or tampered with', async () => {
    const directory = await createTemporaryDirectory('hoodmagic-managed-markdown-tamper-')
    const store = new ManagedMarkdownInputStore(directory)
    const descriptor = await store.put(new TextEncoder().encode('original'), 'source.md')
    const path = join(store.directory, `${descriptor.inputId}.md`)

    await writeFile(path, new TextEncoder().encode('changed!'))
    await expectCode(store.read(descriptor), 'managed_markdown_input_tampered')
    await unlink(path)
    await expectCode(store.read(descriptor), 'managed_markdown_input_missing')
  })
})
