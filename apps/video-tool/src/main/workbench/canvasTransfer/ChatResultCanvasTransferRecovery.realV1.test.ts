import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, unlink } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { GenerationExecutor } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData, type VideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, validateWorkflowDocument } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AddChatResultToCanvasRequest,
  ChatResultCanvasTransferredEvent,
} from '../../../shared/ipc/chatResultCanvasTransfer'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { atomicWriteJson, serializeJsonPathOperation } from '../../persistence/atomicJson'
import { CanonicalUsageService } from '../../usage/CanonicalUsageService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import {
  type ChatResultCanvasTransferDependencies,
  ChatResultCanvasTransferService,
  chatResultTransferOperationId,
  type PreparedChatResult,
} from './ChatResultCanvasTransferService'
import { ChatResultRecipeMapper } from './ChatResultRecipeMapper'
import type {
  ChatResultOriginal,
  ResolvedChatResult,
  RetainedChatResultDependency,
} from './ChatResultTransferContracts'

const checkpoints = ['claimed', 'resolved', 'prepared', 'target', 'graph', 'version', 'published'] as const
type Checkpoint = (typeof checkpoints)[number]
type PersistedIntent = Readonly<{
  request: AddChatResultToCanvasRequest
  targetWorkspaceItemId: string
  resolved?: ResolvedChatResult
  prepared?: PreparedChatResult
  nodeId?: string
}>
const temporaryRoot = resolve(fileURLToPath(new URL('../../../../../../tmp/chat-canvas-transfer/real-v1-recovery/', import.meta.url)))
const now = '2026-10-05T08:00:00.000Z'
const sourceCreatedAt = '2026-09-30T12:34:56.000Z'
const fullPrompt = 'Keep the complete historical image-edit prompt, not a message excerpt.\n' +
  'Preserve the face outside the exact mask; replace only the masked background. '.repeat(8)
const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function assertOwnedPath(directory: string, candidate: string): void {
  const child = relative(resolve(directory), resolve(candidate))
  if (!child || isAbsolute(child) || child === '..' || child.startsWith('../') || child.startsWith('..\\')) {
    throw new Error('Unsafe real-V1 test path')
  }
}

/** Read the actual database, including command/events/usage that a V1-port fake would bypass. */
function databaseFacts(databasePath: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const count = (table: string) => Number(database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count)
    return {
      runs: count('generation_runs'),
      artifacts: count('artifacts'),
      selections: count('selections'),
      claims: count('command_claims'),
      events: count('run_events'),
      providerBindings: count('provider_bindings'),
      executionLeases: count('execution_leases'),
      usageRecords: count('canonical_usage_records'),
      roots: database.prepare(`
        SELECT owner_kind, owner_id, reference_id, content_id FROM workbench_content_roots
        ORDER BY owner_kind, owner_id, reference_id
      `).all(),
      eventIds: database.prepare('SELECT event_id FROM run_events ORDER BY event_id').all(),
      foreignKeyFailures: database.prepare('PRAGMA foreign_key_check').all(),
      integrity: database.prepare('PRAGMA integrity_check').all(),
    }
  } finally {
    database.close()
  }
}

async function fixture(stage: Checkpoint) {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, `${stage}-`))
  const dataPath = join(directory, 'data.json')
  const acceptedPath = join(directory, 'accepted-source.json')
  const databasePath = join(directory, 'generation.sqlite')
  const sessions: { close(): Promise<void> }[] = []
  let passed = false
  cleanups.push(async () => {
    for (const session of sessions.slice().reverse()) await session.close()
    if (passed) {
      assertOwnedPath(temporaryRoot, directory)
      await rm(directory, { recursive: true, force: true })
    } else {
      // Keep only this test's failed DB/files for diagnosis, never a normal profile.
      console.info('real-v1-recovery-failed-fixture', directory)
    }
  })

  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    { id: 'accepted-chat', kind: 'chat', title: 'Original Chat', taskIds: ['accepted-image-task'], sortOrder: 0, createdAt: sourceCreatedAt, updatedAt: sourceCreatedAt },
    { id: 'untouched-canvas', kind: 'canvas', title: 'Unrelated Canvas', workflowOwnerId: 'untouched-canvas', sortOrder: 1, createdAt: sourceCreatedAt, updatedAt: sourceCreatedAt },
  ]
  data.activeWorkspaceItem = { kind: 'chat', id: 'accepted-chat' }
  await atomicWriteJson(dataPath, data)
  const readData = async (): Promise<VideoToolData> => JSON.parse(await readFile(dataPath, 'utf8')) as VideoToolData
  // Test-owned durable Main transaction, not an in-memory Object.assign.
  const transactData: ChatResultCanvasTransferDependencies['transactData'] = (update) =>
    serializeJsonPathOperation(dataPath, async () => {
      await atomicWriteJson(dataPath, update(await readData()))
    })

  const original = async (name: string, background: string): Promise<ChatResultOriginal> => {
    const filePath = join(directory, name)
    // Full, independently encoded source originals. No thumbnail/preview reader.
    await sharp({ create: { width: 480, height: 640, channels: 4, background } }).png().toFile(filePath)
    const bytes = await readFile(filePath)
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    return {
      filePath, contentHash, contentIdentity: `sha256:${contentHash}`,
      mimeType: 'image/png', sizeBytes: bytes.length, metadata: { width: 480, height: 640 },
    }
  }
  const output = await original('clicked-second-original.png', '#d97152')
  const input = await original('accepted-edit-input.png', '#5271d9')
  const mask = await original('accepted-edit-mask.png', '#ffffff')
  const originals = [output, input, mask]
  const originalBytes = await Promise.all(originals.map(item => readFile(item.filePath)))
  expect(new Set(originals.map(item => item.contentHash)).size).toBe(3)
  const recipe = ChatResultRecipeMapper.imageSnapshots({
    prompt: fullPrompt,
    mode: {
      type: 'edit',
      image: { kind: 'legacy_artifact', legacyArtifactId: 'accepted-input', contentHash: input.contentHash },
      mask: { kind: 'legacy_artifact', legacyArtifactId: 'accepted-mask', contentHash: mask.contentHash },
    },
    enabled: false, zero: 0, seed: -1, empty: '',
  }, {
    providerProfileId: 'historical-removed-provider', modelConfigId: 'historical-removed-model',
    size: '480x640', quality: 'high', outputFormat: 'png', count: 4,
    parameterSelection: { aspectRatio: '3:4', resolutionTier: '2k' },
  })
  const accepted: ResolvedChatResult = {
    mediaKind: 'image', title: 'Clicked second accepted image', sourceCreatedAt,
    ...recipe, original: output,
    dependencies: recipe.dependencies.map(dependency => ({
      ...dependency, ...(dependency.role === 'mask' ? mask : input), status: 'available',
    })),
  }
  await atomicWriteJson(acceptedPath, accepted)
  const request: AddChatResultToCanvasRequest = {
    operationId: `real-v1-recovery-${stage}`,
    source: { kind: 'image_artifact', workspaceItemId: 'accepted-chat', taskId: 'accepted-image-task', artifactId: 'clicked-second-of-four' },
    target: { kind: 'new', title: 'Recovered standard generation' },
  }
  const ownerId = chatResultTransferOperationId(request.operationId)
  const published: ChatResultCanvasTransferredEvent[] = []
  const failures: string[] = []
  const onExecutionStarted = vi.fn()
  const onExecutionError = vi.fn()
  const providerCall = vi.fn(async (): Promise<never> => {
    throw new Error('A transfer must never execute a provider')
  })
  const forbiddenProvider: GenerationExecutor = {
    mediaKind: 'image',
    capabilities: {
      mediaKind: 'image', asynchronous: false, supportsCancellation: false,
      supportsReconciliation: false, supportsMultipleOutputs: true,
      supportsIdempotencyKey: false, maxOutputs: 4, acceptedInputMedia: ['image'],
    },
    prepare: providerCall, submit: providerCall, reconcile: providerCall,
    cancel: providerCall, materialize: providerCall,
  }
  const resolveSource = vi.fn(async (source: Parameters<ChatResultCanvasTransferDependencies['resolve']>[0]) => {
    expect(source).toEqual(request.source)
    return JSON.parse(await readFile(acceptedPath, 'utf8')) as ResolvedChatResult
  })
  let prepareCalls = 0
  let registerCalls = 0
  const reached: Checkpoint[] = []

  const open = async (injectFailure = false) => {
    // Every call constructs fresh readers and a fresh real SQLite connection.
    const store = new SqliteGenerationRepository(databasePath, { now: () => now })
    const repository = new WorkflowRepository({
      dataDirectory: directory, now: () => now, generationRuntimeV2: true,
      assertProjectExists: async (id) => {
        if (!(await readData()).workspaceItems.some(item => item.id === id && item.kind === 'canvas')) {
          throw new Error('Test Canvas owner missing')
        }
      },
    })
    const managed = new ManagedContentStore(directory, store)
    const imageInputs = new ManagedImageInputStore(directory)
    const host = new GenerationRuntimeHost({
      dataDirectory: directory, store, now: () => now,
      getWorkflow: id => repository.getWorkflow(id), onExecutionStarted, onExecutionError,
    })
    host.registerExecutor(forbiddenProvider)
    const usage = new CanonicalUsageService({
      store, dataDirectory: directory, dataPath, readData,
      getWorkflow: id => repository.getWorkflow(id),
      getArtifacts: runId => host.queries.getArtifacts(runId),
    })
    let closed = false
    let faultArmed = injectFailure
    const dependencies: ChatResultCanvasTransferDependencies = {
      store, readData, transactData, now: () => now,
      getCanvas: id => repository.getPrimaryWorkflow(id, createCanvasPrimaryWorkflow),
      getWorkflow: id => repository.getWorkflow(id),
      resolve: resolveSource,
      prepare: async (frozen, operationId): Promise<PreparedChatResult> => {
        prepareCalls += 1
        expect(frozen).toEqual(accepted)
        const resolved = frozen as ResolvedChatResult
        const imported = await managed.importFile(resolved.original.filePath, {
          ownerOperationId: operationId, originalName: 'clicked-second-original.png',
        })
        expect(imported.content.sha256).toBe(output.contentHash)
        const retained = new Map<string, RetainedChatResultDependency>()
        const contentIds = [imported.content.id]
        for (const dependency of resolved.dependencies) {
          if (dependency.status !== 'available' || !dependency.filePath) throw new Error('Accepted input missing')
          const copied = await managed.importFile(dependency.filePath, {
            ownerOperationId: operationId, originalName: `${dependency.key.replace(':', '-')}.png`,
          })
          const descriptor = await imageInputs.put(await readFile((await managed.resolve(copied.content.id)).filePath), {
            expectedMimeType: copied.content.mimeType,
          })
          retained.set(dependency.key, {
            contentId: copied.content.id, contentHash: copied.content.sha256,
            mimeType: copied.content.mimeType, sizeBytes: copied.content.sizeBytes,
            imageInput: { kind: 'managed_input', ...descriptor, role: dependency.role === 'mask' ? 'mask' : 'image', order: dependency.order },
          })
          contentIds.push(copied.content.id)
        }
        const rewritten = ChatResultRecipeMapper.applyRetainedDependencies(resolved, retained)
        return {
          mediaKind: rewritten.mediaKind, title: rewritten.title, sourceCreatedAt: rewritten.sourceCreatedAt,
          node: rewritten.node, inputSnapshot: rewritten.inputSnapshot, configurationSnapshot: rewritten.configurationSnapshot,
          artifact: {
            locator: { kind: 'controlled_local', url: managedContentUrl(imported.content.id) },
            contentIdentity: `sha256:${imported.content.sha256}`,
            metadata: {
              ...resolved.original.metadata, contentId: imported.content.id, sha256: imported.content.sha256,
              mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes, outputIndex: 1,
            },
          },
          contentIds,
        }
      },
      verifyPrepared: async (prepared) => {
        for (const contentId of prepared.contentIds) await managed.resolve(contentId)
        if (prepared.node.type !== 'image_generation') throw new Error('Wrong prepared standard node')
        for (const nativeInput of prepared.node.data.invocationInputs ?? []) {
          if (nativeInput.kind !== 'managed_input') throw new Error('Input was not retained natively')
          await imageInputs.resolve(nativeInput.inputId)
        }
      },
      applyCommand: command => repository.applyCanvasCommand(command, { notify: false }),
      registerVersion: async (version) => {
        registerCalls += 1
        if (version.prepared.artifact.locator.kind !== 'controlled_local') throw new Error('Uncontrolled original')
        // This is the production Runtime transaction, NOT a mock V1 port/Run.
        const registered = await host.registerTransferredResult({
          commandId: version.commandId, workflowId: version.workflowId, nodeId: version.nodeId,
          expectedWorkflowRevision: version.expectedWorkflowRevision, mediaKind: version.prepared.mediaKind,
          inputSnapshot: version.prepared.inputSnapshot, configurationSnapshot: version.prepared.configurationSnapshot,
          sourceCreatedAt: version.prepared.sourceCreatedAt, sourceIdentity: { ...version.source },
          artifact: { role: 'image_output', ...version.prepared.artifact, locator: version.prepared.artifact.locator },
        })
        return { runId: registered.runId, artifactId: registered.artifactId }
      },
      legacySource: async () => undefined,
      publish: event => { published.push(structuredClone(event)) },
      reportFailure: code => { failures.push(code) },
      checkpoint: async (checkpoint) => {
        reached.push(checkpoint)
        if (faultArmed && checkpoint === stage) {
          faultArmed = false
          throw new Error(`Injected real-V1 ${stage} checkpoint`)
        }
      },
    }
    const service = new ChatResultCanvasTransferService(dependencies)
    const close = async () => {
      if (closed) return
      await service.dispose()
      await usage.dispose()
      expect(await host.dispose()).toEqual({ drained: true })
      await store.close() // Idempotent: host.dispose has already closed this actual connection.
      closed = true
    }
    sessions.push({ close })
    await usage.initialize()
    return { store, repository, managed, imageInputs, host, usage, service, close }
  }
  return {
    directory, databasePath, data, readData, acceptedPath, accepted, request, ownerId,
    output, input, mask, originals, originalBytes, open, resolveSource, reached,
    published, failures, providerCall, onExecutionStarted, onExecutionError,
    counts: () => ({ prepare: prepareCalls, register: registerCalls }),
    complete: () => { passed = true },
  }
}

describe('Chat result recovery composed with real SQLite V1 registration', () => {
  // Seven durable boundary failures + closing/reopening storage. This is not an
  // Electron/OS process kill, a supplier simulation, or a replacement V1 port.
  it.each(checkpoints)('recovers the same operation after the %s checkpoint with one real V1', async (stage) => {
    const f = await fixture(stage)
    const first = await f.open(true)
    const untouchedWorkflow = await first.repository.getPrimaryWorkflow('untouched-canvas', createCanvasPrimaryWorkflow)
    const unrelatedContent = await first.managed.importText('Unrelated owned bytes', 'Do not release another Canvas root.', 'plain')
    const unrelatedRoot = { ownerKind: 'project' as const, ownerId: 'untouched-canvas', referenceId: 'unrelated-node-original' }
    await first.store.workbench({
      type: 'retainContentRoot', input: { ...unrelatedRoot, contentId: unrelatedContent.id },
    })
    await expect(first.service.add(f.request)).rejects.toThrow(`Injected real-V1 ${stage} checkpoint`)
    expect(f.reached).toEqual(checkpoints.slice(0, checkpoints.indexOf(stage) + 1))
    const before = await first.store.workbench({ type: 'getOperation', input: { id: f.ownerId } })
    if (!before) throw new Error('Checkpoint did not persist its operation')
    expect(before.state).toBe(stage)
    const intent = before.privateData as PersistedIntent
    expect(intent.request).toEqual(f.request)
    if (stage !== 'claimed') expect(intent.resolved).toEqual(f.accepted)
    const index = checkpoints.indexOf(stage)
    const hadPrepared = index >= checkpoints.indexOf('prepared')
    const hadTarget = index >= checkpoints.indexOf('target')
    const hadGraph = index >= checkpoints.indexOf('graph')
    const hadV1 = index >= checkpoints.indexOf('version')
    const beforeData = await f.readData()
    expect(beforeData.workspaceItems.some(item => item.id === intent.targetWorkspaceItemId)).toBe(hadTarget)
    const beforeGraph = hadTarget ? await first.repository.getWorkflow(createCanvasPrimaryWorkflow(intent.targetWorkspaceItemId).id) : undefined
    expect(beforeGraph?.nodes.length ?? 0).toBe(hadGraph ? 1 : 0)
    const beforeProjection = beforeGraph ? await first.store.readAtomicProjection(beforeGraph.id) : undefined
    expect(beforeProjection?.runs.length ?? 0).toBe(hadV1 ? 1 : 0)
    const beforeFacts = databaseFacts(f.databasePath)
    expect(beforeFacts).toMatchObject({
      runs: hadV1 ? 1 : 0, artifacts: hadV1 ? 1 : 0, selections: hadV1 ? 1 : 0,
      claims: hadV1 ? 1 : 0, events: hadV1 ? 5 : 0,
      providerBindings: 0, executionLeases: 0, usageRecords: 0, foreignKeyFailures: [],
    })
    if (hadPrepared) {
      expect(intent.prepared?.contentIds).toHaveLength(3)
      for (const contentId of intent.prepared!.contentIds) {
        expect(await first.store.workbench({
          type: 'getManagedRoot', input: { ownerKind: 'operation', ownerId: f.ownerId, referenceId: contentId },
        })).toMatchObject({ id: contentId })
      }
    }
    expect((await first.usage.query({ timezone: 'UTC' })).items).toEqual([])
    expect(f.published).toEqual([])

    // Ensure post-resolution recovery cannot reread a newer draft. Once prepare
    // is durable, also remove only these source fixture files, not retained blobs.
    if (stage !== 'claimed') {
      await atomicWriteJson(f.acceptedPath, {
        ...f.accepted,
        inputSnapshot: { ...f.accepted.inputSnapshot, prompt: 'Unrelated newer draft' },
        configurationSnapshot: { ...f.accepted.configurationSnapshot, count: 1 },
      })
    }
    if (hadPrepared) {
      for (const original of f.originals) {
        assertOwnedPath(f.directory, original.filePath)
        await unlink(original.filePath)
      }
    }
    await first.close()
    // Assert the old connection is closed; re-instantiating just the service
    // around the same open DB would not satisfy this regression.
    await expect(first.store.workbench({ type: 'getOperation', input: { id: f.ownerId } })).rejects.toThrow(/closed/iu)
    await expect(first.service.receipt(f.request.operationId)).rejects.toThrow()

    const reopened = await f.open()
    expect(reopened.store).not.toBe(first.store)
    expect(reopened.repository).not.toBe(first.repository)
    expect(reopened.managed).not.toBe(first.managed)
    expect(reopened.host).not.toBe(first.host)
    expect(await f.readData()).toEqual(beforeData)
    expect(await reopened.store.workbench({ type: 'getOperation', input: { id: f.ownerId } })).toEqual(before)
    if (beforeGraph) expect(await reopened.repository.getWorkflow(beforeGraph.id)).toEqual(beforeGraph)
    if (beforeProjection) expect(await reopened.store.readAtomicProjection(beforeGraph!.id)).toEqual(beforeProjection)
    expect(databaseFacts(f.databasePath)).toEqual(beforeFacts)
    expect(await reopened.managed.recoverPublications()).toEqual({ recovered: 0, abandoned: 0, failed: [] })
    expect(await reopened.host.recoverOnStartup({ strict: true })).toEqual([])
    await reopened.service.recover()
    expect(f.failures).toEqual([])
    const receipt = await reopened.service.receipt(f.request.operationId)
    if (!receipt) throw new Error('Same operation was not published after storage reopen')
    expect(receipt).toMatchObject({
      operationId: f.request.operationId, state: 'published', targetWorkspaceItemId: intent.targetWorkspaceItemId,
      targetTitle: 'Recovered standard generation',
    })
    if (intent.nodeId) expect(receipt.nodeId).toBe(intent.nodeId)
    const operation = await reopened.store.workbench({ type: 'getOperation', input: { id: f.ownerId } })
    expect(operation).toMatchObject({ id: before.id, fingerprint: before.fingerprint, state: 'published', publicResult: receipt })
    const prepared = (operation?.privateData as PersistedIntent).prepared
    if (!prepared) throw new Error('Recovered operation lost its frozen prepared recipe')
    if (intent.prepared) expect(prepared).toEqual(intent.prepared)
    expect(f.resolveSource).toHaveBeenCalledOnce()
    expect(f.counts().prepare).toBe(1)

    const workflow = await reopened.repository.getWorkflow(receipt.workflowId)
    expect(validateWorkflowDocument(workflow)).toMatchObject({ ok: true })
    expect(workflow.revision).toBe(1)
    expect(workflow.nodes).toHaveLength(1)
    expect(workflow.appliedCanvasCommands).toHaveLength(1)
    const node = workflow.nodes[0]!
    expect(node).toEqual({ ...prepared.node, id: receipt.nodeId, position: node.position })
    expect(node.id).not.toBe(prepared.node.id)
    expect(node.type).toBe('image_generation')
    if (node.type !== 'image_generation') throw new Error('Recovery did not preserve a standard image node')
    expect(node.data).toMatchObject({
      prompt: fullPrompt, providerProfileId: 'historical-removed-provider', modelConfigId: 'historical-removed-model',
      count: 4, functionMode: 'image_editor',
      transferRecipe: {
        version: 1, source: 'chat_result', missingFields: [],
        inputs: [
          { key: 'image:0', role: 'image', order: 0, state: 'retained', contentIdentity: f.input.contentIdentity },
          { key: 'image:mask', role: 'mask', order: 1, state: 'retained', contentIdentity: f.mask.contentIdentity },
        ],
      },
    })
    expect(node.data).not.toHaveProperty('sourceAsset')
    expect(node.data.invocationInputs).toHaveLength(2)
    for (const native of node.data.invocationInputs ?? []) {
      expect(native.kind).toBe('managed_input')
      const originalIndex = native.role === 'mask' ? 2 : 1
      const persisted = await reopened.imageInputs.resolve(f.originals[originalIndex]!.contentHash)
      expect(Buffer.from(persisted.bytes)).toEqual(f.originalBytes[originalIndex])
      expect(native.contentIdentity).toBe(persisted.descriptor.contentIdentity)
      expect(native.contentIdentity).not.toBe(f.output.contentIdentity)
    }

    const projection = await reopened.store.readAtomicProjection(receipt.workflowId)
    expect(projection.runs).toHaveLength(1)
    expect(projection.artifacts).toHaveLength(1)
    expect(projection.selections).toHaveLength(1)
    const run = projection.runs[0]!
    const artifact = projection.artifacts[0]!
    const selection = projection.selections[0]!
    expect(run).toMatchObject({
      id: receipt.runId, nodeId: node.id, workflowId: workflow.id, mediaKind: 'image',
      status: 'succeeded', purpose: 'result_transfer', submissionSequence: 0,
      artifactIds: [receipt.artifactId], inputSnapshot: prepared.inputSnapshot, configurationSnapshot: prepared.configurationSnapshot,
      transferSource: { sourceCreatedAt, sourceIdentity: f.request.source },
      owner: { kind: 'canvas', workspaceItemId: receipt.targetWorkspaceItemId, workflowId: receipt.workflowId, nodeId: receipt.nodeId },
    })
    expect(run.inputSnapshot).toMatchObject({ prompt: fullPrompt, enabled: false, zero: 0, seed: -1, empty: '' })
    expect(run.configurationSnapshot).toEqual(f.accepted.configurationSnapshot)
    expect(run.configurationSnapshot).not.toHaveProperty('watermark')
    expect(run.providerBinding).toBeUndefined()
    expect(run.progress).toBeUndefined()
    expect(run.id).not.toBe('accepted-image-task')
    expect(artifact).toMatchObject({
      id: receipt.artifactId, runId: receipt.runId, origin: 'transferred_generation', role: 'image_output',
      availability: 'available', outputIndex: 0, isPrimary: true,
      contentIdentity: f.output.contentIdentity, locator: prepared.artifact.locator, metadata: prepared.artifact.metadata,
    })
    expect(artifact.id).not.toBe('clicked-second-of-four')
    expect(selection).toMatchObject({
      nodeId: receipt.nodeId, runId: receipt.runId, artifactId: receipt.artifactId,
      policy: 'auto_latest_success', availability: 'available', revision: 1,
    })
    if (hadV1) expect(projection).toEqual(beforeProjection)
    expect(await reopened.host.queries.getArtifacts(receipt.runId)).toEqual([artifact])
    expect(await reopened.host.queries.getSelection(receipt.workflowId, receipt.nodeId)).toEqual(selection)
    expect(await reopened.store.listActiveRunReferences()).toEqual([])

    expect(prepared.contentIds).toEqual(f.originals.map(original => `${original.contentHash}.png`))
    for (let index = 0; index < prepared.contentIds.length; index++) {
      const contentId = prepared.contentIds[index]!
      const retained = await reopened.managed.resolve(contentId)
      expect(await readFile(retained.filePath)).toEqual(f.originalBytes[index])
      expect(retained.content).toMatchObject({
        sha256: f.originals[index]!.contentHash, sizeBytes: f.originalBytes[index]!.length, mimeType: 'image/png',
      })
      expect(await reopened.store.workbench({
        type: 'getManagedRoot', input: { ownerKind: 'project', ownerId: receipt.targetWorkspaceItemId, referenceId: `${receipt.nodeId}:${contentId}` },
      })).toMatchObject({ id: contentId })
      expect(await reopened.store.workbench({
        type: 'getManagedRoot', input: { ownerKind: 'operation', ownerId: f.ownerId, referenceId: contentId },
      })).toBeUndefined()
    }
    expect(await sharp((await reopened.managed.resolve(prepared.contentIds[0]!)).filePath).metadata()).toMatchObject({ width: 480, height: 640 })
    expect(await reopened.store.workbench({ type: 'getManagedRoot', input: unrelatedRoot })).toEqual(unrelatedContent)
    expect(await reopened.repository.getWorkflow(untouchedWorkflow.id)).toEqual(untouchedWorkflow)
    const afterData = await f.readData()
    expect(afterData).toEqual({
      ...f.data,
      workspaceItems: [...f.data.workspaceItems, expect.objectContaining({ id: receipt.targetWorkspaceItemId, kind: 'canvas', title: receipt.targetTitle })],
    })
    expect(f.published.at(-1)).toMatchObject({ receipt, workflow })
    expect(f.published.at(-1)?.beforeWorkflow.nodes).toEqual([])

    // Replay both the lost reply and explicit same-operation intent; real Runtime
    // must deduplicate its command, and startup/receipt replay must not allocate.
    const facts = databaseFacts(f.databasePath)
    const callsBeforeReplay = f.counts()
    await reopened.service.recover()
    expect(await reopened.service.receipt(f.request.operationId)).toEqual(receipt)
    expect(await reopened.service.add(f.request)).toEqual(receipt)
    expect(await reopened.store.readAtomicProjection(receipt.workflowId)).toEqual(projection)
    expect(await reopened.repository.getWorkflow(receipt.workflowId)).toEqual(workflow)
    expect(await f.readData()).toEqual(afterData)
    expect(databaseFacts(f.databasePath)).toEqual(facts)
    expect(f.counts()).toEqual(callsBeforeReplay)
    expect(f.counts().register).toBe(stage === 'version' ? 2 : 1)
    expect((await reopened.store.workbench({ type: 'listOperations', input: { kinds: ['chat_result_canvas_transfer'] } })).map(item => item.id)).toEqual([f.ownerId])
    expect(facts).toMatchObject({
      runs: 1, artifacts: 1, selections: 1, claims: 1, events: 5,
      providerBindings: 0, executionLeases: 0, usageRecords: 0,
      foreignKeyFailures: [], integrity: [{ integrity_check: 'ok' }],
    })
    expect(facts.roots).toHaveLength(4)
    expect(facts.roots.filter(root => root.owner_kind === 'operation')).toEqual([])
    if (hadV1) expect(facts.eventIds).toEqual(beforeFacts.eventIds)
    const usage = await reopened.usage.query({ timezone: 'UTC' })
    expect(usage.items).toEqual([])
    expect(usage.summary).toMatchObject({ totalAttempts: 0, confirmedTokens: 0, estimatedTokens: 0, unavailableAttempts: 0 })
    expect((await reopened.store.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).items).toEqual([])
    expect(f.providerCall).not.toHaveBeenCalled()
    expect(f.onExecutionStarted).not.toHaveBeenCalled()
    expect(f.onExecutionError).not.toHaveBeenCalled()
    expect(f.failures).toEqual([])
    await reopened.close()
    console.info('real-v1-recovery-evidence', JSON.stringify({
      checkpoint: stage, status: 'Passed', simulation: 'dispose-close-real-db-reopen',
      operationId: receipt.operationId, nodeId: receipt.nodeId, runId: receipt.runId, artifactId: receipt.artifactId,
      oldConnectionClosed: true, frozenRecipe: true, nativeImageEditInputs: 2,
      original: { sha256: f.output.contentHash, sizeBytes: f.output.sizeBytes, width: 480, height: 640 },
      preparedOriginals: 3, projectRoots: 4, temporaryOperationRoots: 0,
      realRuntimeRegistrations: f.counts().register, runs: facts.runs, artifacts: facts.artifacts, selections: facts.selections,
      claims: facts.claims, events: facts.events, providerCalls: f.providerCall.mock.calls.length, usageRecords: facts.usageRecords,
      sameOperationReplays: 'Passed', osKill: 'Unrun', actualApp: 'Unrun', supplierApi: 'Unrun',
    }))
    f.complete()
  }, 20_000)
})
