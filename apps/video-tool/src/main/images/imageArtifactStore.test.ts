import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { ImageArtifactStore, ImageArtifactStoreError } from './imageArtifactStore'

const ARTIFACT_ID = '11111111-1111-4111-8111-111111111111'
const OUTPUT_ID = '22222222-2222-4222-8222-222222222222'
const RETRY_ID = '33333333-3333-4333-8333-333333333333'
const TEMP_ID = '44444444-4444-4444-8444-444444444444'
const SECOND_ARTIFACT_ID = '55555555-5555-4555-8555-555555555555'
const SECOND_OUTPUT_ID = '66666666-6666-4666-8666-666666666666'

const createStore = async (overrides: ConstructorParameters<typeof ImageArtifactStore>[0] = {}) => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-artifacts-'))
  const ids = [ARTIFACT_ID, OUTPUT_ID]
  return {
    directory,
    store: new ImageArtifactStore({
      directory,
      createId: () => ids.shift() ?? RETRY_ID,
      now: () => '2026-07-17T00:00:00.000Z',
      ...overrides,
    }),
  }
}

describe('ImageArtifactStore', () => {
  let png: Buffer
  let jpeg: Buffer
  let webp: Buffer

  beforeAll(async () => {
    const source = sharp({
      create: { width: 640, height: 480, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    })
    ;[png, jpeg, webp] = await Promise.all([
      source.clone().png().toBuffer(),
      source.clone().jpeg().toBuffer(),
      source.clone().webp().toBuffer(),
    ])
  })

  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
  ] as const)('persists a fully decoded %s with trusted UUID identities', async (kind, mimeType) => {
    const bytes = { png, jpeg, webp }[kind]
    const { store } = await createStore()
    const artifact = await store.persist('task-1', 0, { b64Json: bytes.toString('base64') })

    expect(artifact).toMatchObject({
      id: ARTIFACT_ID,
      outputId: OUTPUT_ID,
      taskId: 'task-1',
      outputIndex: 0,
      mimeType,
      width: 640,
      height: 480,
      source: 'provider_base64',
      promotions: [],
    })
    expect(artifact.id).not.toBe(artifact.outputId)
    expect(artifact.contentIdentity).toBe(`sha256:${artifact.contentHash}`)
    expect(await readFile(artifact.filePath)).toEqual(bytes)
    expect(artifact.filePath).not.toContain('task-1')
  })

  it('preserves each output-specific revised prompt positionally without copying between outputs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-artifacts-prompts-'))
    const ids = [ARTIFACT_ID, OUTPUT_ID, SECOND_ARTIFACT_ID, SECOND_OUTPUT_ID]
    const store = new ImageArtifactStore({
      directory,
      createId: () => ids.shift() ?? TEMP_ID,
      now: () => '2026-07-17T00:00:00.000Z',
    })

    const first = await store.persist('task-1', 0, {
      b64Json: png.toString('base64'),
      revisedPrompt: 'first output prompt',
    })
    const second = await store.persist('task-1', 1, {
      b64Json: webp.toString('base64'),
      revisedPrompt: 'second output prompt',
    })

    expect(first).toMatchObject({ outputIndex: 0, revisedPrompt: 'first output prompt' })
    expect(second).toMatchObject({ outputIndex: 1, revisedPrompt: 'second output prompt' })
    expect(first.revisedPrompt).not.toBe(second.revisedPrompt)
  })

  it('rejects an oversized revised prompt before publishing or reserving any artifact', async () => {
    const { store, directory } = await createStore()

    await expect(
      store.persist('task-1', 0, {
        b64Json: png.toString('base64'),
        revisedPrompt: 'x'.repeat(32_769),
      }),
    ).rejects.toMatchObject({ code: 'image_revised_prompt_too_large' })

    expect(await readdir(directory)).toEqual([])
  })

  it('supports matching strict data URLs and bounded safe URL downloads', async () => {
    const first = await createStore()
    await expect(
      first.store.persist('task-1', 0, { b64Json: `data:image/png;base64,${png.toString('base64')}` }),
    ).resolves.toMatchObject({ mimeType: 'image/png' })

    const second = await createStore({ download: vi.fn(async () => ({ bytes: png, finalUrl: 'https://cdn/x' })) })
    await expect(second.store.persist('task-2', 0, { url: 'https://cdn/x' })).resolves.toMatchObject({
      source: 'provider_url',
    })
  })

  it('rejects ambiguous, non-canonical, fake-header, and MIME-mismatched inputs', async () => {
    const { store } = await createStore()
    await expect(store.persist('task-1', 0, {})).rejects.toMatchObject({ code: 'missing_image_source' })
    await expect(store.persist('task-1', 0, { url: 'https://cdn/x', b64Json: 'abc' })).rejects.toMatchObject({
      code: 'ambiguous_image_source',
    })
    await expect(store.persist('task-1', 0, { b64Json: '%%%not-base64' })).rejects.toMatchObject({
      code: 'invalid_image_base64',
    })
    await expect(store.persist('task-1', 0, { b64Json: `${png.toString('base64')}\n` })).rejects.toMatchObject({
      code: 'invalid_image_base64',
    })
    await expect(
      store.persist('task-1', 0, {
        b64Json: Buffer.from([0x89, 0x50, 0x4e, 0x47, ...new Uint8Array(20)]).toString('base64'),
      }),
    ).rejects.toMatchObject({ code: 'invalid_image_binary' })
    await expect(
      store.persist('task-1', 0, { b64Json: `data:image/jpeg;base64,${png.toString('base64')}` }),
    ).rejects.toMatchObject({ code: 'image_mime_mismatch' })
  })

  it('publishes without replacement and retries a colliding target UUID without changing existing bytes', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-artifacts-collision-'))
    const ids = [ARTIFACT_ID, OUTPUT_ID, RETRY_ID]
    const existingPath = join(directory, `${ARTIFACT_ID}.png`)
    await writeFile(existingPath, 'existing')
    const store = new ImageArtifactStore({ directory, createId: () => ids.shift() ?? TEMP_ID })

    const artifact = await store.persist('task-1', 0, { b64Json: png.toString('base64') })

    expect(artifact.id).toBe(RETRY_ID)
    expect(artifact.outputId).toBe(OUTPUT_ID)
    expect(await readFile(existingPath, 'utf8')).toBe('existing')
    expect(await readFile(artifact.filePath)).toEqual(png)
  })

  it('reserves artifact UUIDs across extensions and cleans the reservation after publication', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-artifacts-cross-extension-'))
    const ids = [ARTIFACT_ID, OUTPUT_ID, RETRY_ID]
    const existingPath = join(directory, `${ARTIFACT_ID}.jpg`)
    await writeFile(existingPath, 'existing-jpeg')
    const store = new ImageArtifactStore({ directory, createId: () => ids.shift() ?? TEMP_ID })

    const artifact = await store.persist('task-1', 0, { b64Json: png.toString('base64') })

    expect(artifact.id).toBe(RETRY_ID)
    expect(await readFile(existingPath, 'utf8')).toBe('existing-jpeg')
    expect((await readdir(directory)).filter((name) => name.endsWith('.reserve'))).toEqual([])
  })

  it('retries duplicate/invalid IDs only within a bounded UUID policy', async () => {
    const duplicateIds = [ARTIFACT_ID, ARTIFACT_ID, OUTPUT_ID]
    const duplicate = await createStore({ createId: () => duplicateIds.shift() ?? RETRY_ID })
    await expect(duplicate.store.persist('task-1', 0, { b64Json: png.toString('base64') })).resolves.toMatchObject({
      id: ARTIFACT_ID,
      outputId: OUTPUT_ID,
    })

    const invalid = await createStore({ createId: () => 'not-a-uuid' })
    await expect(invalid.store.persist('task-1', 0, { b64Json: png.toString('base64') })).rejects.toMatchObject({
      code: 'image_artifact_id_generation_failed',
    })
  })

  it('removes the partial temp file when exclusive publication fails', async () => {
    const { store, directory } = await createStore({
      linkFile: vi.fn(async () => {
        throw new Error('disk')
      }),
    })
    await expect(store.persist('task-1', 0, { b64Json: png.toString('base64') })).rejects.toBeInstanceOf(
      ImageArtifactStoreError,
    )
    expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([])
    expect((await readdir(directory)).filter((name) => name.endsWith('.reserve'))).toEqual([])
  })

  it('rebuilds persist filesystem failures without exposing paths or causes', async () => {
    const { store, directory } = await createStore({
      fileSystem: {
        mkdir: vi.fn(async () => {
          throw Object.assign(new Error(`EACCES: ${directory}`), { path: directory, cause: new Error('private') })
        }),
      },
    })

    const error = await store.persist('task-1', 0, { b64Json: png.toString('base64') }).catch((value) => value)
    expect(error).toMatchObject({ code: 'image_artifact_write_failed', message: 'image_artifact_write_failed' })
    expect(JSON.stringify(error)).not.toContain(directory)
    expect(Object.hasOwn(error as object, 'cause')).toBe(false)
  })

  it('rebuilds recovery filesystem failures without exposing paths or causes', async () => {
    const { store, directory } = await createStore({
      fileSystem: {
        readdir: vi.fn(async () => {
          throw Object.assign(new Error(`EACCES: ${directory}`), { path: directory, cause: new Error('private') })
        }),
      },
    })

    const error = await store.recover([]).catch((value) => value)
    expect(error).toMatchObject({ code: 'image_artifact_recovery_failed', message: 'image_artifact_recovery_failed' })
    expect(JSON.stringify(error)).not.toContain(directory)
    expect(Object.hasOwn(error as object, 'cause')).toBe(false)
  })

  it('recovery removes only strict owned stale temp/orphan names and skips directories', async () => {
    const { store, directory } = await createStore({ nowMs: () => Date.now() + 10 * 60 * 60 * 1000 })
    const ownedTemp = `.hoodmagic-image.123.${TEMP_ID}.tmp`
    const ownedReservation = `.hoodmagic-image.${OUTPUT_ID}.reserve`
    const orphan = `${RETRY_ID}.png`
    await writeFile(join(directory, ownedTemp), 'partial')
    await writeFile(join(directory, ownedReservation), 'reserved')
    await writeFile(join(directory, '.hoodmagic-image.not-a-uuid.reserve'), 'keep')
    await writeFile(join(directory, '.hoodmagic-image.crashed.tmp'), 'keep')
    await writeFile(join(directory, '11111111-1111-1111-1111-111111111111.png'), 'keep-invalid-uuid')
    await writeFile(join(directory, orphan), 'orphan')
    await mkdir(join(directory, `.hoodmagic-image.123.${ARTIFACT_ID}.tmp`))

    const report = await store.recover([])

    expect(report.removedTemporaryFiles).toEqual([ownedTemp, ownedReservation])
    expect(report.removedOrphans).toEqual([orphan])
    expect(await readdir(directory)).toEqual(
      expect.arrayContaining([
        '.hoodmagic-image.crashed.tmp',
        '.hoodmagic-image.not-a-uuid.reserve',
        '11111111-1111-1111-1111-111111111111.png',
        `.hoodmagic-image.123.${ARTIFACT_ID}.tmp`,
      ]),
    )
  })
})
