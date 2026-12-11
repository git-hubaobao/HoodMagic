import { mkdtemp, readdir, realpath, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const readHandleOpened = vi.hoisted(() => ({
  handler: undefined as ((path: string) => Promise<void>) | undefined,
}))

vi.mock('node:fs/promises', async () => {
  const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
  const wrappedOpen: typeof actual.open = async (...args: Parameters<typeof actual.open>) => {
    const handle = await actual.open(...args)
    if (args[1] === 'r' && readHandleOpened.handler) await readHandleOpened.handler(String(args[0]))
    return handle
  }
  return { ...actual, open: wrappedOpen }
})

import {
  type ManagedImageInputDescriptor,
  ManagedImageInputStore,
  ManagedImageInputStoreError,
} from './ManagedImageInputStore'

let directory = ''
let auxiliaryDirectories: string[] = []
let store: ManagedImageInputStore

const png = (width = 3, height = 2, red = 10): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: red, g: 20, b: 30, alpha: 0.5 },
    },
  })
    .png()
    .toBuffer()

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hoodmagic-managed-image-input-'))
  auxiliaryDirectories = []
  readHandleOpened.handler = undefined
  store = new ManagedImageInputStore(directory)
})

afterEach(async () => {
  readHandleOpened.handler = undefined
  await rm(directory, { recursive: true, force: true })
  await Promise.all(auxiliaryDirectories.map((path) => rm(path, { recursive: true, force: true })))
})

const expectCode = async (promise: Promise<unknown>, code: ManagedImageInputStoreError['code']): Promise<void> => {
  const error = await promise.catch((value) => value as unknown)
  expect(error).toBeInstanceOf(ManagedImageInputStoreError)
  expect(error).toMatchObject({ code })
}

describe('ManagedImageInputStore', () => {
  it('atomically publishes and reopens a content-addressed validated image', async () => {
    const bytes = await png()
    const descriptor = await store.put(bytes, { expectedMimeType: 'image/png' })

    expect(descriptor).toMatchObject({
      inputId: expect.stringMatching(/^[a-f0-9]{64}$/u),
      contentHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      contentIdentity: expect.stringMatching(/^sha256:[a-f0-9]{64}$/u),
      mimeType: 'image/png',
      width: 3,
      height: 2,
      sizeBytes: bytes.byteLength,
    })
    expect(Object.isFrozen(descriptor)).toBe(true)
    await expect(store.read(descriptor)).resolves.toEqual(bytes)
    const reloaded = await new ManagedImageInputStore(directory).resolve(descriptor.contentHash)
    expect(reloaded).toEqual({
      descriptor,
      filePath: await realpath(join(store.directory, `${descriptor.inputId}.png`)),
      bytes,
    })
    expect((await readdir(store.directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('deduplicates concurrent identical writes without leaving temporary files', async () => {
    const bytes = await png(4, 4)
    const descriptors = await Promise.all(Array.from({ length: 8 }, () => store.put(bytes)))

    expect(new Set(descriptors.map((descriptor) => descriptor.inputId))).toHaveLength(1)
    expect(await readdir(store.directory)).toHaveLength(1)
    expect((await readdir(store.directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('reopens the deterministic compact PNG used by the authenticated image-editor smoke', async () => {
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWMQ0bD5D8IMMAYALyQF3TtNvNoAAAAASUVORK5CYII=',
      'base64',
    )
    const [first, second] = await Promise.all([store.put(bytes), store.put(bytes, { expectedMimeType: 'image/png' })])

    expect(first).toEqual(second)
    await expect(store.read(first)).resolves.toEqual(bytes)
  })

  it('rejects invalid bytes and a declared MIME mismatch without publishing residue', async () => {
    await expectCode(store.put(new Uint8Array([1, 2, 3])), 'managed_image_input_invalid')
    await expectCode(store.put(await png(), { expectedMimeType: 'image/jpeg' }), 'managed_image_input_invalid')
    await expect(readdir(store.directory)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails closed when an existing content-addressed file is corrupt', async () => {
    const bytes = await png()
    const descriptor = await store.put(bytes)
    const path = join(store.directory, `${descriptor.inputId}.png`)
    await writeFile(path, Buffer.from('corrupt'))

    await expectCode(store.put(bytes), 'managed_image_input_tampered')
    await expectCode(store.read(descriptor), 'managed_image_input_tampered')
    await expectCode(store.resolve(descriptor.contentHash), 'managed_image_input_tampered')
  })

  it('detects descriptor and on-disk tampering after publication', async () => {
    const descriptor = await store.put(await png())
    const changed = { ...descriptor, width: descriptor.width + 1 } satisfies ManagedImageInputDescriptor
    await expectCode(store.read(changed), 'managed_image_input_tampered')

    const path = join(store.directory, `${descriptor.inputId}.png`)
    await unlink(path)
    await expectCode(store.read(descriptor), 'managed_image_input_missing')
  })

  it('rejects invalid identifiers before resolving a path', async () => {
    const descriptor = await store.put(await png())
    await expectCode(
      store.read({ ...descriptor, inputId: '../outside', contentHash: '../outside' }),
      'managed_image_input_descriptor_identity_invalid',
    )
    await expectCode(store.resolve('../outside'), 'managed_image_input_invalid')
  })

  it('rejects unknown descriptor fields before opening a managed path', async () => {
    const descriptor = await store.put(await png())
    await expectCode(
      store.read({ ...descriptor, secret: 'must-not-be-accepted' } as ManagedImageInputDescriptor),
      'managed_image_input_descriptor_shape_invalid',
    )
  })

  it.each([
    {
      name: 'a mismatched content identity',
      patch: (descriptor: ManagedImageInputDescriptor) => ({ ...descriptor, contentHash: 'a'.repeat(64) }),
      code: 'managed_image_input_descriptor_identity_invalid' as const,
    },
    {
      name: 'invalid managed image metadata',
      patch: (descriptor: ManagedImageInputDescriptor) => ({ ...descriptor, width: 0 }),
      code: 'managed_image_input_descriptor_metadata_invalid' as const,
    },
  ])('classifies $name without opening a managed path', async ({ patch, code }) => {
    const descriptor = await store.put(await png())
    await expectCode(store.read(patch(descriptor) as ManagedImageInputDescriptor), code)
  })

  it('keeps reading from the verified handle when the directory entry is replaced after open', async () => {
    const bytes = await png(96, 96)
    const descriptor = await store.put(bytes)
    const targetPath = join(store.directory, `${descriptor.inputId}.png`)
    const replacementPath = join(store.directory, '.replacement.png')
    const originalPath = join(store.directory, '.opened-original.png')
    await writeFile(replacementPath, await png(96, 96, 200))
    let replacementSupported = true
    readHandleOpened.handler = async (openedPath) => {
      readHandleOpened.handler = undefined
      if (openedPath !== targetPath) return
      try {
        await rename(targetPath, originalPath)
        await rename(replacementPath, targetPath)
      } catch (error) {
        const code = (error as { code?: unknown }).code
        if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw error
        replacementSupported = false
      }
    }

    const result = await store.read(descriptor).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )
    if (replacementSupported) {
      expect(result).toMatchObject({
        error: expect.objectContaining({ code: 'managed_image_input_tampered' }),
      })
    } else {
      expect(result).toEqual({ value: bytes })
    }
  })

  it('rejects a managed directory symlink or junction that escapes the configured data directory', async () => {
    const redirectedDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-managed-image-input-escape-'))
    auxiliaryDirectories.push(redirectedDirectory)
    const generationPath = join(directory, 'generation-v2')
    try {
      await symlink(redirectedDirectory, generationPath, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS') return
      throw error
    }

    await expectCode(store.put(await png()), 'managed_image_input_tampered')
  })
})
