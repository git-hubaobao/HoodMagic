import { trackOpenedMediaSessions } from './MediaSessionTestSupport'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { createPrimaryWorkflow, type CanvasCatalogModelCapability } from '@hoodmagic/video-core'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { createCanvasMediaGeneration } from './CanvasMediaWindowGeneration'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CanvasMediaWindowDraft, CanvasMediaWindowSession, OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import { CanvasMediaWindowService, canvasMediaFail, type CanvasMediaWindowJournal, type ResolvedCanvasMedia } from './CanvasMediaWindowService'
import { canvasMediaTargetFingerprint } from './CanvasMediaWindowSource'
import { composerInputsForNode, primaryVideoComposerInput } from '../../../renderer/src/features/canvas/components/canvasNodeComposerInputs'

describe('independent Canvas editor real semantic graph / Main compiler integration', () => {
  async function fixture(workflowOwnerId = 'canvas') {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-media-window-integration', randomUUID())
    const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
    const original = await repository.getPrimaryWorkflow(workflowOwnerId, (id, time) => ({ ...createPrimaryWorkflow(id, time), nodes: [], edges: [] }))
    const sourceNode = { id: 'source', type: 'image_generation', position: { x: 30, y: 40 }, data: { label: 'Image', providerProfileId: 'profile', modelConfigId: 'model', prompt: 'original unchanged', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1 } } as const
    const seeded = await repository.applyCanvasCommand({ commandId: 'seed', workflowId: original.id, expectedGraphRevision: original.revision, operations: [{ type: 'add_nodes', nodes: [sourceNode] }] })
    const sourceNodeId = seeded.nodeIdentityAssignments[0]!.permanentNodeId
    const inputStore = new ManagedImageInputStore(directory)
    const sourceBytes = await sharp({ create: { width: 8, height: 12, channels: 4, background: '#123456' } }).png().toBuffer()
    const sourceDescriptor = await inputStore.put(sourceBytes)
    const source: ResolvedCanvasMedia = { kind: 'image', revision: sourceDescriptor.contentHash, mediaUrl: `hoodmagic-image://generation-content/${sourceDescriptor.contentHash}`, title: '', availability: 'available', workflowRevision: 1, width: 8, height: 12, bytes: sourceBytes, mimeType: 'image/png' }
    const request: OpenCanvasMediaWindowRequest = { workspaceItemId: 'canvas', workflowId: original.id, nodeId: sourceNodeId, source: { kind: 'generation_artifact', runId: 'v1', artifactId: 'a1' }, target: { kind: 'derived' }, initialMode: 'edit' }
    const draft: CanvasMediaWindowDraft = { kind: 'image', modelConfigId: 'model', prompt: 'edit V1 pixels', size: '1024x1024', quality: 'auto', outputFormat: 'png' }
    const startCanvas = vi.fn(async (command: any) => ({ id: randomUUID(), commandId: command.commandId, workflowId: command.workflowId, nodeId: command.nodeId, status: 'accepted', artifactIds: [], owner: command.owner }))
    const host = { startCanvas, queries: { getRun: vi.fn(), getArtifacts: vi.fn(async () => []), getSelection: vi.fn(), listNodeRuns: vi.fn(async () => ({ items: [] })) } }
    const core = {
      getImageGenerationRuntime: () => ({ persistInput: async (input: any) => ({ kind: 'managed_input', ...await inputStore.put(input.bytes, { expectedMimeType: input.expectedMimeType }) }) }),
      resolveManagedImageInput: (hash: string) => inputStore.resolve(hash), lookupImageArtifact: vi.fn(), resolveAuthoritativeImageAsset: vi.fn(),
      readVideoToolData: async () => ({ workspaceItems: [{ kind: 'canvas', id: 'canvas', workflowOwnerId }], assetCache: { items: [] } }),
      getMediaConfigurationV5Service: () => ({
        resolveRuntimeBinding: async () => ({ providerProfileId: 'profile' }),
        listRendererGenerationRuntimeCatalog: async () => ({ models: [{ modelConfigId: 'model', mediaKind: 'image', readiness: 'ready', surfaces: { canvas: 'ready', chat: 'ready' }, capabilities: { referenceImage: true, maskedEdit: true, supportedSizes: ['1024x1024'], supportedQualities: ['auto'], supportedFormats: ['png'] } }] }),
      }),
    } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
    let capability: CanvasCatalogModelCapability = { providerId: 'profile', modelId: 'upstream', modelConfigId: 'model', outputMediaKind: 'image', acceptedInputMediaKinds: ['image'], imageSizing: { supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024' }, executionConfiguration: { capabilities: { text_to_image: true, image_to_image: true, edit: true, variation: false } } }
    const generation = createCanvasMediaGeneration({ core, workflows, resolveSource: async () => source, resolveCapability: async () => capability })
    return { generation, request, source, draft, repository, startCanvas, core, host, getCapability: () => capability, setCapability: (value: CanvasCatalogModelCapability) => { capability = value } }
  }
  function windowService(f: Awaited<ReturnType<typeof fixture>>) {
    const journals = new Map<string, CanvasMediaWindowJournal>(), events: CanvasMediaWindowSession[] = []
    const environment: { theme: 'light' | 'dark'; language: 'en' | 'zh' } = { theme: 'dark', language: 'zh' }
    let tail = Promise.resolve()
    const service = new CanvasMediaWindowService({
      ...f.generation,
      resolveSource: async intent => {
        const graph = await f.repository.getWorkflow(intent.workflowId)
        if (intent.target.kind !== 'existing') return { ...f.source, workflowRevision: graph.revision }
        const targetNodeId = intent.target.nodeId
        const target = graph.nodes.find(node => node.id === targetNodeId)
        if (!target) return canvasMediaFail('The established editor target is unavailable.')
        return { ...f.source, workflowRevision: graph.revision, targetFingerprint: canvasMediaTargetFingerprint(graph, target) }
      },
      readEnvironment: async () => ({ ...environment, models: [] }),
      loadJournal: async key => structuredClone(journals.get(key)),
      mutateJournal: (key, update) => {
        const operation = tail.then(() => {
          const value = update(structuredClone(journals.get(key)))
          journals.set(key, structuredClone(value)); return structuredClone(value)
        })
        tail = operation.then(() => {}, () => {}); return operation
      },
      publish: (_child, session) => { events.push(structuredClone(session)) },
      exportOriginal: async () => ({ cancelled: true }), captureAnnotation: vi.fn(), loadAnnotation: vi.fn(), saveAnnotation: vi.fn(),
    })
    const sessions = trackOpenedMediaSessions(service)
    return { service, journals, events, environment, sessions }
  }
  it('publishes only the real graph-assigned target after pending admission, then keeps progress/preferences events on that immutable pin', async () => {
    const f = await fixture(), window = windowService(f)
    let release!: () => void
    const gate = new Promise<void>(resolveGate => { release = resolveGate })
    f.startCanvas.mockImplementation(async command => {
      await gate
      return { id: randomUUID(), commandId: command.commandId, workflowId: command.workflowId, nodeId: command.nodeId, status: 'accepted', artifactIds: [], owner: command.owner }
    })
    await window.service.open(1, f.request)
    const pending = window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'first', draft: f.draft })
    await vi.waitFor(() => expect(f.startCanvas).toHaveBeenCalledTimes(1))
    const actualNodeId = f.startCanvas.mock.calls[0]![0].nodeId as string
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    expect(graph.nodes.some(node => node.id === actualNodeId)).toBe(true)
    expect(actualNodeId).toMatch(/^image-/u)
    const privateCommand = [...window.journals.values()][0]!.commands!.first!.command
    expect(privateCommand.targetNodeId).toMatch(/^canvas-media-edit-/u)
    expect(privateCommand.targetNodeId).not.toBe(actualNodeId)
    const submitting = window.events.find(event => event.submission?.status === 'submitting')
    expect(submitting?.targetNodeId).toBeUndefined()
    expect(submitting?.submission?.nodeId).toBeUndefined()
    window.environment.theme = 'light'; window.environment.language = 'en'
    await window.service.synchronize()
    expect(window.events.at(-1)).toMatchObject({ theme: 'light', language: 'en', submission: { status: 'submitting' } })
    expect(window.events.at(-1)?.targetNodeId).toBeUndefined()
    release()
    expect(await pending).toMatchObject({ status: 'accepted', nodeId: actualNodeId })
    const accepted = window.events.at(-1)!
    expect(accepted).toMatchObject({ targetNodeId: actualNodeId, submission: { status: 'accepted', nodeId: actualNodeId } })
    const run = await f.startCanvas.mock.results[0]!.value
    f.host.queries.listNodeRuns.mockResolvedValue({ items: [{ ...run, status: 'running' }] } as never)
    await window.service.synchronize()
    expect(window.events.at(-1)).toMatchObject({ targetNodeId: actualNodeId, theme: 'light', language: 'en', submission: { runStatus: 'running', nodeId: actualNodeId } })
    expect(window.events.every(event => !event.targetNodeId || event.targetNodeId === actualNodeId)).toBe(true)
    const ownedGraph = await f.repository.getWorkflow(graph.id)
    const target = ownedGraph.nodes.find(node => node.id === actualNodeId)
    if (target?.type !== 'image_generation') throw new Error('Assigned target is missing.')
    await f.repository.applyCanvasCommand({ commandId: 'foreign-authored-edit', workflowId: graph.id, expectedGraphRevision: ownedGraph.revision,
      operations: [{ type: 'replace_nodes', nodes: [{ ...target, data: { ...target.data, prompt: 'another surface authored this' } }] }] })
    await window.service.synchronize()
    expect((await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'conflicting-edit', draft: { ...f.draft, prompt: 'must not overwrite' } })).status).toBe('failed')
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
    expect((await f.repository.getWorkflow(graph.id)).nodes.find(node => node.id === actualNodeId)?.data).toHaveProperty('prompt', 'another surface authored this')
  })
  it('leaves no phantom target after first preflight rejection, so Save and a corrected retry can use the actual graph factory', async () => {
    const f = await fixture(), window = windowService(f), admittedCapability = f.getCapability()
    await window.service.open(1, f.request)
    f.setCapability({ providerId: 'profile', modelId: 'model', outputMediaKind: 'image', acceptedInputMediaKinds: [], imageSizing: { supportedSizes: [] } })
    const rejected = await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'rejected', draft: f.draft })
    expect(rejected.status).toBe('failed')
    expect(rejected.nodeId).toBeUndefined()
    expect((await window.service.read(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).targetNodeId).toBeUndefined()
    expect((await f.repository.getWorkflow(f.request.workflowId)).nodes.map(node => node.id)).toEqual([f.request.nodeId])
    const saved = await window.service.save(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { draft: { ...f.draft, prompt: 'corrected retry' } })
    expect(saved.targetNodeId).toBeUndefined()
    f.setCapability(admittedCapability)
    const result = await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'retry', draft: saved.draft })
    expect(result).toMatchObject({ status: 'accepted', nodeId: expect.stringMatching(/^image-/u) })
    expect((await window.service.read(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).targetNodeId).toBe(result.nodeId)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    expect(graph.nodes).toHaveLength(2)
    await f.repository.applyCanvasCommand({ commandId: 'delete-established', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'remove_nodes', nodeIds: [result.nodeId!] }] })
    const removed = await f.repository.getWorkflow(graph.id)
    expect((await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'after-delete', draft: f.draft })).status).toBe('failed')
    expect((await window.service.read(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).targetNodeId).toBe(result.nodeId)
    expect(await f.repository.getWorkflow(graph.id)).toEqual(removed)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
  })
  it('saves new journal drafts after deleting a graph-assigned editor without acknowledging its fingerprint or recreating it', async () => {
    const f = await fixture(), window = windowService(f)
    await window.service.open(1, f.request)
    const accepted = await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'first', draft: f.draft })
    const [key, established] = [...window.journals.entries()][0]!
    expect(established.targetFingerprint).toEqual(expect.any(String))
    expect(established.commands?.first?.command).toMatchObject({ targetNodeId: accepted.nodeId, targetMustExist: true })
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    await f.repository.applyCanvasCommand({ commandId: 'delete-save-target', workflowId: graph.id, expectedGraphRevision: graph.revision,
      operations: [{ type: 'remove_nodes', nodeIds: [accepted.nodeId!] }] })
    const removed = await f.repository.getWorkflow(graph.id)
    expect(removed.nodes.map(node => node.id)).toEqual([f.request.nodeId])
    const authored = { ...f.draft, prompt: 'new work kept after established target deletion' }
    window.service.markDirty(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { dirty: true })
    const saved = await window.service.save(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { draft: authored, expectedDraftRevision: established.draftRevision })
    expect(saved).toMatchObject({ draft: authored, draftRevision: established.draftRevision + 1, targetNodeId: accepted.nodeId, availability: 'available' })
    expect(window.journals.get(key)).toEqual({ ...established, draft: authored, draftRevision: established.draftRevision + 1, sourceChanged: false })
    expect(window.service.isDirty(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).toBe(false)
    expect(await f.repository.getWorkflow(graph.id)).toEqual(removed)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
    window.service.markDirty(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { dirty: true })
    await expect(window.service.save(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { draft: { ...f.draft, prompt: 'stale authored copy' }, expectedDraftRevision: established.draftRevision })).rejects.toThrow(/conflict/i)
    expect(window.service.isDirty(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).toBe(true)
    expect(window.journals.get(key)?.draft).toEqual(authored)
    await expect(window.service.save(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { draft: { ...authored, outputFormat: 'invalid' }, expectedDraftRevision: saved.draftRevision })).rejects.toThrow(/parameters/i)
    expect(window.service.isDirty(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).toBe(true)
    expect(window.journals.get(key)?.draftRevision).toBe(saved.draftRevision)
    expect(window.journals.get(key)?.draft).toEqual(authored)
    const result = await window.service.submit(window.sessions[0]!.owner, window.sessions[0]!.sessionId, { commandId: 'after-delete-save', draft: saved.draft, expectedDraftRevision: saved.draftRevision })
    expect(result).toMatchObject({ status: 'failed', nodeId: accepted.nodeId })
    const rejected = window.journals.get(key)!
    expect(rejected.targetNodeId).toBe(accepted.nodeId)
    expect(rejected.targetFingerprint).toBe(established.targetFingerprint)
    expect(rejected.commands?.['after-delete-save']?.command).toMatchObject({ targetNodeId: accepted.nodeId, targetMustExist: true, targetFingerprint: established.targetFingerprint })
    expect((await window.service.read(window.sessions[0]!.owner, window.sessions[0]!.sessionId)).draft).toEqual(authored)
    expect(await f.repository.getWorkflow(graph.id)).toEqual(removed)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
  })
  it.each(['canvas', 'legacy-canvas-owner'])('persists image + mask inputs then uses the native Canvas generation snapshot with owner %s', async ownerId => {
    const f = await fixture(ownerId)
    await f.generation.validateDraft(f.request, f.source, f.draft, true)
    const command = { commandId: 'run-1', graphCommandId: 'graph-1', targetNodeId: 'derived' }
    const result = await f.generation.submit(f.request, f.source, f.draft, command)
    expect(result).toMatchObject({ status: 'accepted', workflowId: f.request.workflowId })
    expect(result.nodeId).not.toBe('derived')
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    expect(graph.nodes.find(node => node.id === f.request.nodeId)?.data).toHaveProperty('prompt', 'original unchanged')
    const editor = graph.nodes.find(node => node.id === result.nodeId)
    expect(editor?.type).toBe('image_generation')
    if (editor?.type !== 'image_generation') throw new Error('Editor missing')
    expect(editor.data.functionMode).toBe('image_editor'); expect(editor.data.imageEditorSource).toEqual({ sourceNodeId: result.nodeId })
    expect(editor.data.invocationInputs).toHaveLength(2)
    expect(editor.data.invocationInputs?.[0]).toMatchObject({ role: 'image', contentHash: f.source.revision, width: 8, height: 12 })
    expect(editor.data.invocationInputs?.[1]).toMatchObject({ role: 'mask', width: 8, height: 12 })
    const started = f.startCanvas.mock.calls[0]![0]
    expect(started.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas', workflowId: f.request.workflowId, nodeId: result.nodeId })
    expect(graph.projectId).toBe(ownerId)
    expect(graph.id).toBe(createPrimaryWorkflow(ownerId).id)
    expect(started.inputSnapshot.mode.type).toBe('edit')
    expect(started.inputSnapshot.mode.image.contentHash).toBe(f.source.revision)
    expect(started).toHaveProperty('graphSnapshot')
  })
  it('preflight rejects before any derived node appears and wrong mask dimensions never persist a node', async () => {
    const f = await fixture()
    f.setCapability({ providerId: 'profile', modelId: 'model', outputMediaKind: 'image', acceptedInputMediaKinds: [], imageSizing: { supportedSizes: [] } })
    await expect(f.generation.submit(f.request, f.source, f.draft, { commandId: 'run', graphCommandId: 'graph', targetNodeId: 'derived' })).rejects.toThrow()
    expect((await f.repository.getWorkflow(f.request.workflowId)).nodes.map(node => node.id)).toEqual([f.request.nodeId])
    const mask = await sharp({ create: { width: 4, height: 4, channels: 4, background: '#fff' } }).png().toBuffer()
    await expect(f.generation.validateDraft(f.request, f.source, { ...f.draft, mask: { base64: mask.toString('base64'), mimeType: 'image/png' } }, true)).rejects.toThrow(/dimensions/i)
    expect(f.startCanvas).not.toHaveBeenCalled()
  })
  it('keeps unrelated graph edits and rejects concurrent target authored field conflicts', async () => {
    const f = await fixture()
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    const other = await f.repository.applyCanvasCommand({ commandId: 'unrelated', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'other', type: 'prompt', position: { x: 5, y: 8 }, data: { label: 'other', text: 'keep' } }] }] })
    const submitted = await f.generation.submit(f.request, f.source, f.draft, { commandId: 'run', graphCommandId: 'graph', targetNodeId: 'derived' })
    const next = await f.repository.getWorkflow(f.request.workflowId)
    expect(next.nodes.some(node => node.id === other.nodeIdentityAssignments[0]!.permanentNodeId)).toBe(true)
    await expect(f.generation.submit({ ...f.request, target: { kind: 'existing', nodeId: submitted.nodeId! } }, f.source, f.draft, { commandId: 'another', graphCommandId: 'another-graph', targetNodeId: submitted.nodeId!, targetFingerprint: 'wrong' })).rejects.toThrow(/conflict/i)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
  })
  it.each(['fingerprint', 'previous_admission'] as const)('fails closed when a previously derived permanent target was deleted (%s); a new command cannot recreate it', async admission => {
    const f = await fixture()
    const first = await f.generation.submit(f.request, f.source, f.draft, { commandId: 'first-run', graphCommandId: 'first-graph', targetNodeId: 'derived' })
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    const target = graph.nodes.find(node => node.id === first.nodeId)!
    const targetFingerprint = canvasMediaTargetFingerprint(graph, target)
    await f.repository.applyCanvasCommand({ commandId: 'delete-editor', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'remove_nodes', nodeIds: [target.id] }] })
    const removed = await f.repository.getWorkflow(graph.id)
    await expect(f.generation.submit(f.request, f.source, { ...f.draft, prompt: 'second edit' }, {
      commandId: 'second-run', graphCommandId: 'second-graph', targetNodeId: target.id,
      ...(admission === 'fingerprint' ? { targetFingerprint } : { targetMustExist: true }),
    })).rejects.toThrow(/removed|unavailable/i)
    expect(await f.repository.getWorkflow(graph.id)).toEqual(removed)
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
  })
  it('keeps the Main-resolved asset preview on a real generated editor without Renderer asset library context', async () => {
    const f = await fixture(), modelId = 'doubao-seedance-2-5-260628'
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    const primarySource = { kind: 'asset' as const, assetId: 'asset-original' }
    const mediaUrl = 'hoodmagic-media://artifact/asset-original'
    const asset = { id: primarySource.assetId, assetType: 'Video', status: 'Active', name: 'Original video',
      assetUrl: `asset://${primarySource.assetId}`, url: mediaUrl, contentHash: f.source.revision,
      width: 8, height: 12, videoInputMediaFacts: { durationSeconds: 4, width: 8, height: 12 } }
    await f.repository.applyCanvasCommand({ commandId: 'asset-video-source', workflowId: graph.id,
      expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{
        id: f.request.nodeId, type: 'video_asset', position: { x: 30, y: 40 },
        data: { assetId: asset.id, assetUrl: asset.assetUrl, previewUrl: mediaUrl, name: asset.name, status: 'Active', namespace: 'hoodmagic' },
      }] }] })
    Object.assign(f.source, { kind: 'video', primarySource, mediaUrl, durationSeconds: 4, sourceNodeId: f.request.nodeId })
    Object.assign(f.core, { readVideoToolData: async () => ({
      workspaceItems: [{ kind: 'canvas', id: 'canvas', workflowOwnerId: 'canvas' }], assetCache: { items: [asset] },
    }), getMediaConfigurationV5Service: () => ({
      listRendererGenerationRuntimeCatalog: async () => ({ models: [{ modelConfigId: 'model', mediaKind: 'video',
        readiness: 'ready', surfaces: { canvas: 'ready' }, capabilities: { operations: { edit: 'ready' },
          annotationEditing: true, supportedResolutions: ['720p'], supportedRatios: ['adaptive'], outputFormats: ['mp4'],
          durationMin: 4, durationMax: 30, inputRules: { editDurationFollowsSource: true, operationRatioFollowsSource: { edit: true } } } }] }),
    }) })
    f.setCapability({ providerId: 'profile', modelId, modelConfigId: 'model', outputMediaKind: 'video',
      acceptedInputMediaKinds: ['video', 'image'], videoOperations: { reference: 'ready', edit: 'ready' }, annotationEditing: true })
    const request: OpenCanvasMediaWindowRequest = { ...f.request, source: primarySource }
    const draft: CanvasMediaWindowDraft = { kind: 'video', operationDraft: {
      source: primarySource, modelConfigId: 'model', prompt: 'Edit the fixed local asset', duration: -1,
      resolution: '720p', aspectRatio: 'adaptive', direction: 'forward', outputFormat: 'mp4',
    } }
    const result = await f.generation.submit(request, f.source, draft, {
      commandId: 'asset-video-run', graphCommandId: 'asset-video-graph', targetNodeId: 'derived-asset-video',
    })
    const saved = await f.repository.getWorkflow(graph.id)
    const editor = saved.nodes.find(node => node.id === result.nodeId)
    if (editor?.type !== 'video_generation') throw Error('Generated semantic editor is missing')
    const context = { runsByNodeId: new Map(), videoGenerationViews: new Map() }
    const primary = primaryVideoComposerInput(composerInputsForNode(saved, editor.id, 'en', context), editor)
    expect(primary).toMatchObject({ kind: 'Video', identity: `asset:${asset.id}`, previewUrl: mediaUrl })
    expect(primary?.unavailable).toBeUndefined()
    expect(editor.data.primarySource).toEqual(primarySource)
    expect(editor.data.sourceAsset).toMatchObject({ assetId: asset.id, assetUrl: `asset://${asset.id}`, previewUrl: mediaUrl })
    expect(f.startCanvas).toHaveBeenCalledTimes(1)
    expect(f.startCanvas.mock.calls[0]![0].configurationSnapshot.primarySource).toEqual(primarySource)
  })
  it('compiles a pinned native video primary reference and annotation into the standard Canvas edit graph command', async () => {
    const f = await fixture(), modelId = 'doubao-seedance-2-5-260628'
    const graph = await f.repository.getWorkflow(f.request.workflowId)
    await f.repository.applyCanvasCommand({ commandId: 'video-source', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{ id: f.request.nodeId, type: 'video_generation', position: { x: 30, y: 40 }, data: { label: 'Video', modelConfigId: 'model', prompt: 'fixed V1', resolution: '720p', ratio: '16:9', duration: 4, generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false } }] }] })
    const primarySource = { kind: 'generation_artifact' as const, runId: 'v1', artifactId: 'a1' }
    Object.assign(f.source, { kind: 'video', primarySource, durationSeconds: 4, sourceNodeId: f.request.nodeId })
    const annotation = { id: 'a'.repeat(64), version: 1, sourceRevision: f.source.revision }
    vi.mocked(f.host.queries.getRun).mockResolvedValue({ id: 'v1', workflowId: graph.id, nodeId: f.request.nodeId, mediaKind: 'video', status: 'succeeded', artifactIds: ['a1'] } as never)
    vi.mocked(f.host.queries.getArtifacts).mockResolvedValue([{ id: 'a1', runId: 'v1', workflowId: graph.id, nodeId: f.request.nodeId, mediaKind: 'video', role: 'video_output', availability: 'available', contentIdentity: `sha256:${f.source.revision}`, locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/a1' }, metadata: { contentHash: f.source.revision, mimeType: 'video/mp4', sizeBytes: 100, width: 1280, height: 720, durationMs: 4000 } }] as never)
    Object.assign(f.core, { getVideoAnnotationService: () => ({ load: async () => ({ source: primarySource, reference: annotation }) }), getMediaConfigurationV5Service: () => ({
      listRendererGenerationRuntimeCatalog: async () => ({ models: [{ modelConfigId: 'model', mediaKind: 'video', readiness: 'ready', surfaces: { canvas: 'ready' }, capabilities: { operations: { edit: 'ready' }, annotationEditing: true, supportedResolutions: ['720p'], supportedRatios: ['adaptive'], outputFormats: ['mp4'], durationMin: 4, durationMax: 30, inputRules: { editDurationFollowsSource: true, operationRatioFollowsSource: { edit: true } } } }] }),
    }) })
    f.setCapability({ providerId: 'profile', modelId, modelConfigId: 'model', outputMediaKind: 'video', acceptedInputMediaKinds: ['video', 'image'], videoOperations: { reference: 'ready', edit: 'ready' }, annotationEditing: true })
    const draft: CanvasMediaWindowDraft = { kind: 'video', operationDraft: { source: primarySource, modelConfigId: 'model', prompt: 'edit only the pinned V1', duration: -1, resolution: '720p', aspectRatio: 'adaptive', direction: 'forward', outputFormat: 'mp4', annotationDocument: annotation, editRange: { startSeconds: 1, endSeconds: 3 } } }
    const inherited: CanvasMediaWindowDraft = { ...draft, operationDraft: { ...draft.operationDraft, aspectRatio: '16:9', duration: 5 } }
    expect(await f.generation.validateDraft(f.request, f.source, inherited, true)).toMatchObject({ operationDraft: { aspectRatio: 'adaptive', duration: -1 } })
    for (const durationSeconds of [undefined, 0, 3.99, 30.01]) {
      await expect(f.generation.validateDraft(f.request, { ...f.source, durationSeconds }, draft, true)).rejects.toThrow()
    }
    expect(await f.generation.validateDraft(f.request, { ...f.source, durationSeconds: undefined }, inherited, false)).toEqual(inherited)
    await f.generation.validateDraft(f.request, f.source, draft, true)
    const result = await f.generation.submit(f.request, f.source, draft, { commandId: 'video-run', graphCommandId: 'video-graph', targetNodeId: 'derived-video' })
    const command = f.startCanvas.mock.calls[0]![0]
    expect(command.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas', workflowId: graph.id, nodeId: result.nodeId })
    expect(command.configurationSnapshot).toMatchObject({ generationMode: 'edit', primarySource, annotationDocument: annotation, editRange: { startSeconds: 1, endSeconds: 3 } })
    expect(command.inputSnapshot.references).toEqual([expect.objectContaining({ kind: 'generation_artifact', runId: 'v1', artifactId: 'a1', contentHash: f.source.revision, mediaKind: 'video' })])
    const saved = await f.repository.getWorkflow(graph.id)
    expect(saved.edges).toEqual([expect.objectContaining({ sourceNodeId: f.request.nodeId, targetNodeId: result.nodeId, binding: { mode: 'pinned', sourceNodeId: f.request.nodeId, runId: 'v1', artifactId: 'a1' } })])
  })
})
