import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { editSequenceDurationMs, type AssetItem, type CanvasCommandResult, type WorkflowDocument } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { resolveNativeSequenceVideoSource } from '../../videos/NativeSequenceVideoProbe'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import type { CanvasLocalMediaService } from '../../workflows/CanvasLocalMediaService'
import type { CanvasLocalMediaReceipt } from '../../../shared/ipc/canvasLocalMedia'
import { CANVAS_RUN_LOCAL_MEDIA_RECIPE, CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ } from './NativeCanvasRender'
import { resolveCreativeCanvasSelection } from '../CreativeCanvasSelectionReference'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import type { AgentModelBinding, CreativeHarnessRuntimeOptions, RuntimeToolReceipt } from '../runtime/contracts'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const binding: AgentModelBinding = {
  providerId: 'deterministic', modelId: 'sequence-fixture', protocol: 'chat_completions',
  toolCallingVerified: true, maxOutputTokens: 1024, contextTokens: 32000,
}
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

it('creates and edits a native sequence from real originals and explicitly dispatches a saved local recipe', async () => {
  const tmp = resolve('../../tmp/native-canvas-sequence')
  await mkdir(tmp, { recursive: true })
  const root = await mkdtemp(join(tmp, 'project-'))
  const database = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  const data = new VideoToolDataStore(join(root, 'data.json'))
  const managed = new ManagedContentStore(root, database)
  const unexpectedReference = vi.fn(async () => { throw new Error('No generation reference resolution expected') })
  const repository = new WorkflowRepository({ dataDirectory: root, frameInputValidation: {
    getRun: unexpectedReference, getArtifacts: unexpectedReference, getAsset: unexpectedReference,
    verifyAssetIdentity: unexpectedReference, verifyArtifactIdentity: unexpectedReference,
    resolveSequenceSource: async (workflow, nodeId) => {
      const { filePath: _path, ...source } = await resolveNativeSequenceVideoSource(workflow, { workflowId: workflow.id, nodeId }, {
        managed, findAsset: async id => (await data.readStrict()).assetCache.items.find(asset => asset.id === id),
      })
      return source
    },
  } })
  const projects = new CreativeProjectService(database, data)
  const network = vi.fn(async () => { throw new Error('No provider, upload or executable allowed') })
  const chatText = new ChatTextService({ store: database, chatExists: async () => false })
  const core = { readVideoToolData: () => data.readStrict(), getWorkbenchLibraryService: () => ({ managed }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository } as MainWorkflowRuntime
  let job: { receipt: CanvasLocalMediaReceipt; actor: string } | undefined
  const start = vi.fn<CanvasLocalMediaService['start']>().mockImplementation(async (request, actor, authorize) => {
    await authorize()
    const { workflowId, nodeId, operationId } = request
    const receipt: CanvasLocalMediaReceipt = { workflowId, nodeId, operationId, state: 'running', current: true }
    job = { receipt, actor }
    return receipt
  })
  const get = vi.fn<CanvasLocalMediaService['get']>().mockImplementation(async (identity, actor, authorize) => {
    await authorize()
    if (job?.receipt.operationId !== identity.operationId || job.actor !== actor) return undefined
    return { ...job.receipt, state: 'unknown', errorCode: 'local_media_interrupted' }
  })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, canvasLocalMedia: { start, get } })
  const dispatch = vi.spyOn(repository, 'applyCanvasCommand')
  let run: (options: CreativeHarnessRuntimeOptions, sessionId: string, inputId: string) => Promise<void>
  let runtimeFailure: unknown
  const harness = new CreativeHarnessService({
    projects, ports, directory: join(root, 'creative'), animation: {} as never,
    extensions: new CreativeExtensions({ projects, root: join(root, 'extensions'), credentials: { get: network, set: network, delete: network }, fetchImpl: network }),
    resolveCanvasSelection: (projectId, sessionId, ref, allowUnissued) => resolveCreativeCanvasSelection({ projects, workflows: repository }, projectId, sessionId, ref, allowUnissued),
    resolveModel: async () => ({ binding, transport: network }), runtimeExecutable: network,
    runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    runtimeFactory: options => ({
      start: async () => {}, health: async () => ({ healthy: true, version: 'fixture' }),
      createSession: async () => 'runtime-sequence', listSessions: async () => [], messages: async () => [],
      send: async (sessionId, _text, inputId, files) => {
        try { expect(files ?? []).toEqual([]); await run(options, sessionId, inputId!) } catch (error) { runtimeFailure = error; throw error }
        return [{ id: inputId!, role: 'user', parts: [] }, { id: 'answer', role: 'assistant', parts: [{ type: 'text', text: 'Editable sequence saved.' }], completed: true }]
      },
      stop: async () => {}, close: async () => {},
      async *events(signal: AbortSignal) {
        // This fixture models a connected runtime for the full editing turn.
        await new Promise<void>(done => {
          if (signal.aborted) done()
          else signal.addEventListener('abort', () => done(), { once: true })
        })
      },
      selectNativeModules: (_sessionId, _modules, toolNames) => toolNames ?? [], nativeToolSelection: () => undefined,
    }),
  })
  try {
    await data.read()
    await harness.initialize()
    const settings = await harness.settings()
    await harness.request({ type: 'saveSettings', operationId: 'settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: binding.modelId } })
    const { projectId, sessionId } = await projects.createProject({ operationId: 'project', title: 'Timeline', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const scope = (operationId: string) => ({ projectId, sessionId, operationId })
    const { workflowId, workspaceItemId } = (await harness.business.execute('project_create_task', { kind: 'canvas', title: 'Opening' }, scope('create-canvas'))).result as { workflowId: string; workspaceItemId: string }

    const makeOriginal = async (id: string, duration: number, color: string): Promise<AssetItem> => {
      const localFilePath = join(root, `${id}.mp4`)
      execFileSync(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=64x64:r=25`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', String(duration), '-c:v', 'libx264', '-c:a', 'aac', localFilePath], { windowsHide: true })
      const bytes = await readFile(localFilePath)
      return { id, name: id, assetType: 'Video', status: 'Active', sourceType: 'local_file', libraryKind: 'local', assetUrl: `hoodmagic-media://artifact/${id}`, localFilePath, sizeBytes: bytes.length, contentHash: digest(bytes), mimeType: 'video/mp4' }
    }
    const assets = [await makeOriginal('first', 3, 'red'), await makeOriginal('second', 6, 'blue')]
    await data.transact(current => ({ ...current, assetCache: { ...current.assetCache, items: assets } }))
    const initial = await repository.getWorkflow(workflowId)
    const seeded = await repository.applyCanvasCommand({ commandId: 'human-assets', workflowId, expectedGraphRevision: initial.revision, operations: [{
      type: 'add_nodes', nodes: assets.map((asset, index) => ({ type: 'video_asset', id: asset.id, position: { x: 0, y: index * 240 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, namespace: 'hoodmagic', status: 'Active' } })),
    }] })
    const clips = seeded.nodeIdentityAssignments.map(({ permanentNodeId: nodeId }, index) => ({ nodeId, inMs: index * 2000, outMs: index ? 5000 : 2000 }))
    expect(clips).toHaveLength(2)
    const create = { workflowId, expectedGraphRevision: seeded.graphRevision, name: 'Five-second opening', clips }
    const sourceDependencies = { managed, findAsset: async (id: string) => assets.find(asset => asset.id === id) }
    const source = { workflowId, nodeId: clips[0]!.nodeId }
    await expect(resolveNativeSequenceVideoSource(seeded.workflow, { ...source, workflowId: 'different' }, sourceDependencies)).rejects.toThrow('workflow_mismatch')
    await expect(resolveNativeSequenceVideoSource(seeded.workflow, { ...source, assetId: assets[1]!.id }, sourceDependencies)).rejects.toThrow('binding_invalid')
    await expect(resolveNativeSequenceVideoSource(seeded.workflow, source, { ...sourceDependencies, findAsset: async () => ({ ...assets[0]!, sourceType: 'remote', libraryKind: 'public_url' }) })).rejects.toThrow('not_local')
    await expect(resolveNativeSequenceVideoSource(seeded.workflow, source, { ...sourceDependencies, findAsset: async () => ({ ...assets[0]!, localFilePath: 'https://example.invalid/original.mp4' }) })).rejects.toThrow('not_local')
    await expect(harness.business.execute('canvas_sequence_create', create, scope('no-selection'))).rejects.toMatchObject({ code: 'canvas_sequence_selection_required' })
    const refs = await Promise.all(clips.map(async ({ nodeId }) => (await resolveCreativeCanvasSelection({ projects, workflows: repository }, projectId, sessionId, {
      kind: 'canvas_selection', id: '', schemaVersion: 1, projectId, sessionId, workItemId: workspaceItemId, workflowId, nodeId,
      sourceGraphRevision: seeded.graphRevision, target: { type: 'node' },
    }, true)).reference))

    let restored: CanvasCommandResult | undefined
    run = async (options, runtimeSessionId, inputId) => {
      expect(options.moduleForTool).toMatchObject({ canvas_sequence_create: 'canvas', canvas_sequence_patch: 'canvas' })
      const call = (toolName: string, args: unknown, callId: string): Promise<RuntimeToolReceipt> => options.tools.execute({ sessionId: runtimeSessionId, inputId, messageId: 'tool-message', callId, toolName, args }, AbortSignal.timeout(10000))
      await expect(call('canvas_sequence_create', { ...create, clips: [clips[0], { ...clips[1], outMs: 7000 }] }, 'too-long')).rejects.toMatchObject({ code: 'canvas_sequence_trim_out_of_bounds' })
      await expect(call('canvas_sequence_create', { ...create, clips: [clips[0], { ...clips[1], filePath: assets[1]!.localFilePath }] }, 'path')).rejects.toBeDefined()
      expect(dispatch).toHaveBeenCalledTimes(1)
      const created = await call('canvas_sequence_create', create, 'create')
      const command = created.result as CanvasCommandResult
      expect(created.state).toBe('completed')
      expect(created.targetRefs).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'canvas_node' })]))
      expect(created.targetRefs).not.toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'asset' })]))
      expect(await call('canvas_sequence_create', create, 'create')).toEqual(created)
      expect(dispatch).toHaveBeenCalledTimes(2)
      expect(dispatch.mock.calls[1]![0].operations.map(op => op.type)).toEqual(['add_nodes', 'connect_edges'])
      const graph = (await call('canvas_read', { workflowId }, 'read')).result as WorkflowDocument
      const timeline = graph.nodes.find(node => node.type === 'edit_sequence')!
      expect(command.changedNodeIds).toEqual([timeline.id])
      expect(graph.edges).toEqual(clips.map(({ nodeId }, order) => expect.objectContaining({ sourceNodeId: nodeId, sourceHandle: 'video', targetNodeId: timeline.id, targetHandle: 'sequenceMedia', order })))
      const sequence = timeline.data.sequence
      const items = sequence.tracks[0]!.clips
      expect(items).toEqual(clips.map(({ nodeId, ...trim }, index) => ({ id: expect.any(String), ...trim, startMs: index * 2000, muted: false, source: { nodeId, assetId: assets[index]!.id, contentHash: assets[index]!.contentHash, durationMs: (index ? 6 : 3) * 1000 } })))
      expect(editSequenceDurationMs(sequence)).toBe(5000)
      expect(JSON.stringify(created)).not.toContain('localFilePath')
      const patch = { workflowId, nodeId: timeline.id, expectedGraphRevision: graph.revision, expectedSequenceRevision: sequence.revision, edits: [{ clipId: items[1]!.id, outMs: 4600 }] }
      const edited = await call('canvas_sequence_patch', patch, 'patch')
      expect(edited.state).toBe('completed')
      const edit = edited.result as CanvasCommandResult
      const patched = edit.workflow.nodes.find(node => node.type === 'edit_sequence')!.data.sequence
      expect(editSequenceDurationMs(patched)).toBe(4600)
      await expect(call('canvas_sequence_patch', { ...patch, expectedGraphRevision: edit.graphRevision }, 'stale-sequence')).rejects.toBeDefined()
      // An unrelated manual edit remains even though the assistant patch is undone.
      const manual = await repository.applyCanvasCommand({ commandId: 'manual-position', workflowId, expectedGraphRevision: edit.graphRevision, operations: [{ type: 'move_nodes', positions: { [timeline.id]: { x: 720, y: 120 } } }] })
      restored = (await call('canvas_undo', { workflowId, expectedGraphRevision: manual.graphRevision, sourceOperationId: edited.operationId }, 'undo-patch')).result as CanvasCommandResult
      const undone = restored.workflow.nodes.find(node => node.type === 'edit_sequence')!
      expect(undone.position).toEqual({ x: 720, y: 120 })
      expect(undone.data.sequence).toEqual({ ...sequence, revision: patched.revision + 1 })

      const timelineIn = (result: CanvasCommandResult) => result.workflow.nodes.find(node => node.type === 'edit_sequence')!.data.sequence
      const apply = (base: CanvasCommandResult, edits: unknown[], id: string) => call('canvas_sequence_patch', {
        workflowId, nodeId: timeline.id, expectedGraphRevision: base.graphRevision,
        expectedSequenceRevision: timelineIn(base).revision, edits,
      }, id)
      const compensate = (toolName: 'canvas_undo' | 'canvas_redo', base: CanvasCommandResult, original: RuntimeToolReceipt, id: string) =>
        call(toolName, { workflowId, expectedGraphRevision: base.graphRevision, sourceOperationId: original.operationId }, id)
      const humanEdit = (base: CanvasCommandResult, edits: Extract<Parameters<typeof repository.applyCanvasCommand>[0]['operations'][number], { type: 'sequence_patch' }>['edits'], commandId: string) =>
        repository.applyCanvasCommand({ commandId, workflowId, expectedGraphRevision: base.graphRevision,
          operations: [{ type: 'sequence_patch', nodeId: timeline.id, expectedSequenceRevision: timelineIn(base).revision, edits }] })

      const first = items[0]!, second = items[1]!
      const split = { clipId: first.id, splitAtMs: 750, newClipId: 'new-right-clip' }
      const cue = { id: 'opening-caption', startMs: 10, endMs: 800, text: 'Opening' }
      const subtitle = { subtitleTrackId: 'opening-subtitles', subtitle: { cues: [cue] } }
      const noWrites = dispatch.mock.calls.length
      await expect(apply(restored, [{ trackId: 'video', trackKind: 'video', insertClip: first }], 'forged-insert')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
      await expect(apply(restored, [{ ...subtitle, subtitle: { cues: [{ ...cue, assetId: second.source.assetId }] } }], 'subtitle-with-asset')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
      await expect(apply(restored, [{ ...subtitle, subtitle: { cues: [{ ...cue, endMs: cue.startMs }] } }], 'invalid-cue-range')).rejects.toMatchObject({ code: 'canvas_sequence_patch_invalid' })
      await expect(apply(restored, [split, { clipId: second.id, muted: true }], 'mixed-patch')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
      await expect(apply(restored, [{ ...split, splitAtMs: 0 }], 'invalid-split-point')).rejects.toMatchObject({ code: 'creative_canvas_command_invalid' })
      expect(dispatch).toHaveBeenCalledTimes(noWrites)

      const didSplit = await apply(restored, [split], 'split-native')
      const splitGraph = didSplit.result as CanvasCommandResult
      expect(timelineIn(splitGraph).tracks[0]!.clips).toEqual([
        { ...first, outMs: 750 }, { ...first, id: split.newClipId, startMs: 750, inMs: 750 }, second,
      ])
      const afterMute = await humanEdit(splitGraph, [{ clipId: second.id, muted: true }], 'human-mute-other-clip')
      const undidSplit = await compensate('canvas_undo', afterMute, didSplit, 'undo-split-native')
      const joinedGraph = undidSplit.result as CanvasCommandResult
      expect(timelineIn(joinedGraph).tracks[0]!.clips).toEqual([first, { ...second, muted: true }])
      expect(timelineIn(joinedGraph).revision).toBe(timelineIn(afterMute).revision + 1)
      const redidSplit = await compensate('canvas_redo', joinedGraph, undidSplit, 'redo-split-native')
      const splitAgain = redidSplit.result as CanvasCommandResult
      const editedRight = await humanEdit(splitAgain, [{ clipId: split.newClipId, muted: true }], 'human-mute-split-half')
      const beforeConflict = dispatch.mock.calls.length
      await expect(compensate('canvas_undo', editedRight, redidSplit, 'undo-changed-split')).rejects.toMatchObject({ code: 'canvas_history_revision_conflict', outcome: 'not_executed' })
      expect(dispatch).toHaveBeenCalledTimes(beforeConflict)

      const added = await apply(editedRight, [subtitle], 'add-subtitles')
      const subtitled = added.result as CanvasCommandResult
      const changedCue = { ...cue, text: 'Revised opening' }
      const editedSubtitles = await apply(subtitled, [{ ...subtitle, subtitle: { cues: [changedCue] } }], 'edit-subtitles')
      const subtitleEdit = editedSubtitles.result as CanvasCommandResult
      expect(timelineIn(subtitleEdit).tracks[1]).toEqual({ id: subtitle.subtitleTrackId, kind: 'subtitle', clips: [], cues: [changedCue] })
      const changedElsewhere = await humanEdit(subtitleEdit, [{ clipId: second.id, outMs: 4600 }], 'human-edit-under-subtitles')
      const undidEdit = await compensate('canvas_undo', changedElsewhere, editedSubtitles, 'undo-subtitle-edit')
      const originalSubtitles = undidEdit.result as CanvasCommandResult
      expect(timelineIn(originalSubtitles).tracks[1]?.cues).toEqual([cue])
      expect(timelineIn(originalSubtitles).tracks[0]?.clips.at(-1)).toMatchObject({ outMs: 4600, muted: true })
      const removed = await compensate('canvas_undo', originalSubtitles, added, 'undo-subtitle-add')
      expect(timelineIn(removed.result as CanvasCommandResult).tracks).toHaveLength(1)
      const redidAdd = await compensate('canvas_redo', removed.result as CanvasCommandResult, removed, 'redo-subtitle-add')
      const subtitlesAgain = redidAdd.result as CanvasCommandResult
      expect(timelineIn(subtitlesAgain).tracks[1]?.cues).toEqual([cue])
      const humanSubtitle = await humanEdit(subtitlesAgain, [{ ...subtitle, subtitle: { cues: [changedCue] } }], 'human-edit-subtitle-track')
      const beforeSubtitleConflict = dispatch.mock.calls.length
      await expect(compensate('canvas_undo', humanSubtitle, redidAdd, 'undo-changed-subtitles')).rejects.toMatchObject({ code: 'canvas_history_revision_conflict', outcome: 'not_executed' })
      expect(dispatch).toHaveBeenCalledTimes(beforeSubtitleConflict)
      restored = humanSubtitle

    }
    const turn = 'make-opening'
    await harness.request({ type: 'send', operationId: turn, sessionId, text: 'Make the two attached videos an editable five-second opening; retain original audio.', context: refs })
    await vi.waitFor(async () => {
      if (runtimeFailure) throw runtimeFailure
      expect((await projects.get('operation', turn))?.value.phase).toBe('completed')
    }, { timeout: 10000 })
    expect(await harness.gates.list(projectId)).toEqual([])
    expect(restored).toBeDefined()
    const reloaded = await new WorkflowRepository({ dataDirectory: root }).getWorkflow(workflowId)
    expect(reloaded.nodes).toEqual(restored!.workflow.nodes)
    expect(reloaded.edges).toEqual(restored!.workflow.edges)
    expect(reloaded.appliedCanvasCommands).toEqual(expect.arrayContaining([expect.objectContaining({ commandId: restored!.commandId })]))
    expect(start).not.toHaveBeenCalled()
    const saved = await repository.applyCanvasCommand({ commandId: 'human-save-frame-recipe', workflowId,
      expectedGraphRevision: reloaded.revision, operations: [
        { type: 'add_nodes', nodes: [{ type: 'local_media_recipe', id: 'frame-recipe', position: { x: 440, y: 0 },
          data: { name: 'Extract opening frame', recipe: { kind: 'extract_frame', frame: { mode: 'first' } } } }] },
        { type: 'connect_edges', edges: [{ id: 'frame-source', sourceNodeId: clips[0]!.nodeId, sourceHandle: 'video', targetNodeId: 'frame-recipe', targetHandle: 'localMedia', order: 0 }] },
      ] })
    const nodeId = saved.nodeIdentityAssignments[0]!.permanentNodeId
    run = async (options, runtimeSessionId, inputId) => {
      expect(options.moduleForTool).toMatchObject({ [CANVAS_RUN_LOCAL_MEDIA_RECIPE]: 'canvas', [CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ]: 'canvas' })
      const call = (toolName: string, args: unknown, callId: string) => options.tools.execute({ sessionId: runtimeSessionId, inputId,
        messageId: 'recipe-tool-message', callId, toolName, args }, AbortSignal.timeout(10000))
      const args = { workflowId, nodeId, expectedGraphRevision: saved.graphRevision }
      await expect(call(CANVAS_RUN_LOCAL_MEDIA_RECIPE, { ...args, frame: { mode: 'last' } }, 'recipe-override')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
      await expect(call(CANVAS_RUN_LOCAL_MEDIA_RECIPE, { ...args, operationId: 'forged-id' }, 'recipe-forged-id')).rejects.toMatchObject({ code: 'tool_authority_invalid' })
      const started = await call(CANVAS_RUN_LOCAL_MEDIA_RECIPE, args, 'start-recipe')
      expect(started).toMatchObject({ phase: 'accepted', result: { nodeId, state: 'running', operationId: started.operationId } })
      expect(start.mock.calls[0]?.[0]).toEqual({ ...args, operationId: started.operationId, action: { kind: 'run_recipe' } })
      const observed = await call(CANVAS_RUN_LOCAL_MEDIA_RECIPE_READ, { workflowId, operationId: started.operationId }, 'inspect-recipe')
      expect(observed).toMatchObject({ phase: 'outcome_unknown', result: { operationId: started.operationId, state: 'unknown' } })
      expect(get.mock.calls[0]?.slice(0, 2)).toEqual([{ workflowId, operationId: started.operationId }, start.mock.calls[0]?.[1]])
      await expect(call(CANVAS_RUN_LOCAL_MEDIA_RECIPE, args, 'replace-unknown-recipe')).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
      expect((await harness.gates.list(projectId)).flatMap(gate => gate.value.unknownEffects)).toMatchObject([
        { operationId: started.operationId, tool: CANVAS_RUN_LOCAL_MEDIA_RECIPE, reason: 'outcome_unknown' },
      ])
    }
    const recipeTurn = 'run-saved-recipe'
    await harness.request({ type: 'send', operationId: recipeTurn, sessionId, text: 'Run the saved Extract opening frame recipe now.' })
    await vi.waitFor(async () => {
      if (runtimeFailure) throw runtimeFailure
      expect((await projects.get('operation', recipeTurn))?.value.phase).toBe('completed')
    }, { timeout: 10000 })
    expect(start).toHaveBeenCalledTimes(1)
    expect(await repository.getWorkflow(workflowId)).toEqual(saved.workflow)
    expect(unexpectedReference).not.toHaveBeenCalled()
    expect(network).not.toHaveBeenCalled()
  } finally {
    await harness.close()
    await database.close()
    await rm(root, { recursive: true, force: true })
  }
}, 20000)
