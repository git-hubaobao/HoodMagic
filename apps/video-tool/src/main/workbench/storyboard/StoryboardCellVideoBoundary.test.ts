import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { createPublicAdmissionFixture } from '../../media/ProviderPublicAdmissionFixture'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import type { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoArtifactMaterializer, type MaterializedVideoArtifactFile } from '../../features/generation/video/VideoArtifactMaterializer'
import type { CanonicalVideoGenerationReference } from '../../features/generation/video/VideoGenerationReferences'
import { uploadManagedMedia } from '../../videos/videoOperationSourceTransport'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { createStoryboardCellVideoReferenceTransport } from './StoryboardCellVideoReferenceTransport'
import type { StoryboardPreparedInvocation } from './StoryboardCellGenerationService'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'
import type { StoryboardGenerationRecord } from './StoryboardStoreContracts'
import { storyboardVideoBindingIdentity } from './StoryboardVideoBindingIdentity'

vi.mock('../../videos/videoOperationSourceTransport', async importOriginal => {
  const original = await importOriginal<typeof import('../../videos/videoOperationSourceTransport')>()
  return { ...original, uploadManagedMedia: vi.fn() }
})

const target = { bookId: 'isolated-boundary-book', rowId: 'row', columnId: 'video', cellId: 'cell' }
const now = '2026-10-17T00:00:00.000Z'
const inputHash = 'a'.repeat(64)
type CellReference = Extract<CanonicalVideoGenerationReference, { kind: 'storyboard_cell_content' }>
const reference: CellReference = { kind: 'storyboard_cell_content', origin: 'storyboard', ...target,
  contentId: inputHash + '.png', contentIdentity: 'sha256:' + inputHash, contentHash: inputHash,
  mediaKind: 'image', sizeBytes: 1234, role: 'first_frame', order: 0 }
const transported = { url: 'https://isolated.invalid/verified-original.png', contentHash: inputHash,
  facts: { mimeType: 'image/png', sizeBytes: reference.sizeBytes, width: 640, height: 640 } }

// Locally generated fixture only: 2 seconds, 640 x 640, 24 fps, solid colour H.264; no external input.
// ffmpeg -f lavfi -i color=c=0x446688:s=640x640:r=24:d=2 -an -c:v libx264 -pix_fmt yuv420p -movflags +faststart -map_metadata -1 fixture.mp4
// Kept inline so Windows tests require neither a supplier nor a local ffmpeg executable.
const syntheticVideoBase64 = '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'

let directory: string
let admission: Awaited<ReturnType<typeof createPublicAdmissionFixture>>
let binding: MainOnlyResolvedProviderRuntimeBinding
let db: SqliteGenerationRepository
let managed: ManagedContentStore
let nativeVideo: VideoArtifactMaterializer
let artifactSequence = 0
const download = vi.fn(async (): Promise<never> => { throw new Error('This test must not download provider media.') })

beforeAll(async () => {
  const output = resolve(process.cwd(), '../../output/storyboard-ui-implementation-20261017/video-boundaries')
  await mkdir(output, { recursive: true })
  directory = await mkdtemp(join(output, 'isolated-'))
  admission = await createPublicAdmissionFixture(join(directory, 'admission'), [])
  const { registryFingerprint } = await admission.facade.listProviderDefinitions()
  const installation = await admission.facade.upsertProviderInstallation({ registryFingerprint,
    providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video',
    url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-isolated-storyboard-boundary-only' })
  const model = await admission.facade.addManagedModel({ registryFingerprint, providerInstallationId: installation.id,
    upstreamModel: 'doubao-seedance-2-5-260628' })
  expect(model.runtimeReadiness).toBe('ready')
  binding = await admission.configuration.resolveRuntimeBinding(model.id, 'video')
  db = new SqliteGenerationRepository(join(directory, 'materialization.sqlite'))
  managed = new ManagedContentStore(directory, db)
  nativeVideo = new VideoArtifactMaterializer({ directory: join(directory, 'native-videos'), resultStore: { persist: download } })
}, 30000)

beforeEach(() => {
  vi.mocked(uploadManagedMedia).mockReset().mockResolvedValue(structuredClone(transported))
})

afterAll(async () => {
  try {
    expect(download).not.toHaveBeenCalled()
    if (admission) {
      expect(admission.forbidden).not.toHaveBeenCalled()
      expect(admission.providerFetch).not.toHaveBeenCalled()
      expect(admission.catalogRequests).toEqual([])
    }
  } finally {
    if (db) await db.close()
    if (admission) await admission.close()
  }
})

function commandFor(references: readonly CellReference[] = [reference], suffix = ''): StartGenerationCommand {
  return { type: 'start_generation', commandId: 'cell-command' + suffix, workflowId: 'isolated-storyboard-scope', nodeId: target.cellId,
    mediaKind: 'video', owner: { kind: 'storyboard', ...target }, submittedBy: 'user', expectedNodeRevision: 3,
    inputSnapshot: { prompt: 'An isolated fictional set.', references: references.map(item => ({ ...item })) },
    configurationSnapshot: { modelConfigId: binding.modelConfigId, modelId: binding.upstreamModel,
      providerId: binding.providerProfileId, generationMode: references.length ? 'first_frame' : 'text_only',
      resolution: '720p', ratio: '16:9', duration: 5 } }
}

function accepted(command: StartGenerationCommand, suffix = ''): GenerationRun {
  return createAcceptedGenerationRun(command, 0, { clock: { now: () => now }, ids: { nextId: () => 'cell-run' + suffix } })
}

/** Isolated durable-record boundary, real domain run and model binding; the upload boundary is observable and inert. */
function referenceFixture() {
  const command = commandFor(), run = accepted(command)
  const prepared: StoryboardPreparedInvocation = { mediaKind: 'video', inputSnapshot: structuredClone(command.inputSnapshot),
    configurationSnapshot: structuredClone(command.configurationSnapshot), contentIds: [reference.contentId], contextToken: 'accepted-context',
    dependencyGuard: { cells: [{ cellId: target.cellId, expectedValueRevision: 4, expectedDraftRevision: 3 }] }, diagnostics: [],
    videoBindingIdentity: storyboardVideoBindingIdentity(binding) }
  const record: StoryboardGenerationRecord = { executionScopeId: run.workflowId, frozenInput: prepared,
    dependencyGuard: prepared.dependencyGuard, view: { commandId: run.commandId, target, runId: run.id, state: 'queued', versionIds: [] } }
  const state: { run: GenerationRun | undefined; record: StoryboardGenerationRecord | undefined } = { run, record }
  const workbench = vi.fn(async (call: { type: string; input: { commandId?: string; target?: unknown } }) => {
    if (call.type !== 'getStoryboardGenerationRecord') throw new Error('Unexpected boundary read or write: ' + call.type)
    if (call.input.commandId !== state.record?.view.commandId ||
      canonicalWorkbenchJson(call.input.target) !== canonicalWorkbenchJson(state.record?.view.target)) return undefined
    return structuredClone(state.record)
  })
  const store = { workbench } as unknown as WorkbenchStorePort
  const original = { content: { id: reference.contentId, sha256: inputHash, contentKind: 'image', sizeBytes: reference.sizeBytes },
    filePath: join(directory, 'boundary-original.png') }
  const resolveOriginal = vi.fn(async () => structuredClone(original))
  const initialize = vi.fn(async () => {})
  const library = { initialize, managed: { resolve: resolveOriginal } } as unknown as WorkbenchLibraryService
  const uploadFile = vi.fn(async (): Promise<never> => { throw new Error('A boundary test must not upload.') })
  const storage = { uploadFile }, readData = vi.fn(async () => ({} as VideoToolData))
  // Deliberately return the supplied fixture value: the transport itself must reject a mismatched run ID.
  const getRun = vi.fn(async (_runId: string) => state.run)
  const resolveVideoBinding = vi.fn(async (_modelConfigId: string) => structuredClone(binding))
  const transport = createStoryboardCellVideoReferenceTransport({ store, library, storage, readData, getRun, resolveVideoBinding })
  const input = { workflowId: run.workflowId, runId: run.id, modelConfigId: binding.modelConfigId, reference: structuredClone(reference) }
  return { state, command, prepared, original, store, workbench, getRun, initialize, resolveOriginal, resolveVideoBinding, transport, input, uploadFile,
    guard: new StoryboardGenerationOwnerGuard(store, resolveVideoBinding) }
}

describe('storyboard video execution original boundaries (mock transport, no supplier)', () => {
  it('authorizes only the accepted Main run and its complete frozen reference', async () => {
    const f = referenceFixture()
    await expect(f.guard.validateCommand(f.command)).resolves.toBeUndefined()
    await expect(f.guard.validateRun(f.state.run!)).resolves.toEqual({ ok: true })
    const result = await f.transport(f.input)
    expect(result).toEqual({ kind: 'storyboard_cell_content', origin: 'storyboard', ...target, contentId: reference.contentId,
      runId: f.state.run!.id, commandId: f.command.commandId, workflowId: f.command.workflowId, contentIdentity: reference.contentIdentity,
      contentHash: inputHash, mediaKind: 'image', sizeBytes: reference.sizeBytes, mediaFacts: transported.facts,
      availability: 'available', url: transported.url })
    expect(f.getRun).toHaveBeenCalledWith(f.input.runId)
    expect(f.initialize).toHaveBeenCalledOnce()
    expect(f.initialize.mock.invocationCallOrder[0]).toBeLessThan(f.resolveOriginal.mock.invocationCallOrder[0]!)
    expect(f.resolveOriginal).toHaveBeenCalledWith(reference.contentId)
    expect(uploadManagedMedia).toHaveBeenCalledOnce()
    expect(f.uploadFile).not.toHaveBeenCalled()
    expect(JSON.stringify(f.prepared)).not.toMatch(/test-isolated-storyboard-boundary-only|apiKey|credentials|filePath|snapshotId|ownerNodeId/u)
  })

  it.each(['bookId', 'rowId', 'columnId', 'cellId'] as const)('rejects another target %s before reading or transporting content', async key => {
    const f = referenceFixture()
    f.input.reference = { ...f.input.reference, [key]: 'foreign-' + key }
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(f.initialize).not.toHaveBeenCalled()
    expect(f.resolveOriginal).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it.each(['command', 'run', 'execution scope', 'recorded run', 'Canvas owner', 'Canvas graph'] as const)('rejects a different %s without transport', async kind => {
    const f = referenceFixture(), run = f.state.run!, record = f.state.record!
    if (kind === 'command') f.state.run = { ...run, commandId: 'foreign-command' }
    if (kind === 'run') f.state.run = { ...run, id: 'foreign-run' }
    if (kind === 'execution scope') f.state.record = { ...record, executionScopeId: 'foreign-scope' }
    if (kind === 'recorded run') f.state.record = { ...record, view: { ...record.view, runId: 'foreign-run' } }
    if (kind === 'Canvas owner') f.state.run = { ...run, owner: { kind: 'canvas', workspaceItemId: 'foreign-canvas', workflowId: run.workflowId, nodeId: run.nodeId } }
    if (kind === 'Canvas graph') f.state.run = { ...run, graphSnapshot: {} }
    await expect(f.transport(f.input)).rejects.toBeDefined()
    expect(f.initialize).not.toHaveBeenCalled()
    expect(f.resolveOriginal).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it.each(['hash', 'size', 'role', 'order', 'contentId'] as const)('rejects changed reference %s even when the content ID otherwise belongs to the recipe', async kind => {
    const f = referenceFixture()
    if (kind === 'hash') f.input.reference = { ...reference, contentHash: 'b'.repeat(64), contentIdentity: 'sha256:' + 'b'.repeat(64) }
    if (kind === 'size') f.input.reference = { ...reference, sizeBytes: reference.sizeBytes + 1 }
    if (kind === 'role') f.input.reference = { ...reference, role: 'last_frame' }
    if (kind === 'order') f.input.reference = { ...reference, order: 1 }
    if (kind === 'contentId') f.input.reference = { ...reference, contentId: 'foreign-content' }
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(f.initialize).not.toHaveBeenCalled()
    expect(f.resolveOriginal).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it('requires retained content membership as well as canonical reference equality', async () => {
    const f = referenceFixture()
    f.state.record = { ...f.state.record!, frozenInput: { ...f.prepared, contentIds: [] } }
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(f.initialize).not.toHaveBeenCalled()
    expect(f.resolveOriginal).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it.each(['input', 'configuration'] as const)('rejects an accepted run whose %s differs from the durable record', async field => {
    const f = referenceFixture(), run = f.state.run!
    f.state.run = field === 'input' ? { ...run, inputSnapshot: { ...run.inputSnapshot, prompt: 'Changed after acceptance.' } }
      : { ...run, configurationSnapshot: { ...run.configurationSnapshot, duration: 10 } }
    await expect(f.guard.validateRun(f.state.run)).resolves.toMatchObject({ ok: false })
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_owner_invalid' })
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it('does not authorize a legacy Canvas storyboard snapshot for a cell', async () => {
    const f = referenceFixture()
    const inputSnapshot = { prompt: 'An isolated set.', references: [{ kind: 'workbench_content', origin: 'storyboard',
      snapshotId: 'canvas-shot-snapshot', ownerNodeId: 'canvas-node', bookId: target.bookId, rowId: target.rowId,
      contentId: reference.contentId, contentIdentity: reference.contentIdentity, contentHash: inputHash, mediaKind: 'image', role: 'first_frame', order: 0 }] }
    f.state.run = { ...f.state.run!, inputSnapshot }
    f.state.record = { ...f.state.record!, frozenInput: { ...f.prepared, inputSnapshot } }
    await expect(f.guard.validateRun(f.state.run)).resolves.toMatchObject({ ok: false })
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it.each(['initial', 'after original lookup'] as const)('rejects changed exact model capabilities %s before upload', async point => {
    const f = referenceFixture(), changed = { ...binding, capabilityValues: { ...binding.capabilityValues, supportsAudio: false } }
    if (point === 'initial') f.resolveVideoBinding.mockResolvedValue(changed)
    else f.resolveVideoBinding.mockResolvedValueOnce(binding).mockResolvedValueOnce(changed)
    await expect(f.transport(f.input)).rejects.toBeDefined()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
    expect(f.uploadFile).not.toHaveBeenCalled()
  })

  it.each(['hash', 'size', 'kind'] as const)('rejects changed original %s before invoking the transport', async field => {
    const f = referenceFixture(), original = structuredClone(f.original)
    if (field === 'hash') original.content.sha256 = 'b'.repeat(64)
    if (field === 'size') original.content.sizeBytes += 1
    if (field === 'kind') original.content.contentKind = 'video'
    f.resolveOriginal.mockResolvedValue(original)
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_reference_missing' })
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it.each(['hash', 'size'] as const)('rejects a transport that returns different %s evidence', async field => {
    const f = referenceFixture()
    vi.mocked(uploadManagedMedia).mockResolvedValue(field === 'hash' ? { ...transported, contentHash: 'b'.repeat(64) }
      : { ...transported, facts: { ...transported.facts, sizeBytes: reference.sizeBytes + 1 } })
    await expect(f.transport(f.input)).rejects.toMatchObject({ code: 'storyboard_reference_missing' })
  })

  it('honors cancellation before consulting a run or transporting bytes', async () => {
    const f = referenceFixture(), controller = new AbortController()
    controller.abort()
    await expect(f.transport({ ...f.input, signal: controller.signal })).rejects.toBeDefined()
    expect(f.getRun).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })
})

async function resultFixture() {
  const suffix = '-' + ++artifactSequence, command = commandFor([], suffix)
  let run = accepted(command, suffix)
  const artifact = await nativeVideo.materialize({ artifactId: 'boundary-video' + suffix, run, createdAt: now,
    outputBase64: syntheticVideoBase64, outputMimeType: 'video/mp4' })
  run = { ...run, status: 'succeeded', artifactIds: [artifact.id], completedAt: now }
  const readVideo = vi.fn(async (value: GenerationArtifact) => nativeVideo.resolveArtifact(value.id, value.contentIdentity))
  const initialize = vi.fn(async () => {})
  const library = { initialize, managed } as unknown as WorkbenchLibraryService
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('A video result cannot read a different media runtime.') })
  const materializer = new StoryboardResultMaterializer({ library, readVideo, readImage: forbidden,
    host: { resolveTextArtifact: forbidden } as unknown as GenerationRuntimeHost,
    audio: { get: forbidden } as unknown as AudioArtifactStore })
  return { run, artifact, materializer, readVideo, initialize, forbidden }
}

describe('storyboard video output materialization (real controlled bytes and managed import)', () => {
  it('imports a synthetic controlled video and derives its saved size, dimensions, duration, and stable version from the original', async () => {
    const f = await resultFixture()
    const version = await f.materializer.materialize(f.run, f.artifact)
    const sha256 = createHash('sha256').update(Buffer.from(syntheticVideoBase64, 'base64')).digest('hex')
    expect(version).toMatchObject({ cellId: target.cellId, origin: 'generation', sourceRunId: f.run.id,
      sourceArtifactId: f.artifact.id, frozenInputId: f.run.commandId, mediaSource: { contentId: sha256 + '.mp4', mediaKind: 'video',
        availability: 'available', width: 640, height: 640, durationMs: 2000, previewUrl: managedContentUrl(sha256 + '.mp4') } })
    const original = await managed.resolve(version.mediaSource!.contentId)
    expect(original.content.sha256).toBe(sha256)
    expect(original.content.sizeBytes).toBe(Buffer.from(syntheticVideoBase64, 'base64').length)
    expect(await readFile(original.filePath)).toEqual(Buffer.from(syntheticVideoBase64, 'base64'))
    expect(await f.materializer.materialize(f.run, f.artifact)).toEqual(version)
    expect(f.forbidden).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  }, 30000)

  it.each(['run', 'workflow', 'node', 'unlisted output'] as const)('rejects an artifact with a different %s before resolving its bytes', async field => {
    const f = await resultFixture()
    const artifact = field === 'run' ? { ...f.artifact, runId: 'foreign-run' }
      : field === 'workflow' ? { ...f.artifact, workflowId: 'foreign-scope' }
        : field === 'node' ? { ...f.artifact, nodeId: 'foreign-cell' } : { ...f.artifact, id: 'foreign-artifact' }
    await expect(f.materializer.materialize(f.run, artifact)).rejects.toMatchObject({ code: 'storyboard_result_unavailable' })
    expect(f.readVideo).not.toHaveBeenCalled()
    expect(f.initialize).not.toHaveBeenCalled()
  })

  it('rejects a run whose owning cell differs from its execution slot before resolving original bytes', async () => {
    const f = await resultFixture()
    const changed = { ...f.run, owner: { kind: 'storyboard' as const, ...target, cellId: 'foreign-cell' } }
    await expect(f.materializer.materialize(changed, f.artifact)).rejects.toMatchObject({ code: 'storyboard_result_unavailable' })
    expect(f.readVideo).not.toHaveBeenCalled()
    expect(f.initialize).not.toHaveBeenCalled()
  })

  it.each(['locator', 'hash', 'artifact', 'size'] as const)('rejects a controlled resolver that returns a different %s', async field => {
    const f = await resultFixture(), original = await nativeVideo.resolveArtifact(f.artifact.id, f.artifact.contentIdentity)
    expect(original).toBeDefined()
    const changed: MaterializedVideoArtifactFile = field === 'locator' ? { ...original!, locator: { kind: 'controlled_local', url: 'https://isolated.invalid/not-controlled.mp4' } }
      : field === 'hash' ? { ...original!, sha256: 'b'.repeat(64) }
        : field === 'artifact' ? { ...original!, artifactId: 'foreign-artifact' }
          : { ...original!, sizeBytes: original!.sizeBytes + 1 }
    f.readVideo.mockResolvedValue(changed)
    await expect(f.materializer.materialize(f.run, f.artifact)).rejects.toMatchObject({ code: 'storyboard_result_save_pending' })
  })

  it('does not replace a missing native original with the artifact preview or another run', async () => {
    const f = await resultFixture()
    f.readVideo.mockResolvedValue(undefined)
    await expect(f.materializer.materialize(f.run, f.artifact)).rejects.toMatchObject({ code: 'storyboard_result_save_pending' })
    expect(f.forbidden).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })

  it('checks the actual imported hash when local bytes change after the controlled resolver returns', async () => {
    const f = await resultFixture()
    f.readVideo.mockImplementationOnce(async value => {
      const original = await nativeVideo.resolveArtifact(value.id, value.contentIdentity)
      if (!original) throw new Error('The isolated native original was not created.')
      const changed = await readFile(original.filePath)
      changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
      await writeFile(original.filePath, changed)
      return original
    })
    await expect(f.materializer.materialize(f.run, f.artifact)).rejects.toMatchObject({ code: 'storyboard_result_save_pending' })
    expect(f.forbidden).not.toHaveBeenCalled()
    expect(uploadManagedMedia).not.toHaveBeenCalled()
  })
})
