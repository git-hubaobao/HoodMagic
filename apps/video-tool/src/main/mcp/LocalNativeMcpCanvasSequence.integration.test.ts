import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { createCanvasPrimaryWorkflow, editSequenceDurationMs, type AssetItem, type CanvasCommandResult, type WorkflowDocument,
  type WorkflowEditSequenceNode, type WorkflowVideoAssetNode } from '@hoodmagic/video-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import type { CanvasLocalMediaReceipt } from '../../shared/ipc/canvasLocalMedia'
import { createMainCanvasLocalMedia } from '../bootstrap/MainCanvasLocalMedia'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { CreativeExtensions } from '../creative/CreativeExtensions'
import { CreativeHarnessService } from '../creative/CreativeHarnessService'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { createProductionBusinessPorts } from '../creative/tools/createProductionBusinessPorts'
import { prepareNativeCanvasSequence } from '../creative/tools/NativeCanvasSequence'
import { LocalVideoMediaService } from '../videos/LocalVideoMediaService'
import { SequenceRenderService } from '../videos/SequenceRenderService'
import { probeNativeSequenceVideo, resolveNativeSequenceVideoSource } from '../videos/NativeSequenceVideoProbe'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import type { CanvasLocalMediaService } from '../workflows/CanvasLocalMediaService'
import { canvasLocalMediaGateway } from '../workflows/CanvasLocalMediaGateway'
import { WorkflowInstanceRunner } from '../workflows/WorkflowInstanceRunner'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { LocalNativeMcpService } from './LocalNativeMcpService'

const tool = { create: 'canvas_sequence_create', read: 'canvas_read', patch: 'canvas_sequence_patch', undo: 'canvas_undo', redo: 'canvas_redo', render: 'canvas_render_sequence', renderRead: 'canvas_render_sequence_read', recipe: 'canvas_run_local_media_recipe', recipeRead: 'canvas_run_local_media_recipe_read' } as const
const tokenMeta = (token: string) => ({ 'hoodmagic/operationToken': token })
const operationId = (clientId: string, token: string) => 'native-mcp:' + createHash('sha256').update(JSON.stringify([clientId, token])).digest('hex')
const temporary = resolve('../../tmp')
const require = createRequire(import.meta.url)
type FixtureVideo = { label: string; file: string; contentHash: string; durationMs: number }
const videoFixture = require('../../../../../scripts/canvas-timeline-p0-fixtures.cjs') as {
  createVideos(directory: string, appRequire: NodeRequire): Promise<{ fixtures: FixtureVideo[] }>
}
const disposers: (() => Promise<unknown>)[] = []
const sequenceNode = (workflow: WorkflowDocument): WorkflowEditSequenceNode => {
  const nodes = workflow.nodes.filter(node => node.type === 'edit_sequence')
  expect(nodes).toHaveLength(1)
  return nodes[0]!
}

const sequenceGuards = (graph: WorkflowDocument) => {
  const node = sequenceNode(graph)
  return { workflowId: graph.id, expectedGraphRevision: graph.revision, nodeId: node.id, expectedSequenceRevision: node.data.sequence.revision }
}
const patchArgs = (graph: WorkflowDocument, outMs: number) => ({
  ...sequenceGuards(graph), edits: [{ clipId: sequenceNode(graph).data.sequence.tracks[0]!.clips[1]!.id, outMs }],
})
const renderArgs = (graph: WorkflowDocument) => {
  const node = sequenceNode(graph)
  return { workflowId: graph.id, nodeId: node.id, expectedGraphRevision: graph.revision, expectedSequenceRevision: node.data.sequence.revision,
    width: 160, height: 90, frameRate: { numerator: 24, denominator: 1 } }
}
const recipeArgs = (graph: WorkflowDocument) => ({ workflowId: graph.id, nodeId: graph.nodes.find(node => node.type === 'local_media_recipe')!.id,
  expectedGraphRevision: graph.revision })
const renderResult = (reply: Awaited<ReturnType<Client['callTool']>>) => {
  expect(reply.isError, JSON.stringify(reply.structuredContent)).not.toBe(true)
  return (reply.structuredContent as unknown as CreativeToolReceipt).result as CanvasLocalMediaReceipt | null
}
const readResult = (reply: Awaited<ReturnType<Client['callTool']>>) => {
  expect(reply.isError, JSON.stringify(reply.structuredContent)).not.toBe(true)
  expect(reply.structuredContent).toMatchObject({ tool: tool.read, execution: 'succeeded', effect: 'none' })
  return (reply.structuredContent as unknown as CreativeToolReceipt).result as WorkflowDocument
}
const expectRejection = (reply: Awaited<ReturnType<Client['callTool']>>, code: string) => {
  expect(reply.isError).toBe(true)
  expect(reply.structuredContent).toMatchObject({ execution: 'rejected', effect: 'none', diagnostics: [expect.objectContaining({ code, effect: 'none' })] })
}

async function fixture(videoFiles: FixtureVideo[], simulatedMedia?: Pick<CanvasLocalMediaService, 'start' | 'get'>) {
  const f = await templateServiceTestFixture()
  disposers.push(() => f.close())
  const projects = new CreativeProjectService(f.store, f.data)
  const assets: AssetItem[] = videoFiles.map(({ label, file, contentHash }, i) => ({
    id: 'mcp-video-' + (i + 1), name: label, assetUrl: 'hoodmagic-test://video/' + (i + 1), localFilePath: file,
    assetType: 'Video', status: 'Active', sourceType: 'local_file', libraryKind: 'local', contentHash,
  }))
  await f.data.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, ...assets] } }))
  const readAsset = async (id: string) => (await f.data.readStrict()).assetCache.items.find(asset => asset.id === id)
  const media = { findAsset: readAsset, managed: f.library.managed }
  const repository = new WorkflowRepository({ dataDirectory: f.dataDirectory, canvasMutationBatch: false,
    assertProjectExists: id => f.data.assertExistingWorkflowOwner(id), frameInputValidation: {
      resolveSequenceSource: async (workflow, nodeId) => {
        const { filePath: _filePath, ...source } = await resolveNativeSequenceVideoSource(workflow, { workflowId: workflow.id, nodeId }, media)
        return source
      },
      resolveSequenceOutput: async (workflow, nodeId, ref, requireCurrent) => {
        const { filePath: _filePath, ...source } = await localMedia.resolveSequenceOutput(workflow, nodeId, ref, requireCurrent)
        return source
      },
      getAsset: readAsset, getRun: f.notCalled, getArtifacts: f.notCalled,
      verifyAssetIdentity: f.notCalled, verifyArtifactIdentity: f.notCalled,
    },
  })
  const core = {
    readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getVideoToolDataDir: () => f.dataDirectory,
    getGenerationStorageRuntime: () => ({ workbenchStore: f.store }),
    getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository } as unknown as MainWorkflowRuntime
  const chatText = new ChatTextService({ store: f.store, chatExists: f.notCalled })
  const credentials = new Map<string, string>()
  const credentialStore = {
    get: async (id: string) => credentials.get(id), set: async (id: string, token: string) => { credentials.set(id, token) },
    delete: async (id: string) => { credentials.delete(id) },
  }
  const localMedia = createMainCanvasLocalMedia(core, repository)
  disposers.push(() => localMedia.dispose())
  const runner = new WorkflowInstanceRunner({ dataDirectory: f.dataDirectory, media: localMedia, avMedia: localMedia,
    resolveInstance: async () => undefined, assertOwner: f.notCalled, readWorkflow: id => repository.getWorkflow(id) })
  const gateway = canvasLocalMediaGateway(f.dataDirectory, localMedia, runner, f.notCalled)
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, canvasLocalMedia: simulatedMedia ?? gateway })
  const harness = new CreativeHarnessService({ projects, ports, animation: {} as AnimationApi, directory: join(f.root, 'creative'),
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: credentialStore }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  })
  disposers.push(() => harness.close())
  await harness.initialize()
  const settings = await harness.settings()
  await harness.request({ type: 'saveSettings', operationId: 'mcp-timeline-automatic-local-review', expectedRevision: settings.revision,
    settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const mcp = new LocalNativeMcpService({ projects, credentials: credentialStore, port: {
    catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input),
    inspect: (binding, id) => harness.inspectExternalOperation(binding, id), context: binding => harness.externalContext(binding),
  } })
  disposers.push(() => mcp.close())
  await mcp.initialize()
  expect(await mcp.status()).toMatchObject({ enabled: false, listening: false })
  const status = await mcp.request({ type: 'localMcpConfigure', operationId: 'mcp-timeline-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
  const endpoint = new URL(status.endpoint!)
  expect(endpoint.hostname).toBe('127.0.0.1')

  async function createProject(label: string) {
    return await projects.createProject({ operationId: 'project-' + label, title: label, creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  }
  const owner = await createProject('timeline-owner')
  const nodes: WorkflowVideoAssetNode[] = assets.map((asset, i) => ({ id: 'source-' + (i + 1), type: 'video_asset',
    position: { x: 0, y: 120 * i }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'hoodmagic' } }))
  const createCanvas = async (project: typeof owner, key: string, sources: WorkflowVideoAssetNode[]) => {
    const canvas = await projects.createTask({ ...project, operationId: key, kind: 'canvas', title: key }) as { workspaceItemId: string }
    const canvasOwnerId = await projects.canvasWorkflowOwnerId(canvas.workspaceItemId)
    return repository.getPrimaryWorkflow(canvasOwnerId, (projectId, createdAt) => ({ ...createCanvasPrimaryWorkflow(projectId, createdAt), nodes: sources }))
  }
  const initial = await createCanvas(owner, 'mcp-timeline-canvas', nodes)
  const createArgs = { workflowId: initial.id, expectedGraphRevision: initial.revision, name: 'Five second opening', clips: [
    { nodeId: nodes[0]!.id, inMs: 0, outMs: 2000 }, { nodeId: nodes[1]!.id, inMs: 2000, outMs: 5000 },
  ] }
  const readDisk = () => new WorkflowRepository({ dataDirectory: f.dataDirectory }).getWorkflow(initial.id)
  const createHumanTimeline = async () => {
    const commandId = 'mcp-timeline-human-create'
    const command = await prepareNativeCanvasSequence({ ...createArgs, commandId, scope: { ...owner, operationId: commandId } }, initial, media)
    return (await repository.applyCanvasCommand(command)).workflow
  }
  const saveHumanRecipe = async () => (await repository.applyCanvasCommand({ commandId: 'save-frame-recipe', workflowId: initial.id,
    expectedGraphRevision: initial.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'frame-recipe', type: 'local_media_recipe',
      position: { x: 320, y: 0 }, data: { name: 'Frame at 400 ms', recipe: { kind: 'extract_frame', frame: { mode: 'at', atMs: 400 } } } }] },
      { type: 'connect_edges', edges: [{ id: 'frame-input', sourceNodeId: nodes[0]!.id, sourceHandle: 'video',
        targetNodeId: 'frame-recipe', targetHandle: 'localMedia', order: 0 }] }],
  })).workflow
  const connectGranted = async (grant: NativeMcpClientCreated, key: string) => {
    const client = new Client({ name: key, version: '1' }, { capabilities: {} })
    disposers.push(() => client.close())
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: 'Bearer ' + grant.token }, redirect: 'error' } }))
    const read = () => client.callTool({ name: tool.read, arguments: { workflowId: initial.id } })
    const create = (token: string, args = createArgs) => client.callTool({ name: tool.create, arguments: args, _meta: tokenMeta(token) })
    const patch = (token: string, args: ReturnType<typeof sequenceGuards> & { edits: unknown[] }) =>
      client.callTool({ name: tool.patch, arguments: args, _meta: tokenMeta(token) })
    const compensate = (action: 'undo' | 'redo', token: string, graph: WorkflowDocument, sourceOperationId: string) => client.callTool({
      name: tool[action], arguments: { workflowId: graph.id, expectedGraphRevision: graph.revision, sourceOperationId }, _meta: tokenMeta(token),
    })
    const render = (token: string, args: ReturnType<typeof renderArgs>) => client.callTool({ name: tool.render, arguments: args, _meta: tokenMeta(token) })
    const renderRead = (operationId: string, workflowId = initial.id) => client.callTool({ name: tool.renderRead, arguments: { workflowId, operationId } })
    const recipe = (token: string, args: ReturnType<typeof recipeArgs> & Record<string, unknown>) =>
      client.callTool({ name: tool.recipe, arguments: args, _meta: tokenMeta(token) })
    const recipeRead = (operationId: string) => client.callTool({ name: tool.recipeRead, arguments: { workflowId: initial.id, operationId } })
    const inspect = (token: string) => client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
    const revoke = () => mcp.request({ type: 'localMcpRevokeClient', operationId: 'mcp-revoke-' + key, id: grant.client.clientId, expectedRevision: grant.client.revision })
    return { client, grant, read, create, patch, compensate, render, renderRead, recipe, recipeRead, inspect, revoke }
  }
  const connect = async (projectId: string, key: string) => connectGranted(
    await mcp.request({ type: 'localMcpCreateClient', operationId: 'mcp-grant-' + key, name: key, projectId }) as NativeMcpClientCreated, key)
  return { notCalled: f.notCalled, projects, owner, initial, repository, readDisk, createProject, createCanvas, connect, connectGranted, createHumanTimeline, saveHumanRecipe, createArgs, localMedia, managed: f.library.managed, dataDirectory: f.dataDirectory, harness }
}

describe.skipIf(process.platform !== 'win32')('bounded native Canvas timeline over local MCP', () => {
  let directory: string, videoFiles: FixtureVideo[]
  beforeAll(async () => {
    await mkdir(temporary, { recursive: true })
    directory = await mkdtemp(join(temporary, 'native-mcp-timeline-inputs-'))
    videoFiles = (await videoFixture.createVideos(directory, require)).fixtures
  }, 30_000)
  afterEach(async () => { for (const close of disposers.splice(0).reverse()) await close() })
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }) })

  it('discovers the real toolkit and reads and patches an editable timeline shared with Main', async () => {
    const f = await fixture(videoFiles), external = await f.connect(f.owner.projectId, 'timeline-maker')
    const tools = []
    let cursor: string | undefined
    do {
      const page = await external.client.listTools({ cursor })
      tools.push(...page.tools)
      cursor = page.nextCursor
    } while (cursor)
    for (const [action, name] of Object.entries(tool)) {
      const descriptors = tools.filter(candidate => candidate.name === name)
      expect(descriptors).toHaveLength(1)
      expect(descriptors[0]).toMatchObject({ inputSchema: { type: 'object' }, outputSchema: { type: 'object' },
        annotations: { readOnlyHint: action === 'read' || action === 'renderRead' || action === 'recipeRead', openWorldHint: false } })
    }
    const initial = readResult(await external.read())
    expect(initial.nodes.map(node => node.id)).toEqual(f.initial.nodes.map(node => node.id))
    expect(initial.revision).toBe(f.initial.revision)
    await expect(external.client.callTool({ name: tool.create, arguments: f.createArgs })).rejects.toThrow('operationToken')
    expect(await f.readDisk()).toEqual(f.initial)

    const durable = await f.createHumanTimeline(), observed = readResult(await external.read())
    const node = sequenceNode(observed), track = node.data.sequence.tracks[0]!
    expect(observed.revision).toBe(f.initial.revision + 1)
    expect(node).toEqual(sequenceNode(durable))
    expect(node.data.name).toBe(f.createArgs.name)
    expect(track.kind).toBe('video')
    expect(track.clips).toHaveLength(2)
    expect(track.clips).toMatchObject(videoFiles.map((video, index) => ({
      source: { nodeId: f.initial.nodes[index]!.id, assetId: 'mcp-video-' + (index + 1), contentHash: video.contentHash, durationMs: video.durationMs },
      startMs: index ? 2000 : 0, inMs: index ? 2000 : 0, outMs: index ? 5000 : 2000, muted: false,
    })))
    expect(editSequenceDurationMs(node.data.sequence)).toBe(5000)
    expect(observed.edges).toMatchObject(f.initial.nodes.map((source, order) => ({ sourceNodeId: source.id, sourceHandle: 'video',
      targetNodeId: node.id, targetHandle: 'sequenceMedia', order })))
    const handoff = patchArgs(observed, 4600)
    const human = await f.repository.applyCanvasCommand({ commandId: 'native-timeline-human-trim', workflowId: handoff.workflowId,
      expectedGraphRevision: handoff.expectedGraphRevision, operations: [{ type: 'sequence_patch', nodeId: handoff.nodeId,
        expectedSequenceRevision: handoff.expectedSequenceRevision, edits: handoff.edits }] })
    expectRejection(await external.patch('mcp-timeline-patch-stale-graph', handoff), 'canvas_history_revision_conflict')
    expectRejection(await external.patch('mcp-timeline-patch-stale-sequence', { ...handoff, expectedGraphRevision: human.graphRevision }), 'creative_canvas_command_invalid')
    expect(await f.readDisk()).toEqual(human.workflow)

    const refreshed = readResult(await external.read()), token = 'mcp-timeline-patch-002'
    const changed = await external.patch(token, patchArgs(refreshed, 4200))
    expect(changed.isError, JSON.stringify(changed.structuredContent)).not.toBe(true)
    expect(changed.structuredContent).toMatchObject({ tool: tool.patch, execution: 'succeeded', effect: 'committed' })
    expect((await external.inspect(token)).structuredContent).toMatchObject({ state: 'completed', receipt: changed.structuredContent })
    const final = readResult(await external.read()), cold = await f.readDisk()
    const sequence = sequenceNode(final).data.sequence
    expect(final.revision).toBe(human.graphRevision + 1)
    expect(sequence).toEqual({ ...node.data.sequence, revision: node.data.sequence.revision + 2, tracks: [
      { ...track, clips: [track.clips[0], { ...track.clips[1], outMs: 4200 }] },
    ] })
    expect(editSequenceDurationMs(sequence)).toBe(4200)
    expect(final.edges).toEqual(observed.edges)
    expect(sequenceNode(cold)).toEqual(sequenceNode(final))
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it('splits and captions the native sequence and semantically compensates only the original edits', async () => {
    const f = await fixture(videoFiles), external = await f.connect(f.owner.projectId, 'timeline-semantic-history')
    const initial = await f.createHumanTimeline()
    const [first, second] = sequenceNode(initial).data.sequence.tracks[0]!.clips
    const split = { clipId: first!.id, splitAtMs: 750, newClipId: 'mcp-split-right' }
    const cue = { id: 'mcp-opening-cue', startMs: 125, endMs: 1900, text: 'Opening' }
    const caption = { subtitleTrackId: 'mcp-subtitle-track', subtitle: { cues: [cue] } }
    const changedCaption = { ...caption, subtitle: { cues: [{ ...cue, text: 'Human revision' }] } }
    const write = async (token: string, result: Promise<Awaited<ReturnType<Client['callTool']>>>) => {
      const reply = await result
      const id = operationId(external.grant.client.clientId, token)
      expect(reply.isError, JSON.stringify(reply.structuredContent)).not.toBe(true)
      expect(reply.structuredContent).toMatchObject({ operationId: id, execution: 'succeeded', effect: 'committed' })
      return { graph: readResult(await external.read()), id }
    }
    const nativeEdit = (graph: WorkflowDocument, edits: Extract<Parameters<typeof f.repository.applyCanvasCommand>[0]['operations'][number], { type: 'sequence_patch' }>['edits'], commandId: string) => {
      const { nodeId, expectedSequenceRevision } = sequenceGuards(graph)
      return f.repository.applyCanvasCommand({ workflowId: graph.id, expectedGraphRevision: graph.revision, commandId,
        operations: [{ type: 'sequence_patch', nodeId, expectedSequenceRevision, edits }] })
    }

    const splitToken = 'mcp-sequence-split-001'
    const splitResult = await write(splitToken, external.patch(splitToken, { ...sequenceGuards(initial), edits: [split] }))
    const left = { ...first, outMs: 750 }
    const right = { ...first, id: split.newClipId, startMs: 750, inMs: 750 }
    expect(sequenceNode(splitResult.graph).data.sequence.tracks[0]!.clips).toEqual([left, right, second])
    const captionToken = 'mcp-sequence-caption-001'
    const captionResult = await write(captionToken, external.patch(captionToken, { ...sequenceGuards(splitResult.graph), edits: [caption] }))
    expect(sequenceNode(captionResult.graph).data.sequence.tracks[1]?.cues).toEqual([cue])

    const human = await nativeEdit(captionResult.graph, [{ clipId: second!.id, muted: true }], 'human-mute-unrelated')
    const undoSplitToken = 'mcp-sequence-undo-split-001'
    const undoSplit = await write(undoSplitToken, external.compensate('undo', undoSplitToken, human.workflow, splitResult.id))
    expect(sequenceNode(undoSplit.graph).data.sequence.tracks).toMatchObject([
      { clips: [first, { ...second, muted: true }] }, { cues: [cue] },
    ])
    const redoSplitToken = 'mcp-sequence-redo-split-001'
    const redoSplit = await write(redoSplitToken, external.compensate('redo', redoSplitToken, undoSplit.graph, undoSplit.id))
    expect(sequenceNode(redoSplit.graph).data.sequence.tracks[0]!.clips).toEqual([left, right, { ...second, muted: true }])
    const undoCaptionToken = 'mcp-sequence-undo-caption-001'
    const undoCaption = await write(undoCaptionToken, external.compensate('undo', undoCaptionToken, redoSplit.graph, captionResult.id))
    expect(sequenceNode(undoCaption.graph).data.sequence.tracks).toHaveLength(1)
    const redoCaptionToken = 'mcp-sequence-redo-caption-001'
    const redoCaption = await write(redoCaptionToken, external.compensate('redo', redoCaptionToken, undoCaption.graph, undoCaption.id))
    expect(sequenceNode(redoCaption.graph).data.sequence.tracks[1]?.cues).toEqual([cue])

    const reviseCaptionToken = 'mcp-sequence-revise-caption-001'
    const revisedCaption = await write(reviseCaptionToken, external.patch(reviseCaptionToken, {
      ...sequenceGuards(redoCaption.graph), edits: [changedCaption],
    }))
    expect(sequenceNode(revisedCaption.graph).data.sequence.tracks[1]?.cues).toEqual(changedCaption.subtitle.cues)
    const undoRevisionToken = 'mcp-sequence-undo-caption-revision'
    const undoRevision = await write(undoRevisionToken, external.compensate('undo', undoRevisionToken, revisedCaption.graph, revisedCaption.id))
    expect(sequenceNode(undoRevision.graph).data.sequence.tracks[1]?.cues).toEqual([cue])
    expect(sequenceNode(undoRevision.graph).data.sequence.tracks[0]!.clips).toEqual([left, right, { ...second, muted: true }])

    const changedRight = await nativeEdit(undoRevision.graph, [{ clipId: split.newClipId, muted: true }], 'human-mute-split-right')
    const changedCues = await nativeEdit(changedRight.workflow, [changedCaption], 'human-change-subtitle')
    const dispatch = vi.spyOn(f.repository, 'applyCanvasCommand')
    expectRejection(await external.compensate('undo', 'mcp-sequence-conflicting-split', changedCues.workflow, redoSplit.id), 'canvas_history_revision_conflict')
    expectRejection(await external.compensate('undo', 'mcp-sequence-conflicting-cue', changedCues.workflow, redoCaption.id), 'canvas_history_revision_conflict')
    const guards = sequenceGuards(changedCues.workflow)
    const invalid = [
      { trackId: sequenceNode(initial).data.sequence.tracks[0]!.id, insertClip: first },
      { ...caption, subtitle: { cues: [{ ...cue, assetId: first!.source.assetId }] } },
      { clipId: first!.id, joinWithClipId: split.newClipId },
    ]
    for (const [index, edit] of invalid.entries()) {
      const reply = await external.patch(`mcp-sequence-invalid-structural-${index}`, { ...guards, edits: [edit] })
      expect(reply.structuredContent).toMatchObject({ execution: 'rejected', effect: 'none' })
    }
    expect(dispatch).not.toHaveBeenCalled()
    expect(await f.readDisk()).toEqual(changedCues.workflow)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it('retains a split with a lost acknowledgement under its original MCP identity', async () => {
    const f = await fixture(videoFiles), external = await f.connect(f.owner.projectId, 'timeline-unknown-split')
    const initial = await f.createHumanTimeline()
    const first = sequenceNode(initial).data.sequence.tracks[0]!.clips[0]!
    const args = { ...sequenceGuards(initial), edits: [{ clipId: first.id, splitAtMs: 750, newClipId: 'mcp-unknown-right' }] }
    const nativeApply = f.repository.applyCanvasCommand.bind(f.repository)
    const dispatch = vi.spyOn(f.repository, 'applyCanvasCommand').mockImplementationOnce(async command => {
      await nativeApply(command)
      throw new Error('Injected lost acknowledgement after saving the native split')
    })
    const token = 'mcp-sequence-unknown-split-original', id = operationId(external.grant.client.clientId, token)
    const unknown = { operationId: id, phase: 'outcome_unknown', execution: 'outcome_unknown', effect: 'unknown' }
    expect((await external.patch(token, args)).structuredContent).toMatchObject(unknown)
    const cold = await f.readDisk()
    expect(cold.revision).toBe(initial.revision + 1)
    expect(sequenceNode(cold).data.sequence.tracks[0]!.clips.map(clip => clip.id)).toEqual([
      first.id, 'mcp-unknown-right', sequenceNode(initial).data.sequence.tracks[0]!.clips[1]!.id,
    ])
    const reconnected = await f.connectGranted(external.grant, 'timeline-unknown-reconnected')
    expect((await reconnected.inspect(token)).structuredContent).toMatchObject({ operationId: id, state: 'reconciliation_required' })
    expect(sequenceNode(readResult(await reconnected.read()))).toEqual(sequenceNode(cold))
    expect((await reconnected.patch(token, args)).structuredContent).toMatchObject(unknown)
    expectRejection(await reconnected.patch('mcp-sequence-blocked-new-token', {
      ...sequenceGuards(cold), edits: [{ clipId: first.id, muted: true }],
    }), 'creative_effect_reconciliation_required')
    expect((await reconnected.inspect(token)).structuredContent).toMatchObject({ operationId: id, state: 'reconciliation_required' })
    expect(dispatch).toHaveBeenCalledOnce()
    expect(await f.readDisk()).toEqual(cold)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it('inserts and adopts exact separated outputs over MCP and compensates the frozen bindings', async () => {
    const f = await fixture(videoFiles), owner = await f.connect(f.owner.projectId, 'output-owner')
    const collaborator = await f.connect(f.owner.projectId, 'output-collaborator')
    const foreignProject = await f.createProject('foreign-output-project')
    const foreign = await f.connect(foreignProject.projectId, 'foreign-output-client')
    const position = { x: 100, y: 100 }
    const authored = await f.repository.applyCanvasCommand({ workflowId: f.initial.id, expectedGraphRevision: f.initial.revision,
      commandId: 'human-output-routes', operations: [{ type: 'add_nodes', nodes: [
        { id: 'split', type: 'local_media_recipe', position, data: { name: 'Separate', recipe: { kind: 'separate_av' } } },
        { id: 'timeline', type: 'edit_sequence', position, data: { name: 'Outputs', sequence: { id: 'outputs', revision: 0, tracks: [{ id: 'picture-track', kind: 'video', clips: [] }] } } },
      ] }, { type: 'connect_edges', edges: [
        { id: 'in', sourceNodeId: f.initial.nodes[0]!.id, sourceHandle: 'video', targetNodeId: 'split', targetHandle: 'localMedia', order: 0 },
        { id: 'pic', sourceNodeId: 'split', sourceHandle: 'silentVideo', targetNodeId: 'timeline', targetHandle: 'sequencePicture', order: 0 },
        { id: 'audio', sourceNodeId: 'split', sourceHandle: 'separatedAudio', targetNodeId: 'timeline', targetHandle: 'sequenceAudio', order: 0 },
      ] }] })
    const graph = authored.workflow
    const upstream = graph.nodes.find(node => node.type === 'local_media_recipe')!.id
    const runSplit = async (actor: typeof owner, token: string, base: WorkflowDocument) => {
      const accepted = renderResult(await actor.recipe(token, recipeArgs(base)))!
      await vi.waitFor(async () => expect(renderResult(await actor.recipeRead(accepted.operationId))).toMatchObject({ state: 'succeeded' }),
        { timeout: 10000, interval: 100 })
      return renderResult(await actor.recipeRead(accepted.operationId))!
    }
    const first = await runSplit(owner, 'output-separation-one', graph)
    const edits = [{ outputInsert: [
      { nodeId: upstream, port: 'silentVideo', operationId: first.operationId, clipId: 'picture', trackId: 'picture-track', startMs: 0, inMs: 0, outMs: 1000 },
      { nodeId: upstream, port: 'separatedAudio', operationId: first.operationId, clipId: 'sound', trackId: 'sound-track', startMs: 0, inMs: 0, outMs: 1000 },
    ] }]
    const insertArgs = { ...sequenceGuards(graph), edits }
    expectRejection(await foreign.patch('foreign-output-insert', insertArgs), 'creative_object_not_granted')
    expectRejection(await owner.patch('output-fabricated-node', { ...insertArgs, edits: [{ outputInsert: [
      { ...edits[0]!.outputInsert[0]!, nodeId: 'missing-node' },
    ] }] }), 'creative_object_not_granted')
    expectRejection(await owner.patch('output-forged-content-id', { ...insertArgs, edits: [{ outputInsert: [
      { ...edits[0]!.outputInsert[0]!, assetId: 'forged-content-id' },
    ] }] }), 'creative_tool_input_invalid')
    expectRejection(await owner.patch('output-missing-job', { ...insertArgs, edits: [{ outputInsert: [
      { ...edits[0]!.outputInsert[0]!, operationId: 'unavailable-job' },
    ] }] }), 'creative_canvas_command_invalid')
    expect(await f.readDisk()).toEqual(graph)
    const dispatch = vi.spyOn(f.repository, 'applyCanvasCommand')
    const successful = (reply: Awaited<ReturnType<Client['callTool']>>, name: string) => {
      expect(reply.isError, JSON.stringify(reply.structuredContent)).not.toBe(true)
      const receipt = reply.structuredContent as unknown as CreativeToolReceipt
      expect(receipt).toMatchObject({ tool: name, execution: 'succeeded', effect: 'committed' })
      return { graph: (receipt.result as CanvasCommandResult).workflow, receipt }
    }
    const inserted = successful(await owner.patch('output-insert-two-ports', insertArgs), tool.patch)
    expect(dispatch).toHaveBeenLastCalledWith({ workflowId: graph.id, expectedGraphRevision: graph.revision,
      commandId: inserted.receipt.operationId, operations: [{ type: 'sequence_patch', nodeId: insertArgs.nodeId,
        expectedSequenceRevision: insertArgs.expectedSequenceRevision, edits }] })
    const upstreamRef = (revision: number) => ({ kind: 'canvas_node', id: upstream, parentId: graph.id, revision })
    expect(inserted.receipt.targets.filter(ref => ref.id === upstream)).toEqual([upstreamRef(graph.revision)])
    const clips = (workflow: WorkflowDocument) => sequenceNode(workflow).data.sequence.tracks.flatMap(track => track.clips)
    expect(clips(inserted.graph).map(clip => clip.source.assetId)).toEqual(
      ['video', 'audio'].map(role => first.artifacts!.find(artifact => artifact.role === role)!.contentId),
    )
    const withoutInsert = successful(await owner.compensate('undo', 'output-undo-insertion', inserted.graph, inserted.receipt.operationId), tool.undo)
    expect(clips(withoutInsert.graph)).toEqual([])
    const restoredInsert = successful(await owner.compensate('redo', 'output-redo-insertion', withoutInsert.graph, withoutInsert.receipt.operationId), tool.redo)
    expect(clips(await f.readDisk()).map(clip => clip.source.output?.operationId)).toEqual([first.operationId, first.operationId])
    const second = await runSplit(collaborator, 'output-separation-two', restoredInsert.graph)
    expect(second.operationId).not.toBe(first.operationId)
    const adoptToken = 'output-adopt-two-ports'
    const adoptArgs = { ...sequenceGuards(restoredInsert.graph), edits: [{ outputAdopt: clips(inserted.graph).map(({ id: clipId }) => ({ clipId, operationId: second.operationId })) }] }
    expectRejection(await foreign.patch('foreign-output-adopt', adoptArgs), 'creative_object_not_granted')
    expect(renderResult(await owner.recipeRead(second.operationId))).toBeNull()
    const adopted = successful(await owner.patch(adoptToken, adoptArgs), tool.patch)
    expect(adopted.receipt.targets).toContainEqual(upstreamRef(restoredInsert.graph.revision))
    expect(await owner.patch(adoptToken, adoptArgs)).toMatchObject({ structuredContent: adopted.receipt })
    const savedAdopted = await f.readDisk()
    expect(clips(savedAdopted).map(clip => clip.source.output?.operationId)).toEqual([second.operationId, second.operationId])
    const trimmed = await f.repository.applyCanvasCommand({ workflowId: graph.id, expectedGraphRevision: adopted.graph.revision,
      commandId: 'human-trim-adopted-picture', operations: [{ type: 'sequence_patch', nodeId: sequenceNode(graph).id,
        expectedSequenceRevision: sequenceNode(adopted.graph).data.sequence.revision, edits: [{ clipId: 'picture', outMs: 850 }] }] })
    const undone = successful(await owner.compensate('undo', 'output-undo-adopted', trimmed.workflow, adopted.receipt.operationId), tool.undo)
    expect(clips(undone.graph)).toEqual(clips(inserted.graph).map(clip => clip.id === 'picture' ? { ...clip, outMs: 850 } : clip))
    const redone = successful(await owner.compensate('redo', 'output-redo-adopted', undone.graph, undone.receipt.operationId), tool.redo)
    expect(clips(redone.graph)).toEqual(clips(adopted.graph).map(clip => clip.id === 'picture' ? { ...clip, outMs: 850 } : clip))
    const savedRedo = await f.readDisk()
    expect(clips(savedRedo)).toEqual(clips(savedAdopted).map(clip => clip.id === 'picture' ? { ...clip, outMs: 850 } : clip))
    // The insert's undo may not discard later changes to either original clip.
    expectRejection(await owner.compensate('undo', 'output-undo-changed-insertion', savedRedo, inserted.receipt.operationId), 'canvas_history_revision_conflict')
    const observed = clips(readResult(await owner.read()))
    expect(observed).toEqual(clips(savedRedo))
    expect(observed.map(clip => clip.source.output)).toEqual([
      { port: 'silentVideo', operationId: second.operationId }, { port: 'separatedAudio', operationId: second.operationId },
    ])
    expect(JSON.stringify(observed)).not.toMatch(/filePath|absolutePath|localFilePath/u)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 30000)

  it('creates one native sequence and two source links under the granted client operation identity', async () => {
    const f = await fixture(videoFiles), external = await f.connect(f.owner.projectId, 'timeline-creator')
    const token = 'mcp-timeline-create-001'
    const created = await external.create(token)
    expect(created.isError, JSON.stringify(created.structuredContent)).not.toBe(true)
    expect(created.structuredContent).toMatchObject({ tool: tool.create, execution: 'succeeded', effect: 'committed',
      operationId: operationId(external.grant.client.clientId, token), projectId: f.owner.projectId, sessionId: external.grant.client.sessionId })
    const durable = await f.readDisk(), observed = readResult(await external.read())
    expect(durable.revision).toBe(f.initial.revision + 1)
    expect(durable.nodes).toHaveLength(3)
    expect(durable.edges).toHaveLength(2)
    expect(observed.edges).toEqual(durable.edges)
    const node = sequenceNode(durable)
    expect(sequenceNode(observed)).toEqual(node)
    expect(node.data.name).toBe(f.createArgs.name)
    expect(editSequenceDurationMs(node.data.sequence)).toBe(5000)
    expect((await external.inspect(token)).structuredContent).toMatchObject({ state: 'completed', receipt: created.structuredContent })
    expect((await external.create(token)).structuredContent).toEqual(created.structuredContent)
    expect(await f.readDisk()).toEqual(durable)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it('rejects an exact-project grant when the source nodes or graph revision do not match', async () => {
    const f = await fixture(videoFiles), owner = await f.connect(f.owner.projectId, 'exact-source-timeline-owner')
    const before = await f.createHumanTimeline()
    const source = before.nodes.find(node => node.type === 'video_asset')!
    const siblingNode = { ...source, id: 'sibling-canvas-source' }
    const sibling = await f.createCanvas(f.owner, 'mcp-timeline-sibling', [siblingNode])
    const current = { ...f.createArgs, expectedGraphRevision: before.revision }
    const withSecondSource = (nodeId: string) => ({ ...current, clips: [current.clips[0]!, { ...current.clips[1]!, nodeId }] })
    const apply = vi.spyOn(f.repository, 'applyCanvasCommand')
    try {
      expectRejection(await owner.create('mcp-timeline-source-off-canvas', withSecondSource(siblingNode.id)), 'creative_object_not_granted')
      expectRejection(await owner.create('mcp-timeline-source-not-video', withSecondSource(sequenceNode(before).id)), 'canvas_sequence_source_invalid')
      expectRejection(await owner.create('mcp-timeline-source-duplicate', withSecondSource(source.id)), 'canvas_sequence_selection_invalid')
      expectRejection(await owner.create('mcp-timeline-source-stale-graph', f.createArgs), 'canvas_history_revision_conflict')
      expect(apply).not.toHaveBeenCalled()
      expect(await f.readDisk()).toEqual(before)
      expect(await f.repository.getWorkflow(sibling.id)).toEqual(sibling)
    } finally { apply.mockRestore() }
  }, 25_000)

  it('refuses another project even with a valid token and refuses a revoked owner at HTTP admission', async () => {
    const f = await fixture(videoFiles), before = await f.createHumanTimeline()
    const foreign = await f.createProject('ungranted-project'), outsider = await f.connect(foreign.projectId, 'foreign-timeline-client')
    const owner = await f.connect(f.owner.projectId, 'revoked-timeline-owner')
    expect(sequenceNode(readResult(await owner.read()))).toEqual(sequenceNode(before))
    expectRejection(await outsider.read(), 'creative_object_not_granted')
    const makeArgs = { ...f.createArgs, expectedGraphRevision: before.revision }
    expectRejection(await outsider.create('mcp-foreign-create-001', makeArgs), 'creative_object_not_granted')
    expectRejection(await outsider.patch('mcp-foreign-patch-001', patchArgs(before, 4100)), 'creative_object_not_granted')
    expect(await f.readDisk()).toEqual(before)
    expect(await owner.revoke()).toMatchObject({ clients: expect.arrayContaining([expect.objectContaining({ clientId: owner.grant.client.clientId, revoked: true, connectedSessions: 0 })]) })
    await expect(owner.client.listTools()).rejects.toMatchObject({ code: 401 })
    await expect(owner.patch('mcp-revoked-patch-001', patchArgs(before, 4100))).rejects.toMatchObject({ code: 401 })
    await expect(owner.create('mcp-revoked-create-001', makeArgs)).rejects.toMatchObject({ code: 401 })
    expect(await f.projects.get('operation', operationId(owner.grant.client.clientId, 'mcp-revoked-patch-001'))).toBeUndefined()
    expect(await f.projects.get('operation', operationId(owner.grant.client.clientId, 'mcp-revoked-create-001'))).toBeUndefined()
    await expect(outsider.client.listTools()).resolves.toMatchObject({ tools: expect.any(Array) })
    expect(await f.readDisk()).toEqual(before)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it.each(['create', 'patch'] as const)('rechecks a revoked grant on an in-flight native %s before dispatch', async action => {
    const f = await fixture(videoFiles), before = action === 'create' ? f.initial : await f.createHumanTimeline()
    const owner = await f.connect(f.owner.projectId, 'in-flight-timeline-owner')
    const token = 'mcp-in-flight-' + action + '-001', id = operationId(owner.grant.client.clientId, token)
    let release!: () => void
    const hold = new Promise<void>(resolve => { release = resolve })
    let prepared = false
    const commit = f.projects.commit.bind(f.projects), apply = vi.spyOn(f.repository, 'applyCanvasCommand')
    const held = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      const result = await commit(...args)
      if (args[2].some(mutation => mutation.value.kind === 'canvas_semantic_history' && mutation.value.dispatchState === 'prepared' &&
        (mutation.value.scope as { operationId?: string } | undefined)?.operationId === id)) {
        prepared = true
        await hold
      }
      return result
    })
    // Transport may close before sending the rejection. Observe the journal and cold graph.
    const pending = (action === 'create' ? owner.create(token) : owner.patch(token, patchArgs(before, 4300))).catch(error => error)
    try {
      try {
        await vi.waitFor(() => expect(prepared).toBe(true), { timeout: 5000 })
        expect(apply).not.toHaveBeenCalled()
        await owner.revoke()
      } finally { release() }
      await vi.waitFor(async () => expect((await f.projects.get('operation', id))?.value).toMatchObject({
        tool: tool[action], phase: 'rejected', rejectionCode: 'mcp_scope_invalid', outcome: 'not_executed',
      }), { timeout: 5000 })
      expect(apply).not.toHaveBeenCalled()
      expect(await f.readDisk()).toEqual(before)
      await expect(owner.inspect(token)).rejects.toMatchObject({ code: 401 })
      await owner.client.close()
      await pending
      expect(f.notCalled).not.toHaveBeenCalled()
    } finally { held.mockRestore(); apply.mockRestore() }
  }, 25_000)

  it('runs only an authorized saved recipe and reads the original managed frame without changing the Canvas', async () => {
    const f = await fixture(videoFiles), graph = await f.saveHumanRecipe()
    const owner = await f.connect(f.owner.projectId, 'saved-recipe-owner')
    const sibling = await f.connect(f.owner.projectId, 'saved-recipe-other-session')
    const foreignProject = await f.createProject('saved-recipe-foreign-project')
    const foreign = await f.connect(foreignProject.projectId, 'saved-recipe-foreign-client')
    const args = recipeArgs(readResult(await owner.read()))
    expect(args).toEqual(recipeArgs(graph))
    expectRejection(await foreign.recipe('foreign-saved-recipe', args), 'creative_object_not_granted')
    expectRejection(await owner.recipe('stale-saved-recipe', { ...args, expectedGraphRevision: graph.revision - 1 }), 'graph_revision_conflict')
    expectRejection(await owner.recipe('wrong-saved-recipe-node', { ...args, nodeId: f.initial.nodes[0]!.id }), 'local_media_source_invalid')
    for (const [index, override] of [{ filePath: 'not-authorized.mp4' }, { action: { kind: 'separate_av' } }, { operationId: 'forged-job' }].entries()) {
      expectRejection(await owner.recipe(`saved-recipe-override-${index}`, { ...args, ...override }), 'creative_tool_input_invalid')
    }
    const jobDir = join(f.dataDirectory, 'canvas-local-media')
    await expect(readdir(jobDir)).rejects.toMatchObject({ code: 'ENOENT' })
    const token = 'execute-saved-frame-recipe'
    const accepted = renderResult(await owner.recipe(token, args))!
    expect(accepted).toMatchObject({ operationId: operationId(owner.grant.client.clientId, token), nodeId: args.nodeId, state: 'running', current: true })
    const reconnected = await f.connectGranted(owner.grant, 'saved-recipe-reconnected')
    expectRejection(await foreign.recipeRead(accepted.operationId), 'creative_object_not_granted')
    expect(renderResult(await sibling.recipeRead(accepted.operationId))).toBeNull()
    expect(renderResult(await owner.renderRead(accepted.operationId))).toBeNull()
    await vi.waitFor(async () => expect(renderResult(await reconnected.recipeRead(accepted.operationId))).toMatchObject({
      state: 'succeeded', timestampMs: 400, current: true, artifacts: [{ role: 'image', contentId: expect.any(String), previewUrl: expect.any(String) }],
    }), { timeout: 10000, interval: 100 })
    const done = renderResult(await reconnected.recipeRead(accepted.operationId))!
    expect((await f.managed.resolve(done.artifacts![0]!.contentId)).content).toMatchObject({ contentKind: 'image' })
    expect(renderResult(await reconnected.recipe(token, args))).toEqual(accepted)
    expect(await f.readDisk()).toEqual(graph)
    const disconnected = await f.repository.applyCanvasCommand({ commandId: 'remove-recipe-source', workflowId: graph.id,
      expectedGraphRevision: graph.revision, operations: [{ type: 'disconnect_edges', edgeIds: [graph.edges[0]!.id] }] })
    expect(renderResult(await reconnected.recipeRead(accepted.operationId))).toEqual({ ...done, current: false })
    expectRejection(await reconnected.recipe('run-disconnected-recipe', recipeArgs(disconnected.workflow)), 'local_media_source_invalid')
    expect((await readdir(jobDir)).filter(file => file.endsWith('.json'))).toHaveLength(1)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25000)

  it('reads the named AV job without adopting, then resumes the verified inputs as the same MCP actor', async () => {
    const f = await fixture(videoFiles), owner = await f.connect(f.owner.projectId, 'av-film-owner')
    const sameProject = await f.connect(f.owner.projectId, 'av-film-other-actor')
    const position = { x: 0, y: 0 }, graph = f.initial
    const authored = await owner.client.callTool({ name: 'canvas_apply', _meta: tokenMeta('author-private-av-graph'), arguments: {
      workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [
        { id: 'split', type: 'local_media_recipe', position, data: { name: 'Separate', recipe: { kind: 'separate_av' } } },
        { id: 'timeline', type: 'edit_sequence', position, data: { name: 'Tracks', sequence: { revision: 1, id: 'av-sequence',
          tracks: [{ id: 'picture', kind: 'video', clips: [] }] } } },
        { id: 'output', type: 'local_media_recipe', position, data: { name: 'Output', recipe: { kind: 'render_sequence',
          width: 160, height: 90, frameRate: { numerator: 24, denominator: 1 } } } },
      ] }, { type: 'connect_edges', edges: [
        { id: 'split-in', sourceNodeId: graph.nodes[0]!.id, sourceHandle: 'video', targetNodeId: 'split', targetHandle: 'localMedia', order: 0 },
        { id: 'video-in', sourceNodeId: 'split', sourceHandle: 'silentVideo', targetNodeId: 'timeline', targetHandle: 'sequencePicture', order: 0 },
        { id: 'audio-in', sourceNodeId: 'split', sourceHandle: 'separatedAudio', targetNodeId: 'timeline', targetHandle: 'sequenceAudio', order: 0 },
        { id: 'render-in', sourceNodeId: 'timeline', sourceHandle: 'sequence', targetNodeId: 'output', targetHandle: 'localMedia', order: 0 },
      ] }] } })
    expect(authored.isError, JSON.stringify(authored.structuredContent)).not.toBe(true)
    const applied = (authored.structuredContent as unknown as CreativeToolReceipt).result as CanvasCommandResult
    expect(applied).toMatchObject({ workflow: { revision: graph.revision + 1 } })
    const output = applied.workflow.nodes.find(node => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence')
    expect(output).toBeDefined()
    const boundPicture = applied.workflow.edges.find(edge => edge.targetHandle === 'sequencePicture')
    const boundAudio = applied.workflow.edges.find(edge => edge.targetHandle === 'sequenceAudio')
    const args = { workflowId: graph.id, nodeId: output!.id, expectedGraphRevision: applied.workflow.revision }
    const token = 'start-private-av-film'
    const accepted = renderResult(await owner.recipe(token, { ...args, name: 'Local MCP AV film' }))!
    expect(accepted).toMatchObject({ state: 'running', operationId: operationId(owner.grant.client.clientId, token), name: 'Local MCP AV film' })
    expect(renderResult(await sameProject.recipeRead(accepted.operationId))).toBeNull()
    const jobDir = join(f.dataDirectory, 'canvas-local-media')
    await vi.waitFor(async () => expect(renderResult(await owner.recipeRead(accepted.operationId))).toMatchObject({
      state: 'running', errorCode: 'workflow_av_resume_required',
    }), { timeout: 10_000, interval: 150 })
    expect((await readdir(jobDir)).filter(file => file.endsWith('.json'))).toHaveLength(1)
    const resumeArgs = { ...args, resumeOperationId: accepted.operationId }
    expectRejection(await sameProject.recipe('wrong-actor-av-resume', resumeArgs), 'workflow_av_original_operation_unavailable')
    const reconnected = await f.connectGranted(owner.grant, 'av-film-reconnected')
    expect(renderResult(await reconnected.recipe('resume-original-av-film', resumeArgs))).toMatchObject({
      operationId: accepted.operationId, lineage: { inputs: [
        { sourcePort: 'silentVideo', targetTrack: 'sequencePicture', edgeId: boundPicture!.id },
        { sourcePort: 'separatedAudio', targetTrack: 'sequenceAudio', edgeId: boundAudio!.id },
      ] },
    })
    await vi.waitFor(async () => expect(renderResult(await reconnected.recipeRead(accepted.operationId))).toMatchObject({ state: 'succeeded' }),
      { timeout: 12_000, interval: 150 })
    const finished = renderResult(await reconnected.recipeRead(accepted.operationId))!
    expect((await f.managed.resolve(finished.artifacts![0]!.contentId)).content).toMatchObject({ contentKind: 'video', mimeType: 'video/mp4' })
    expect((await readdir(jobDir)).filter(file => file.endsWith('.json'))).toHaveLength(2)
    expect(await f.readDisk()).toMatchObject(applied.workflow)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 35_000)

  it('reads the original interrupted recipe under the same actor and blocks another dispatch', async () => {
    let original: { receipt: CanvasLocalMediaReceipt; actor: string } | undefined
    const start = vi.fn<CanvasLocalMediaService['start']>().mockImplementation(async (request, actor, authorize) => {
      await authorize()
      const receipt: CanvasLocalMediaReceipt = { workflowId: request.workflowId, nodeId: request.nodeId, operationId: request.operationId,
        state: 'running', current: true }
      original = { receipt, actor }
      return receipt
    })
    const get = vi.fn<CanvasLocalMediaService['get']>().mockImplementation(async (identity, actor, authorize) => {
      await authorize()
      if (original?.actor !== actor || original?.receipt.operationId !== identity.operationId) return undefined
      return { ...original.receipt, state: 'unknown', errorCode: 'local_media_interrupted' }
    })
    const f = await fixture(videoFiles, { start, get }), graph = await f.saveHumanRecipe()
    const owner = await f.connect(f.owner.projectId, 'interrupted-recipe-owner')
    const token = 'interrupted-saved-recipe', args = recipeArgs(graph)
    const started = renderResult(await owner.recipe(token, args))!
    expect(start.mock.calls[0]?.[0]).toEqual({ ...args, operationId: started.operationId, action: { kind: 'run_recipe' } })
    const reconnected = await f.connectGranted(owner.grant, 'interrupted-recipe-reconnected')
    const read = await reconnected.recipeRead(started.operationId)
    expect(read.structuredContent).toMatchObject({ phase: 'outcome_unknown', result: { operationId: started.operationId, state: 'unknown' } })
    expect(get.mock.calls[0]?.slice(0, 2)).toEqual([{ workflowId: graph.id, operationId: started.operationId }, start.mock.calls[0]?.[1]])
    expect((await reconnected.inspect(token)).structuredContent).toMatchObject({ operationId: started.operationId })
    expect(renderResult(await reconnected.recipe(token, args))).toEqual(started)
    expectRejection(await reconnected.recipe('new-token-during-unknown', args), 'creative_effect_reconciliation_required')
    expect((await f.harness.gates.list(f.owner.projectId)).flatMap(gate => gate.value.unknownEffects)).toMatchObject([
      { operationId: started.operationId, tool: tool.recipe, reason: 'outcome_unknown' },
    ])
    expect(start).toHaveBeenCalledTimes(1)
    expect(await f.readDisk()).toEqual(graph)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 20000)

  it('reads the original simulated local job in unknown status without redispatch', async () => {
    let original: CanvasLocalMediaReceipt | undefined
    const start = vi.fn<CanvasLocalMediaService['start']>().mockImplementation(async (request, _actor, authorize) => {
      await authorize()
      return original = { workflowId: request.workflowId, nodeId: request.nodeId, operationId: request.operationId,
        state: 'running', sequenceRevision: request.action.kind === 'render_sequence' ? request.action.expectedSequenceRevision : 0, current: true }
    })
    const get = vi.fn<CanvasLocalMediaService['get']>().mockImplementation(async (_identity, _actor, authorize) => {
      await authorize()
      return { ...original!, state: 'unknown', errorCode: 'local_media_interrupted' }
    })
    const f = await fixture(videoFiles, { start, get }), graph = await f.createHumanTimeline()
    const client = await f.connect(f.owner.projectId, 'simulated-render-owner')
    const token = 'mcp-simulated-render', args = renderArgs(graph)
    const started = renderResult(await client.render(token, args))!
    expect(started).toMatchObject({ state: 'running', operationId: operationId(client.grant.client.clientId, token) })
    expect(start.mock.calls[0]?.[0]).toMatchObject({ workflowId: graph.id, nodeId: args.nodeId, expectedGraphRevision: graph.revision,
      operationId: started.operationId, action: { kind: 'render_sequence', expectedSequenceRevision: args.expectedSequenceRevision, frameRate: args.frameRate, width: 160, height: 90 } })
    await client.client.close()
    const reconnected = await f.connectGranted(client.grant, 'reconnected-render-owner')
    expect((await reconnected.inspect(token)).structuredContent).toMatchObject({ operationId: started.operationId, receipt: { result: started } })
    const reply = await reconnected.renderRead(started.operationId)
    expect(reply.structuredContent).toMatchObject({ phase: 'outcome_unknown', result: { operationId: started.operationId, state: 'unknown' } })
    expect(get.mock.calls[0]?.slice(0, 2)).toEqual([{ workflowId: graph.id, operationId: started.operationId }, start.mock.calls[0]?.[1]])
    expect(renderResult(await reconnected.render(token, args))).toEqual(started)
    expect(start).toHaveBeenCalledTimes(1)
    const builtinScope = { ...f.owner, operationId: 'builtin-render' }
    const builtin = await f.harness.business.execute(tool.render, args, builtinScope)
    expect(builtin.result).toMatchObject({ state: 'running', operationId: builtinScope.operationId })
    expect(start.mock.calls[1]?.[1]).not.toBe(start.mock.calls[0]?.[1])
    const builtinRead = await f.harness.business.execute(tool.renderRead, { workflowId: graph.id, operationId: builtinScope.operationId }, { ...builtinScope, operationId: 'builtin-render-read' })
    expect(builtinRead.result).toMatchObject({ state: 'unknown', operationId: builtinScope.operationId })
    expect(get.mock.calls.at(-1)?.[1]).toBe(start.mock.calls[1]?.[1])
    expect(await f.readDisk()).toEqual(graph)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 25_000)

  it('renders a managed five-second local export over real MCP and reads its frozen sequence version', async () => {
    const f = await fixture(videoFiles), before = await f.createHumanTimeline()
    const owner = await f.connect(f.owner.projectId, 'local-render-owner')
    const other = await f.connect(f.owner.projectId, 'local-render-other-client')
    const foreignProject = await f.createProject('local-render-foreign-project')
    const foreign = await f.connect(foreignProject.projectId, 'local-render-foreign-client')
    const tools = []
    let cursor: string | undefined
    do {
      const page = await owner.client.listTools(cursor ? { cursor } : undefined)
      tools.push(...page.tools)
      cursor = page.nextCursor
    } while (cursor)
    expect(tools).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: tool.render, inputSchema: expect.objectContaining({ required: expect.arrayContaining(['expectedGraphRevision', 'expectedSequenceRevision']) }), annotations: expect.objectContaining({ readOnlyHint: false }) }),
      expect.objectContaining({ name: tool.renderRead, annotations: expect.objectContaining({ readOnlyHint: true }) }),
    ]))
    const args = renderArgs(readResult(await owner.read()))
    expectRejection(await foreign.render('foreign-local-render', args), 'creative_object_not_granted')
    expectRejection(await owner.render('stale-local-render-graph', { ...args, expectedGraphRevision: args.expectedGraphRevision + 1 }), 'graph_revision_conflict')
    expectRejection(await owner.render('stale-local-render-sequence', { ...args, expectedSequenceRevision: args.expectedSequenceRevision + 1 }), 'sequence_revision_conflict')
    expectRejection(await owner.render('invalid-local-render-dimensions', { ...args, width: 8193 }), 'creative_tool_input_invalid')
    const jobDir = join(f.dataDirectory, 'canvas-local-media')
    await expect(readdir(jobDir)).rejects.toMatchObject({ code: 'ENOENT' })
    const accepted = renderResult(await owner.render('real-local-render', args))!
    expect(accepted).toMatchObject({ operationId: operationId(owner.grant.client.clientId, 'real-local-render'), state: 'running', current: true, sequenceRevision: args.expectedSequenceRevision })
    expectRejection(await foreign.renderRead(accepted.operationId), 'creative_object_not_granted')
    expect(renderResult(await other.renderRead(accepted.operationId))).toBeNull()
    await vi.waitFor(async () => expect(renderResult(await owner.renderRead(accepted.operationId))).toMatchObject({ state: 'succeeded', durationMs: 5000, current: true }), { timeout: 12000, interval: 100 })
    const receipt = renderResult(await owner.renderRead(accepted.operationId))!
    expect(receipt.artifacts).toEqual([expect.objectContaining({ role: 'video', contentId: expect.any(String), previewUrl: expect.any(String) })])
    const { filePath } = await f.managed.resolve(receipt.artifacts![0]!.contentId)
    const { contentHash } = await probeNativeSequenceVideo(filePath)
    const probe = new LocalVideoMediaService({ outputDirectory: jobDir, resolveOriginal: async () => filePath })
    const facts = await probe.probe({ nodeId: args.nodeId, assetId: receipt.artifacts![0]!.contentId, contentHash })
    expect(facts).toMatchObject({ width: 160, height: 90, hasAudio: true })
    expect(Math.abs(facts.durationMs! - 5000)).toBeLessThanOrEqual(1000 / 24)
    expect(await f.readDisk()).toEqual(before)
    const patch = await owner.patch('after-local-render-edit', patchArgs(before, 4100))
    expect(patch.isError, JSON.stringify(patch.structuredContent)).not.toBe(true)
    expect(renderResult(await owner.renderRead(accepted.operationId))).toEqual({ ...receipt, current: false })
    expect(renderResult(await owner.render('real-local-render', args))).toEqual(accepted)
    expect((await readdir(jobDir)).filter(file => file.endsWith('.json'))).toHaveLength(1)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 30_000)

  it.each([
    { kind: 'render', checkpoint: 2 }, { kind: 'render', checkpoint: 3 },
    { kind: 'recipe', checkpoint: 2 }, { kind: 'recipe', checkpoint: 3 },
  ] as const)('refuses an in-flight MCP $kind revoked at native authorization checkpoint $checkpoint', async ({ kind, checkpoint }) => {
    const f = await fixture(videoFiles), before = await (kind === 'render' ? f.createHumanTimeline() : f.saveHumanRecipe())
    const owner = await f.connect(f.owner.projectId, `revoked-local-${kind}-owner`)
    const token = `revoked-local-${kind}`, id = operationId(owner.grant.client.clientId, token)
    let release!: () => void
    const hold = new Promise<void>(resolve => { release = resolve })
    let atCheckpoint = false
    const exec = kind === 'render' ? vi.spyOn(SequenceRenderService.prototype, 'render') : vi.spyOn(LocalVideoMediaService.prototype, 'extractFrame')
    const start = f.localMedia.start.bind(f.localMedia)
    const held = vi.spyOn(f.localMedia, 'start').mockImplementation((request, actor, authorize) => {
      let checks = 0
      return start(request, actor, async () => {
        if (++checks === checkpoint) { atCheckpoint = true; await hold }
        await authorize()
      })
    })
    const pending = (kind === 'render' ? owner.render(token, renderArgs(before)) : owner.recipe(token, recipeArgs(before))).catch(error => error)
    try {
      try {
        await vi.waitFor(() => expect(atCheckpoint).toBe(true), { timeout: 5000 })
        // Checkpoint 3 runs after journal acceptance. The job must still see
        // the caller's live binding once the tool response has returned.
        if (checkpoint === 3) expect(renderResult(await pending)).toMatchObject({ state: 'running', operationId: id })
        expect(exec).not.toHaveBeenCalled()
        await owner.revoke()
      } finally { release() }
      if (checkpoint === 2) {
        await vi.waitFor(async () => expect((await f.projects.get('operation', id))?.value).toMatchObject({
          tool: tool[kind], phase: 'rejected', rejectionCode: 'mcp_scope_invalid', outcome: 'not_executed',
        }), { timeout: 5000 })
        await expect(readdir(join(f.dataDirectory, 'canvas-local-media'))).rejects.toMatchObject({ code: 'ENOENT' })
      } else {
        const actor = held.mock.calls[0]![1]
        await vi.waitFor(async () => expect(await f.localMedia.get({ workflowId: before.id, operationId: id }, actor, async () => {}))
          .toMatchObject({ state: 'failed', errorCode: 'local_media_failed' }), { timeout: 5000 })
      }
      expect(exec).not.toHaveBeenCalled()
      expect(await f.readDisk()).toEqual(before)
      await expect(kind === 'render' ? owner.renderRead(id) : owner.recipeRead(id)).rejects.toMatchObject({ code: 401 })
      await owner.client.close()
      await pending
      expect(f.notCalled).not.toHaveBeenCalled()
    } finally { held.mockRestore(); exec.mockRestore() }
  }, 25_000)

})
