import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { atomicPublishFileIfAbsent, atomicWriteJson } from '../persistence/atomicJson'
import { ImageReferenceStagingService, type ImageReferenceStagingServiceError } from './imageReferenceStagingService'

const IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
  '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555',
  '66666666-6666-4666-8666-666666666666',
  '77777777-7777-4777-8777-777777777777',
  '88888888-8888-4888-8888-888888888888',
] as const
const ARTIFACT_ID = '99999999-9999-4999-8999-999999999999'

let png: Buffer
let jpeg: Buffer
let webp: Buffer

beforeAll(async () => {
  const source = sharp({
    create: { width: 3, height: 2, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
  })
  ;[png, jpeg, webp] = await Promise.all([
    source.clone().png().toBuffer(),
    source.clone().jpeg().toBuffer(),
    source.clone().webp().toBuffer(),
  ])
})

const queuedTask = (id: string): ImageTask => ({
  id,
  type: 'image_edit',
  status: 'queued',
  request: {
    providerProfileId: 'provider-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'opaque-model',
    configurationFingerprint: 'fingerprint',
    prompt: 'prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
})

const createHarness = async (overrides: Record<string, unknown> = {}) => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-staging-'))
  const ids = [...IDS]
  let now = Date.parse('2026-07-17T00:00:00.000Z')
  let tasks: ImageTask[] = []
  const service = new ImageReferenceStagingService({
    directory,
    createId: () => ids.shift() ?? IDS[IDS.length - 1]!,
    now: () => now,
    readTasks: async () => tasks,
    ...overrides,
  })
  return {
    directory,
    service,
    setNow(value: number) {
      now = value
    },
    setTasks(value: ImageTask[]) {
      tasks = value
    },
  }
}

const indexContents = async (directory: string) =>
  JSON.parse(await readFile(join(directory, 'image-reference-index.json'), 'utf8')) as {
    entries: Record<string, { leaseTaskId?: string; fileName: string }>
  }

describe('ImageReferenceStagingService staging', () => {
  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
  ] as const)('copies fully decoded %s bytes under an RFC UUID and returns a pathless DTO', async (kind, mimeType) => {
    const bytes = { png, jpeg, webp }[kind]
    const { directory, service } = await createHarness()
    const staged = await service.stageBytes({ name: `chosen-${kind}`, mimeType, bytes })
    const serialized = JSON.stringify(staged)

    expect(staged).toEqual({
      source: 'staged_file',
      referenceId: IDS[0],
      name: `chosen-${kind}`,
      mimeType,
      size: bytes.byteLength,
      width: 3,
      height: 2,
      expiresAt: '2026-07-17T00:30:00.000Z',
      previewUrl: `hoodmagic-image://staged-reference/${IDS[0]}`,
    })
    expect(serialized).not.toContain(directory)
    expect(serialized).not.toContain('filePath')
    expect(serialized).not.toContain('bytes')
    expect(await readFile(join(directory, `${IDS[0]}.${kind === 'jpeg' ? 'jpg' : kind}`))).toEqual(bytes)
  })

  it('rejects forged MIME, corrupt/truncated inputs, byte limits, and decoded pixel limits without partial files', async () => {
    const { directory, service } = await createHarness()
    await expect(service.stageBytes({ name: 'forged.jpg', mimeType: 'image/jpeg', bytes: png })).rejects.toMatchObject({
      code: 'image_mime_mismatch',
    })
    await expect(
      service.stageBytes({ name: 'truncated.png', mimeType: 'image/png', bytes: png.subarray(0, 20) }),
    ).rejects.toMatchObject({ code: 'invalid_image_binary' })
    await expect(
      service.stageBytes({
        name: 'too-large.png',
        mimeType: 'image/png',
        bytes: new Uint8Array(52_428_801),
      }),
    ).rejects.toMatchObject({ code: 'image_too_large' })
    const tooManyPixels = await sharp({
      create: { width: 5000, height: 4001, channels: 3, background: '#000000' },
    })
      .png()
      .toBuffer()
    await expect(
      service.stageBytes({ name: 'pixels.png', mimeType: 'image/png', bytes: tooManyPixels }),
    ).rejects.toMatchObject({ code: 'image_pixel_limit_exceeded' })

    expect(await readdir(directory).catch(() => [])).toEqual([])
  })

  it('stages exactly 20 million decoded pixels with authoritative dimensions and unchanged bytes', async () => {
    const bytes = await sharp({
      create: { width: 5000, height: 4000, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer()
    const { directory, service } = await createHarness()

    const staged = await service.stageBytes({ name: 'pixel-boundary.png', mimeType: 'image/png', bytes })

    expect(staged).toMatchObject({ width: 5000, height: 4000, size: bytes.byteLength })
    expect(await readFile(join(directory, `${staged.referenceId}.png`))).toEqual(bytes)
    expect(Object.keys((await indexContents(directory)).entries)).toEqual([staged.referenceId])
  })

  it('stages selected regular paths and reads artifacts only through the authoritative owned boundary', async () => {
    const sourceDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-staging-source-'))
    const selectedPath = join(sourceDirectory, 'selected.webp')
    const symlinkPath = join(sourceDirectory, 'selected-link.webp')
    await writeFile(selectedPath, webp)

    const artifactPath = join(sourceDirectory, `${ARTIFACT_ID}.png`)
    await writeFile(artifactPath, png)
    const canonicalArtifact: ImageArtifact = {
      id: ARTIFACT_ID,
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath: artifactPath,
      fileUrl: 'file:///private/provider-url',
      mimeType: 'image/png',
      width: 3,
      height: 2,
      sizeBytes: png.byteLength,
      source: 'provider_url',
      contentHash: createHash('sha256').update(png).digest('hex'),
      contentIdentity: 'sha256:artifact',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    }
    const callerArtifact = {
      ...canonicalArtifact,
      filePath: 'C:\\forged-renderer-path\\secret.png',
      fileUrl: 'file:///forged-renderer-path/secret.png',
      contentHash: 'forged-caller-hash',
    }
    const lookupArtifact = vi.fn(async () => canonicalArtifact)
    const readArtifact = vi.fn(async (artifact: ImageArtifact) => readFile(artifact.filePath))
    const { directory, service } = await createHarness({
      artifactDirectory: sourceDirectory,
      lookupArtifact,
      readArtifact,
      fileSystem: {
        lstat: async (path: string) =>
          path === symlinkPath ? ({ isFile: () => true, isSymbolicLink: () => true } as Stats) : lstat(path),
      },
    })

    const [selected] = await service.stagePaths([selectedPath])
    const stagedArtifact = await service.stageArtifact(callerArtifact)
    const ownedArtifactBytes = await service.readOwnedArtifact(callerArtifact)
    expect(selected).toMatchObject({ name: 'selected.webp', mimeType: 'image/webp' })
    expect(stagedArtifact).toMatchObject({ source: 'staged_file', mimeType: 'image/png' })
    expect(Buffer.from(ownedArtifactBytes)).toEqual(png)
    expect(JSON.stringify([selected, stagedArtifact])).not.toContain(artifactPath)
    expect(await readFile(join(directory, `${stagedArtifact.referenceId}.png`))).toEqual(png)
    expect(lookupArtifact).toHaveBeenCalledWith(ARTIFACT_ID)
    expect(readArtifact).toHaveBeenCalledWith(canonicalArtifact)
    await expect(service.stagePaths([sourceDirectory])).rejects.toMatchObject({ code: 'image_reference_path_invalid' })
    await expect(service.stagePaths([symlinkPath])).rejects.toMatchObject({ code: 'image_reference_path_invalid' })
  })

  it('fails artifact staging closed without authority and rejects unowned/mismatched artifacts before reading', async () => {
    const artifactDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-artifact-authority-'))
    const ownedPath = join(artifactDirectory, `${ARTIFACT_ID}.png`)
    await writeFile(ownedPath, png)
    const canonicalArtifact: ImageArtifact = {
      id: ARTIFACT_ID,
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      filePath: ownedPath,
      fileUrl: 'file:///private/artifact.png',
      mimeType: 'image/png',
      width: 3,
      height: 2,
      sizeBytes: png.byteLength,
      source: 'provider_base64',
      contentHash: createHash('sha256').update(png).digest('hex'),
      contentIdentity: 'sha256:artifact',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    }

    const withoutAuthority = await createHarness()
    await expect(withoutAuthority.service.stageArtifact(canonicalArtifact)).rejects.toMatchObject({
      code: 'image_artifact_invalid',
    })

    const cases: Array<{
      name: string
      canonical?: ImageArtifact | undefined
      lstat?: (path: string) => Promise<Stats>
    }> = [
      { name: 'missing lookup', canonical: undefined },
      { name: 'mismatched identity', canonical: { ...canonicalArtifact, id: IDS[0] } },
      {
        name: 'unowned filename',
        canonical: { ...canonicalArtifact, filePath: join(artifactDirectory, 'artifact.png') },
      },
      {
        name: 'root escape',
        canonical: { ...canonicalArtifact, filePath: join(artifactDirectory, '..', `${ARTIFACT_ID}.png`) },
      },
      {
        name: 'directory',
        canonical: canonicalArtifact,
        lstat: async () => ({ isFile: () => false, isSymbolicLink: () => false }) as Stats,
      },
      {
        name: 'symlink',
        canonical: canonicalArtifact,
        lstat: async () => ({ isFile: () => true, isSymbolicLink: () => true }) as Stats,
      },
    ]

    for (const testCase of cases) {
      const readArtifact = vi.fn(async () => png)
      const harness = await createHarness({
        artifactDirectory,
        lookupArtifact: vi.fn(async () => testCase.canonical),
        readArtifact,
        ...(testCase.lstat ? { fileSystem: { lstat: testCase.lstat } } : {}),
      })
      await expect(harness.service.stageArtifact(canonicalArtifact), testCase.name).rejects.toMatchObject({
        code: 'image_artifact_invalid',
      })
      expect(readArtifact, testCase.name).not.toHaveBeenCalled()
    }

    const tamperedReader = vi.fn(async () => jpeg)
    const tampered = await createHarness({
      artifactDirectory,
      lookupArtifact: vi.fn(async () => canonicalArtifact),
      readArtifact: tamperedReader,
    })
    await expect(tampered.service.stageArtifact(canonicalArtifact)).rejects.toMatchObject({
      code: 'image_artifact_invalid',
    })
    expect(tamperedReader).toHaveBeenCalledWith(canonicalArtifact)
  })

  it('stages canonical artifacts from an explicitly authorized local-asset directory only', async () => {
    const generatedDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-generated-authority-'))
    const localAssetDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-local-asset-authority-'))
    const untrustedDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-untrusted-authority-'))
    const localId = IDS[0]
    const untrustedId = IDS[1]
    const localPath = join(localAssetDirectory, `${localId}.png`)
    const untrustedPath = join(untrustedDirectory, `${untrustedId}.png`)
    await writeFile(localPath, png)
    await writeFile(untrustedPath, png)
    const createArtifact = (id: string, filePath: string): ImageArtifact => ({
      id,
      taskId: `local-asset:${id}`,
      outputId: `local-asset:${id}`,
      outputIndex: 0,
      filePath,
      fileUrl: `hoodmagic-image://artifact/${id}`,
      mimeType: 'image/png',
      width: 3,
      height: 2,
      sizeBytes: png.byteLength,
      source: 'provider_base64',
      contentHash: createHash('sha256').update(png).digest('hex'),
      contentIdentity: `sha256:${id}`,
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    })
    const localArtifact = createArtifact(localId, localPath)
    const untrustedArtifact = createArtifact(untrustedId, untrustedPath)
    const artifacts = new Map([
      [localArtifact.id, localArtifact],
      [untrustedArtifact.id, untrustedArtifact],
    ])
    const readArtifact = vi.fn(async (artifact: ImageArtifact) => readFile(artifact.filePath))
    const { service } = await createHarness({
      artifactDirectory: generatedDirectory,
      additionalArtifactDirectories: [localAssetDirectory],
      lookupArtifact: vi.fn(async (artifactId: string) => artifacts.get(artifactId)),
      readArtifact,
    })

    await expect(service.stageArtifact(localArtifact)).resolves.toMatchObject({
      source: 'staged_file',
      mimeType: 'image/png',
    })
    await expect(service.stageArtifact(untrustedArtifact)).rejects.toMatchObject({ code: 'image_artifact_invalid' })
    expect(readArtifact).toHaveBeenCalledExactlyOnceWith(localArtifact)
  })

  it('stages a path batch atomically when a later validation or publication fails', async () => {
    const sourceDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-staging-batch-'))
    const firstPath = join(sourceDirectory, 'first.png')
    const secondPath = join(sourceDirectory, 'second.webp')
    const invalidPath = join(sourceDirectory, 'invalid.png')
    await writeFile(firstPath, png)
    await writeFile(secondPath, webp)
    await writeFile(invalidPath, png.subarray(0, 20))

    const validationHarness = await createHarness()
    await expect(validationHarness.service.stagePaths([firstPath, invalidPath])).rejects.toMatchObject({
      code: 'invalid_image_binary',
    })
    expect(await readdir(validationHarness.directory)).toEqual([])

    const publishFile = vi.fn(async (path: string, bytes: Uint8Array) => {
      if (path.endsWith(`${IDS[1]}.webp`)) throw new Error('second publication failed')
      return atomicPublishFileIfAbsent(path, bytes)
    })
    const publicationHarness = await createHarness({ publishFile })
    await expect(publicationHarness.service.stagePaths([firstPath, secondPath])).rejects.toMatchObject({
      code: 'image_reference_publish_failed',
    })
    expect(await readdir(publicationHarness.directory)).toEqual([])
  })

  it('publishes one validated path batch with one atomic index commit', async () => {
    const sourceDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-staging-batch-commit-'))
    const firstPath = join(sourceDirectory, 'first.png')
    const secondPath = join(sourceDirectory, 'second.webp')
    await writeFile(firstPath, png)
    await writeFile(secondPath, webp)
    const writeIndex = vi.fn(atomicWriteJson)
    const harness = await createHarness({ writeIndex })

    await expect(harness.service.stagePaths([firstPath, secondPath])).resolves.toHaveLength(2)

    expect(writeIndex).toHaveBeenCalledTimes(1)
  })

  it('rolls back only the operation file when an atomic index commit fails', async () => {
    let commits = 0
    const writeIndex = vi.fn(async (path: string, value: unknown) => {
      commits += 1
      if (commits === 2) throw new Error('disk C:\\private')
      await atomicWriteJson(path, value)
    })
    const { directory, service } = await createHarness({ writeIndex })
    const retained = await service.stageBytes({ name: 'retained.png', mimeType: 'image/png', bytes: png })
    const error = await service
      .stageBytes({ name: 'rolled-back.webp', mimeType: 'image/webp', bytes: webp })
      .catch((value) => value as ImageReferenceStagingServiceError)

    expect(error).toMatchObject({ code: 'image_reference_index_write_failed' })
    expect(JSON.stringify(error)).not.toContain('private')
    expect(Object.keys((await indexContents(directory)).entries)).toEqual([retained.referenceId])
    expect((await readdir(directory)).sort()).toEqual(
      ['image-reference-index.json', `${retained.referenceId}.png`].sort(),
    )
  })

  it('treats an owned UUID filename in another image extension as a bounded ID collision', async () => {
    const { directory, service } = await createHarness()
    const existingPath = join(directory, `${IDS[0]}.jpg`)
    await writeFile(existingPath, jpeg)

    const staged = await service.stageBytes({ name: 'reference.png', mimeType: 'image/png', bytes: png })

    expect(staged.referenceId).toBe(IDS[1])
    expect(await readFile(existingPath)).toEqual(jpeg)
    expect(await readFile(join(directory, `${IDS[1]}.png`))).toEqual(png)
  })
})

describe('ImageReferenceStagingService leases and recovery', () => {
  it('acquires atomically in request order, rejects duplicates/unknown IDs, and detects tampering', async () => {
    const { directory, service } = await createHarness()
    const first = await service.stageBytes({ name: 'first.png', mimeType: 'image/png', bytes: png })
    const second = await service.stageBytes({ name: 'second.webp', mimeType: 'image/webp', bytes: webp })

    await expect(service.acquire([first.referenceId, 'unknown'], 'task-1')).rejects.toMatchObject({
      code: 'image_reference_unknown',
    })
    expect((await indexContents(directory)).entries[first.referenceId]?.leaseTaskId).toBeUndefined()
    await expect(service.acquire([first.referenceId, first.referenceId], 'task-1')).rejects.toMatchObject({
      code: 'image_reference_duplicate',
    })

    const acquired = await service.acquire([second.referenceId, first.referenceId], 'task-1')
    expect(acquired.map((item) => item.referenceId)).toEqual([second.referenceId, first.referenceId])
    expect(acquired[0]?.filePath).toBe(join(directory, `${second.referenceId}.webp`))
    expect(acquired[0]).not.toHaveProperty('dataUrl')

    await writeFile(join(directory, `${first.referenceId}.png`), jpeg)
    await expect(service.acquire([first.referenceId], 'task-1')).rejects.toMatchObject({
      code: 'image_reference_tampered',
    })
  })

  it('supports same-task idempotence, rejects cross-task leases, and releases only owned entries', async () => {
    const { directory, service } = await createHarness()
    const first = await service.stageBytes({ name: 'first.png', mimeType: 'image/png', bytes: png })
    const second = await service.stageBytes({ name: 'second.png', mimeType: 'image/png', bytes: png })
    await service.acquire([first.referenceId], 'task-1')
    await expect(service.acquire([first.referenceId], 'task-1')).resolves.toHaveLength(1)
    await expect(service.acquire([first.referenceId], 'task-2')).rejects.toMatchObject({
      code: 'image_reference_leased',
    })
    await expect(service.release([first.referenceId])).rejects.toMatchObject({ code: 'image_reference_leased' })

    await service.release([second.referenceId, 'missing'])
    expect(await lstat(join(directory, `${second.referenceId}.png`)).catch(() => undefined)).toBeUndefined()
    await service.releaseTask('task-1')
    await expect(service.releaseTask('task-1')).resolves.toBeUndefined()
    expect((await indexContents(directory)).entries).toEqual({})
  })

  it('recovers queued live leases while removing expired, terminal, tampered, and unindexed owned files', async () => {
    const harness = await createHarness()
    const queued = await harness.service.stageBytes({ name: 'queued.png', mimeType: 'image/png', bytes: png })
    const terminal = await harness.service.stageBytes({ name: 'terminal.png', mimeType: 'image/png', bytes: png })
    const expired = await harness.service.stageBytes({ name: 'expired.webp', mimeType: 'image/webp', bytes: webp })
    await harness.service.acquire([queued.referenceId], 'queued-task')
    await harness.service.acquire([terminal.referenceId], 'terminal-task')
    harness.setTasks([queuedTask('queued-task'), { ...queuedTask('terminal-task'), status: 'succeeded' }])
    harness.setNow(Date.parse('2026-07-17T01:00:00.000Z'))
    await expect(harness.service.acquire([expired.referenceId], 'late-task')).rejects.toMatchObject({
      code: 'image_reference_expired',
    })

    const unindexed = `${IDS[6]}.png`
    const ownedTemp = `.${IDS[7]}.png.123.${IDS[6]}.tmp`
    const indexTemp = `.image-reference-index.json.123.${IDS[7]}.tmp`
    const ownedReservation = `.image-reference.${IDS[7]}.reserve`
    const reservationTemp = `..image-reference.${IDS[7]}.reserve.123.${IDS[6]}.tmp`
    const nearMisses = [
      `${IDS[6]}Xpng`,
      `${IDS[6]}-png`,
      `${IDS[6]}.png.extra`,
      '------------------------------------.png',
      `X${IDS[7]}XpngXdddX${IDS[6]}Xtmp`,
      `.image-reference-indexXjsonXdddX${IDS[7]}Xtmp`,
      `.image-referenceX${IDS[7]}Xreserve`,
      `..image-referenceX${IDS[7]}XreserveXdddX${IDS[6]}Xtmp`,
    ]
    await writeFile(join(harness.directory, unindexed), png)
    await writeFile(join(harness.directory, ownedTemp), png)
    await writeFile(join(harness.directory, indexTemp), '{}')
    await writeFile(join(harness.directory, ownedReservation), '')
    await writeFile(join(harness.directory, reservationTemp), '')
    for (const nearMiss of nearMisses) await writeFile(join(harness.directory, nearMiss), 'keep')
    await writeFile(join(harness.directory, 'unknown-user-file.txt'), 'keep')
    await mkdir(join(harness.directory, `${IDS[5]}.png`))

    await harness.service.recover()

    const index = await indexContents(harness.directory)
    expect(Object.keys(index.entries)).toEqual([queued.referenceId])
    expect(index.entries[queued.referenceId]?.leaseTaskId).toBe('queued-task')
    const recoveredNames = await readdir(harness.directory)
    expect(recoveredNames).toEqual(
      expect.arrayContaining([
        'image-reference-index.json',
        `${queued.referenceId}.png`,
        'unknown-user-file.txt',
        `${IDS[5]}.png`,
        ...nearMisses,
      ]),
    )
    for (const removedName of [
      `${terminal.referenceId}.png`,
      `${expired.referenceId}.webp`,
      unindexed,
      ownedTemp,
      indexTemp,
      ownedReservation,
      reservationTemp,
    ])
      expect(recoveredNames).not.toContain(removedName)
  })

  it('rejects an indexed owned-file symlink on acquire and recovery without reading through it', async () => {
    let reportOwnedSymlink = false
    const ownedRead = vi.fn(async (path: string) => readFile(path))
    const harness = await createHarness({
      fileSystem: {
        lstat: async (path: string) =>
          reportOwnedSymlink && path.endsWith('.png')
            ? ({ isFile: () => true, isSymbolicLink: () => true } as Stats)
            : lstat(path),
        readFile: async (path: string) => (path.endsWith('.png') ? ownedRead(path) : readFile(path)),
      },
    })
    const staged = await harness.service.stageBytes({ name: 'owned.png', mimeType: 'image/png', bytes: png })
    ownedRead.mockClear()
    reportOwnedSymlink = true

    await expect(harness.service.acquire([staged.referenceId], 'task-1')).rejects.toMatchObject({
      code: 'image_reference_tampered',
    })
    expect(ownedRead).not.toHaveBeenCalled()

    await harness.service.recover()
    expect(ownedRead).not.toHaveBeenCalled()
    expect((await indexContents(harness.directory)).entries).toEqual({})
    expect(await readdir(harness.directory)).toEqual(['image-reference-index.json'])
  })

  it('rejects an indexed filename escape and never touches the outside near-miss file', async () => {
    const harness = await createHarness()
    const staged = await harness.service.stageBytes({ name: 'owned.png', mimeType: 'image/png', bytes: png })
    const outsidePath = join(harness.directory, '..', `${staged.referenceId}.png`)
    await writeFile(outsidePath, png)
    const indexPath = join(harness.directory, 'image-reference-index.json')
    const forgedIndex = JSON.parse(await readFile(indexPath, 'utf8')) as {
      entries: Record<string, { fileName: string }>
    }
    forgedIndex.entries[staged.referenceId]!.fileName = join('..', `${staged.referenceId}.png`)
    await atomicWriteJson(indexPath, forgedIndex)

    await expect(harness.service.acquire([staged.referenceId], 'task-1')).rejects.toMatchObject({
      code: 'image_reference_index_read_failed',
    })
    expect(await readFile(outsidePath)).toEqual(png)
  })

  it('never follows a symlinked atomic index during recovery', async () => {
    const readIndexFile = vi.fn(async () => {
      throw new Error('index symlink was followed')
    })
    const harness = await createHarness({
      fileSystem: {
        lstat: async (path: string) =>
          path.endsWith('image-reference-index.json')
            ? ({ isFile: () => true, isSymbolicLink: () => true } as Stats)
            : lstat(path),
        readFile: readIndexFile,
      },
    })

    await harness.service.recover()

    expect(readIndexFile).not.toHaveBeenCalled()
    expect(JSON.parse(await readFile(join(harness.directory, 'image-reference-index.json'), 'utf8'))).toEqual({
      version: 1,
      entries: {},
    })
  })
})
