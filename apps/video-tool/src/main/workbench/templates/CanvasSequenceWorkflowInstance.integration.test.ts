import { EditProjectService } from '../../editProjects/EditProjectService'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { readFile, rename } from 'node:fs/promises'
import { editSequenceDurationMs, type AssetItem, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasTemplateInstanceRequest, CanvasTemplateSaveRequest } from '../../../shared/workbench/templates'
import { atomicWriteJson } from '../../persistence/atomicJson'
import { probeNativeSequenceVideo, resolveNativeSequenceMediaSource, resolveNativeSequenceVideoSource } from '../../videos/NativeSequenceVideoProbe'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { inspectMp4Video } from '../../assets/VideoInputMediaFacts'
import { CanvasLocalMediaService } from '../../workflows/CanvasLocalMediaService'
import { WorkflowInstanceRunner } from '../../workflows/WorkflowInstanceRunner'
import { readPublishedSequenceInstance } from './readPublishedSequenceInstance'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

const timeline = (workflow: { nodes: readonly WorkflowNode[] }) => {
  const node = workflow.nodes.find(node => node.type === 'edit_sequence')
  if (!node) throw new Error('Expected a native sequence node')
  return node
}

async function fixture() {
  const f = await templateServiceTestFixture()
  cleanups.push(f.close)
  const draft = await f.service.createCanvasTemplateDraft({ operationId: 'recipe-draft', title: 'Source Canvas', folderId: null })
  const data = await f.data.readStrict()
  const owner = data.workspaceItems.find(item => item.id === draft.workspaceItemId && item.kind === 'canvas')
  if (owner?.kind !== 'canvas') throw new Error('Missing fixture owner')
  const base = await f.repository.getPrimaryWorkflow(owner.workflowOwnerId)
  const makeVideo = async (id: string, duration: number, color: string) => {
    const file = join(f.root, id + '.mp4')
    execFileSync(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=32x32:r=10:d=' + duration,
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=' + duration, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', file], { windowsHide: true })
    const facts = await probeNativeSequenceVideo(file)
    const asset: AssetItem = { id, name: id, assetType: 'Video', libraryKind: 'local', assetUrl: 'hoodmagic-media://asset/' + id,
      status: 'Active', localFilePath: file, contentHash: facts.contentHash }
    return { asset, facts, file }
  }
  const a = await makeVideo('source-a', 3, 'red'), b = await makeVideo('source-b', 6, 'blue')
  const replacement = await makeVideo('replacement', 7, 'green')
  const remote: AssetItem = { id: 'remote-unused', name: 'Cloud material', assetType: 'Video', libraryKind: 'public_url', assetUrl: 'https://network-not-authorized.invalid/original.mp4', status: 'Active' }
  await f.data.transact(current => ({ ...current, assetCache: { ...current.assetCache, items: [a.asset, b.asset, replacement.asset, remote] } }))
  const assetNodes: WorkflowNode[] = [a.asset, b.asset, remote].map((asset, i) => ({
    id: 'source-node-' + i, type: 'video_asset', position: { x: 0, y: 120 * i },
    data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, namespace: 'public', status: 'Active' },
  }))
  const output: Extract<WorkflowNode, { type: 'edit_sequence' }> = {
    id: 'original-timeline-node', type: 'edit_sequence', position: { x: 280, y: 0 }, data: { name: 'Five seconds', sequence: {
      id: 'original-timeline-id', revision: 3, tracks: [{ id: 'picture', kind: 'video', clips: [a, b].map((item, i) => ({
        id: 'shot-' + i, startMs: 2000 * i, inMs: 2000 * i, outMs: i ? 5000 : 2000, muted: false,
        source: { nodeId: assetNodes[i]!.id, assetId: item.asset.id, ...item.facts },
      })) }],
    } },
  }
  const graph: WorkflowDocument = { ...base, revision: base.revision + 1, nodes: [...assetNodes, output], edges: assetNodes.map((node, order) => ({
    id: 'original-edge-' + order, sourceNodeId: node.id, sourceHandle: 'video', targetNodeId: output.id, targetHandle: 'sequenceMedia', order,
  })) }
  const path = getWorkflowFilePath(join(f.dataDirectory, 'workflows'), graph.id)
  await atomicWriteJson(path, graph)
  const save: CanvasTemplateSaveRequest = {
    operationId: 'sequence-v1', workspaceItemId: draft.workspaceItemId, expectedGraphRevision: graph.revision,
    metadata: templateTestMetadata('Reusable local opening'),
    // The second clip source is outside the selection; the selected unrelated video is dropped.
    sequenceSelection: { outputNodeId: output.id, nodeIds: [assetNodes[2]!.id, output.id, assetNodes[0]!.id] },
  }
  const publishVersion = async (request = save) => {
    await f.service.prepareCanvasTemplate(request)
    return f.service.commitCanvasTemplateSave(request.operationId)
  }
  const request = (templateId: string, items = [a.asset.id, replacement.asset.id]): CanvasTemplateInstanceRequest => ({
    templateId, operationId: 'recipe-instance', version: 1, title: 'Independent edit',
    slotBindings: items.map((assetId, i) => ({ slotId: 'video-' + (i + 1), assetId })),
  })
  return { ...f, a, b, replacement, remote, graph, output, save, publishVersion, request }
}

describe.skipIf(process.platform !== 'win32')('local sequence recipes with real Windows MP4 originals and native storage', () => {
  it('freezes just the used dependency closure, with no source identity, original, or network preparation', async () => {
    const f = await fixture()
    const collect = vi.spyOn(f.projects.capture, 'collect')
    await expect(f.service.prepareCanvasTemplate({ ...f.save, operationId: 'stale-recipe', expectedGraphRevision: f.graph.revision - 1 })).rejects.toMatchObject({ code: 'project_snapshot_changed' })
    const saved = await f.publishVersion()
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(version?.summary).toMatchObject({ nodeCount: 3, edgeCount: 2, originalBytes: 0, includesExamples: false, requiredSlots: [
      { id: 'video-1', nodeId: 'video-1', mediaKind: 'video', reason: 'bind_sequence_video' },
      { id: 'video-2', nodeId: 'video-2', mediaKind: 'video', reason: 'bind_sequence_video' },
    ] })
    const recipe = timeline(version!.bundle.canvas).data.sequence
    expect(editSequenceDurationMs(recipe)).toBe(5000)
    expect(recipe.tracks[0]?.clips).toMatchObject([
      { inMs: 0, outMs: 2000, muted: false, source: { nodeId: 'video-1', assetId: 'video-1', durationMs: 2000 } },
      { inMs: 2000, outMs: 5000, muted: false, source: { nodeId: 'video-2', assetId: 'video-2', durationMs: 5000 } },
    ])
    const persisted = JSON.stringify(version?.bundle)
    for (const privateValue of [f.a.asset.id, f.b.asset.id, f.a.facts.contentHash, f.b.facts.contentHash, f.remote.assetUrl, 'original-timeline-id'])
      expect(persisted).not.toContain(privateValue)
    expect(collect).not.toHaveBeenCalled()
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 20_000)

  it('exports the current linked edit instead of the recovery snapshot and remaps the imported copy', async () => {
    const f = await fixture()
    const editProjects = new EditProjectService(f.dataDirectory, f.repository)
    const linked = await editProjects.adoptCanvas({ workflowId: f.graph.id, nodeId: f.output.id, expectedGraphRevision: f.graph.revision })
    const trimmed = await editProjects.apply({ editProjectId: linked.id, operationId: 'portable-trim', expectedRevision: linked.revision,
      type: 'patch', edits: [{ clipId: 'shot-1', outMs: 4800 }] })
    expect(editSequenceDurationMs(trimmed.project.sequence)).toBe(4800)
    const latestGraph = await f.repository.getWorkflow(f.graph.id)
    expect(editSequenceDurationMs(timeline(latestGraph).data.sequence)).toBe(5000)
    const destination = join(f.exportDirectory, 'Linked edit.hoodproject')
    f.destination(destination)
    const captured = await f.projects.collector.collect({ operationId: 'linked-copy', workspaceItemId: f.save.workspaceItemId,
      expectedRevision: latestGraph.revision, signal: new AbortController().signal })
    expect(timeline(captured.bundle.canvas).data.editProjectId).toBeUndefined()
    expect(editSequenceDurationMs(timeline(captured.bundle.canvas).data.sequence)).toBe(4800)
    // Remove the unrelated remote material from the fixture before making the portable copy.
    const unrelated = latestGraph.nodes.find(node => node.id === 'source-node-2')!
    const cleaned = await f.repository.applyCanvasCommand({ commandId: 'portable-remove-unused', workflowId: latestGraph.id,
      expectedGraphRevision: latestGraph.revision, operations: [{ type: 'remove_nodes', nodeIds: [unrelated.id] }] })
    await expect(f.projects.transfers.export({ operationId: 'linked-export', workspaceItemId: f.save.workspaceItemId,
      expectedRevision: cleaned.graphRevision, format: 'zip', allowExternalDependencies: false })).resolves.toMatchObject({ cancelled: false })
    f.picker(destination)
    await f.projects.transfers.inspect({ operationId: 'linked-import', format: 'zip' })
    const copied = await f.projects.transfers.publish({ operationId: 'linked-import' })
    const node = timeline(copied.workflow)
    expect(node.data.editProjectId).toBeUndefined()
    expect(editSequenceDurationMs(node.data.sequence)).toBe(4800)
    expect(node.data.sequence.id).not.toBe(linked.id)
    expect(new Set(node.data.sequence.tracks[0]!.clips.map(clip => clip.source.assetId))).not.toContain(f.a.asset.id)
    expect(copied.workflow.edges.filter(edge => edge.targetNodeId === node.id)).toHaveLength(2)
    const adoptedCopy = await editProjects.adoptCanvas({ workflowId: copied.workflow.id, nodeId: node.id, expectedGraphRevision: copied.workflow.revision })
    expect(adoptedCopy.id).not.toBe(linked.id)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 20_000)

  it('rejects absent slots, arbitrary paths, remote videos and out-of-range replacements before transfer admission', async () => {
    const f = await fixture(), saved = await f.publishVersion()
    const admission = vi.spyOn(f.projects.transfers, 'prepareInternal')
    const missing = { ...f.request(saved.id, [f.a.asset.id]) }
    await expect(f.service.prepareCanvasTemplateInstance(missing)).rejects.toMatchObject({ code: 'sequence_recipe_bindings_required' })
    await expect(f.service.prepareCanvasTemplateInstance(f.request(saved.id, [f.a.asset.id, f.a.asset.id]))).rejects.toMatchObject({ code: 'sequence_recipe_trim_out_of_range' })
    await expect(f.service.prepareCanvasTemplateInstance(f.request(saved.id, [f.a.asset.id, f.remote.id]))).rejects.toMatchObject({ code: 'sequence_recipe_local_video_required' })
    const request = f.request(saved.id)
    const pathInjection = { ...request, slotBindings: [{ ...request.slotBindings![0]!, filePath: f.a.file }, request.slotBindings![1]!] }
    await expect(f.service.prepareCanvasTemplateInstance(pathInjection)).rejects.toMatchObject({ code: 'sequence_recipe_bindings_required' })
    expect(admission).not.toHaveBeenCalled()
    expect(await f.projects.transfers.get(request.operationId)).toBeUndefined()
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 20_000)

  it('round-trips an unbound recipe package and keeps its stable slot IDs executable', async () => {
    const f = await fixture(), saved = await f.publishVersion()
    const exported = await f.service.prepareCanvasTemplateExport({ operationId: 'recipe-export', templateId: saved.id, version: 1, format: 'zip' })
    const destination = join(f.exportDirectory, 'Local recipe.hoodproject')
    f.destination(destination)
    await expect(f.projects.transfers.export({ operationId: exported.operationId, workspaceItemId: exported.workspaceItemId,
      expectedRevision: exported.graphRevision, format: 'zip', allowExternalDependencies: true,
      confirmedExternalDependencyIds: exported.externalDependencies.map(item => item.id) })).resolves.toMatchObject({ cancelled: false })
    f.picker(destination)
    const imported = await f.service.inspectCanvasTemplateImport({ operationId: 'recipe-import', format: 'zip', folderId: null, includeExamples: true })
    expect(imported?.includesExamples).toBe(false)
    expect(imported?.requiredSlots).toEqual((await f.service.getWorkbenchTemplate(saved.id, 1)).canvas?.requiredSlots)
    const copy = await f.service.commitCanvasTemplateSave('recipe-import')
    const instance = f.request(copy.id)
    await f.service.prepareCanvasTemplateInstance(instance)
    const published = await f.projects.transfers.publish({ operationId: instance.operationId })
    expect(editSequenceDurationMs(timeline(published.workflow).data.sequence)).toBe(5000)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 20_000)

  it('compares recipe versions by edit and slot positions without depending on clip IDs', async () => {
    const f = await fixture()
    const saved = await f.publishVersion()
    const path = getWorkflowFilePath(join(f.dataDirectory, 'workflows'), f.graph.id)
    const track = f.output.data.sequence.tracks[0]!
    const renamedTrack = { ...track, id: 'new-track-id', clips: track.clips.map((clip, i) => ({ ...clip, id: `new-clip-${i}` })) }
    const publishWithClips = async (clips: typeof renamedTrack.clips, previous: typeof saved) => {
      const revision = f.graph.revision + previous.version
      const sequence = { id: 'new-sequence-id', revision, tracks: [{ ...renamedTrack, clips }] }
      const output = { ...f.output, data: { ...f.output.data, sequence } }
      await atomicWriteJson(path, { ...f.graph, revision, nodes: f.graph.nodes.map(node => node.id === output.id ? output : node) })
      return f.publishVersion({ ...f.save, operationId: `sequence-v${previous.version + 1}`, expectedGraphRevision: revision,
        templateId: saved.id, expectedTemplateRevision: previous.revision })
    }

    const v2 = await publishWithClips(renamedTrack.clips, saved)
    expect((await f.service.getWorkbenchTemplate(saved.id, 2)).sequenceVersionDiff).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 5000, after: 5000 }, clips: [], slots: [],
    })
    const v3 = await publishWithClips([{ ...renamedTrack.clips[0]!, muted: true }], v2)
    const firstShot = { videoTrack: 1, slot: 1, startMs: 0, inMs: 0, outMs: 2000, muted: false }
    const secondShot = { videoTrack: 1, slot: 2, startMs: 2000, inMs: 2000, outMs: 5000, muted: false }
    const secondSlot = { label: 'Video 2', minDurationMs: 5000 }
    expect((await f.service.getWorkbenchTemplate(saved.id)).sequenceVersionDiff).toEqual({
      fromVersion: 2, toVersion: 3, status: 'compared', durationMs: { before: 5000, after: 2000 },
      clips: [{ position: 1, before: firstShot, after: { ...firstShot, muted: true } }, { position: 2, before: secondShot }],
      slots: [{ position: 2, before: secondSlot }],
    })
    await publishWithClips(renamedTrack.clips, v3)
    expect((await f.service.getWorkbenchTemplate(saved.id)).sequenceVersionDiff).toEqual({
      fromVersion: 3, toVersion: 4, status: 'compared', durationMs: { before: 2000, after: 5000 },
      clips: [{ position: 1, before: { ...firstShot, muted: true }, after: firstShot }, { position: 2, after: secondShot }],
      slots: [{ position: 2, after: secondSlot }],
    })
  }, 30_000)

  it('publishes independent v1/v2 timelines, reopens sources, and recovers the same accepted operation', async () => {
    const f = await fixture(), saved = await f.publishVersion()
    const v1 = f.request(saved.id)
    await f.service.prepareCanvasTemplateInstance(v1)
    const v1Operation = await f.store.workbench({ type: 'getOperation', input: { id: v1.operationId } })
    expect(v1Operation?.state).toBe('inspected')
    await rename(f.replacement.file, f.replacement.file + '.removed')
    const restarted = f.createService()
    expect((await restarted.listWorkbenchTemplateOperations()).find(item => item.operationId === v1.operationId)?.resume).toEqual({ kind: 'canvas_instance', request: v1 })
    await expect(restarted.prepareCanvasTemplateInstance({ ...v1, slotBindings: [...v1.slotBindings!].reverse() })).resolves.toMatchObject({ state: 'inspected' })
    await expect(restarted.prepareCanvasTemplateInstance({ ...v1, slotBindings: f.request(saved.id, [f.a.asset.id, f.b.asset.id]).slotBindings! })).rejects.toMatchObject({ code: 'operation_conflict' })
    f.fail('index_ack')
    await expect(f.projects.transfers.publish({ operationId: v1.operationId })).rejects.toThrow('Injected index acknowledgement failure')
    const first = await f.projects.transfers.publish({ operationId: v1.operationId })
    await expect(restarted.prepareCanvasTemplateInstance(v1)).resolves.toMatchObject({ published: { workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id } })

    const trimmed = await f.repository.applyCanvasCommand({ commandId: 'new-recipe-trim', workflowId: f.graph.id,
      expectedGraphRevision: f.graph.revision, operations: [{ type: 'sequence_patch', nodeId: f.output.id,
        expectedSequenceRevision: f.output.data.sequence.revision, edits: [{ clipId: 'shot-1', outMs: 4500 }] }] })
    const newer = await f.publishVersion({ ...f.save, operationId: 'sequence-v2', expectedGraphRevision: trimmed.graphRevision, templateId: saved.id, expectedTemplateRevision: saved.revision })
    expect(newer.version).toBe(2)
    expect((await restarted.getWorkbenchTemplate(saved.id, 1)).sequenceVersionDiff).toBeUndefined()
    const previousShot = { videoTrack: 1, slot: 2, startMs: 2000, inMs: 2000, outMs: 5000, muted: false }
    expect((await restarted.getWorkbenchTemplate(saved.id, 2)).sequenceVersionDiff).toEqual({
      fromVersion: 1, toVersion: 2, status: 'compared', durationMs: { before: 5000, after: 4500 },
      clips: [{ position: 2, before: previousShot, after: { ...previousShot, outMs: 4500 } }],
      slots: [{ position: 2, before: { label: 'Video 2', minDurationMs: 5000 }, after: { label: 'Video 2', minDurationMs: 4500 } }],
    })
    const v2 = { ...f.request(saved.id, [f.b.asset.id, f.b.asset.id]), operationId: 'second-recipe-instance', version: 2 }
    await restarted.prepareCanvasTemplateInstance(v2)
    const second = await f.projects.transfers.publish({ operationId: v2.operationId })
    const coldReader = new WorkflowRepository({ dataDirectory: f.dataDirectory, assertProjectExists: id => f.data.assertExistingWorkflowOwner(id) })
    const firstGraph = await coldReader.getWorkflow(first.workflow.id), secondGraph = await coldReader.getWorkflow(second.workflow.id)
    const firstSequence = timeline(firstGraph).data.sequence, secondSequence = timeline(secondGraph).data.sequence
    expect(first.workspaceItemId).not.toBe(second.workspaceItemId)
    expect(firstSequence.id).not.toBe(secondSequence.id)
    expect(firstSequence.tracks[0]!.id).not.toBe(secondSequence.tracks[0]!.id)
    expect(firstSequence.tracks[0]!.clips[0]!.id).not.toBe(secondSequence.tracks[0]!.clips[0]!.id)
    expect(editSequenceDurationMs(firstSequence)).toBe(5000)
    expect(editSequenceDurationMs(secondSequence)).toBe(4500)
    const assets = (await f.data.readStrict()).assetCache.items
    for (const [graph, sequence, hashes] of [[firstGraph, firstSequence, [f.a.facts.contentHash, f.replacement.facts.contentHash]],
      [secondGraph, secondSequence, [f.b.facts.contentHash, f.b.facts.contentHash]]] as const) {
      for (const [i, clip] of sequence.tracks[0]!.clips.entries()) {
        expect(graph.edges).toContainEqual(expect.objectContaining({ sourceNodeId: clip.source.nodeId, targetNodeId: timeline(graph).id, targetHandle: 'sequenceMedia' }))
        const { filePath, ...facts } = await resolveNativeSequenceVideoSource(graph, { workflowId: graph.id, nodeId: clip.source.nodeId, assetId: clip.source.assetId }, {
          managed: f.library.managed, findAsset: async id => assets.find(item => item.id === id),
        })
        expect(facts).toEqual(clip.source)
        expect(facts.contentHash).toBe(hashes[i])
        expect(filePath).not.toBe(f.replacement.file)
        expect(clip.muted).toBe(false)
      }
    }
    const editedFirst = await f.repository.applyCanvasCommand({ commandId: 'edit-first-instance', workflowId: firstGraph.id,
      expectedGraphRevision: firstGraph.revision, operations: [{ type: 'sequence_patch', nodeId: timeline(firstGraph).id,
        expectedSequenceRevision: firstSequence.revision, edits: [{ clipId: firstSequence.tracks[0]!.clips[1]!.id, outMs: 4800 }] }] })
    expect(editSequenceDurationMs(timeline(editedFirst.workflow).data.sequence)).toBe(4800)
    expect(await coldReader.getWorkflow(secondGraph.id)).toEqual(secondGraph)
    const frozenV1 = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(editSequenceDurationMs(timeline(frozenV1!.bundle.canvas).data.sequence)).toBe(5000)
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 30_000)
})

describe.skipIf(process.platform !== 'win32')('local mixed-media timeline templates', () => {
  it('binds typed still and WAV slots independently and preserves editable Unicode subtitles', async () => {
    const f = await fixture()
    const makeAsset = (name: string, type: 'Image' | 'Audio', args: string[]): AssetItem => {
      const localFilePath = join(f.root, name)
      execFileSync(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', ...args, localFilePath], { windowsHide: true })
      return { id: name, name, assetType: type, libraryKind: 'local', status: 'Active',
        assetUrl: `${type === 'Image' ? 'hoodmagic-image' : 'hoodmagic-media'}://asset/${name}`, localFilePath }
    }
    const still = makeAsset('still.png', 'Image', ['-f', 'lavfi', '-i', 'color=yellow:s=32x32', '-frames:v', '1', '-threads', '1'])
    const sound = makeAsset('sound.wav', 'Audio', ['-f', 'lavfi', '-i', 'sine=frequency=550:sample_rate=48000:duration=3', '-c:a', 'pcm_s16le'])
    await f.data.transact(current => ({ ...current, assetCache: { ...current.assetCache, items: [...current.assetCache.items, still, sound] } }))
    const imageNode: WorkflowNode = { id: 'still-node', type: 'image_asset', position: { x: 0, y: 360 }, data: {
      assetId: still.id, assetUrl: still.assetUrl, name: still.name, namespace: 'public', status: 'Active',
    } }
    const audioNode: WorkflowNode = { id: 'audio-node', type: 'audio_asset', position: { x: 0, y: 480 }, data: {
      assetId: sound.id, assetUrl: sound.assetUrl, name: sound.name, namespace: 'public', status: 'Active',
    } }
    const renderNode: WorkflowNode = { id: 'native-render-recipe', type: 'local_media_recipe', position: { x: 600, y: 0 }, data: {
      name: 'Opening film', recipe: { kind: 'render_sequence', width: 640, height: 360, frameRate: { numerator: 24, denominator: 1 } },
    } }
    const graph: WorkflowDocument = { ...f.graph, revision: f.graph.revision + 1, nodes: [...f.graph.nodes, imageNode, audioNode, renderNode], edges: [...f.graph.edges,
      { id: 'render-link', sourceNodeId: f.output.id, sourceHandle: 'sequence', targetNodeId: renderNode.id, targetHandle: 'localMedia', order: 0 },
      { id: 'still-link', sourceNodeId: imageNode.id, sourceHandle: 'image', targetNodeId: f.output.id, targetHandle: 'sequenceMedia', order: 3 },
      { id: 'audio-link', sourceNodeId: audioNode.id, sourceHandle: 'audio', targetNodeId: f.output.id, targetHandle: 'sequenceMedia', order: 4 },
    ] }
    const facts = async (node: WorkflowNode) => {
      const { filePath: _path, ...source } = await resolveNativeSequenceMediaSource(graph, { workflowId: graph.id, nodeId: node.id }, {
        managed: f.library.managed, findAsset: async id => [still, sound].find(asset => asset.id === id),
      })
      return source
    }
    const output = timeline(graph), first = output.data.sequence.tracks[0]!.clips[0]!
    const cue = { id: 'caption-cue', startMs: 300, endMs: 1700, text: 'HoodMagic 中文字幕' }
    output.data.sequence = { ...output.data.sequence, revision: 4, tracks: [
      { id: 'picture', kind: 'video', clips: [first, { id: 'still-clip', source: await facts(imageNode), startMs: 2000, inMs: 0, outMs: 3000, muted: true }] },
      { id: 'sound', kind: 'audio', clips: [{ id: 'sound-clip', source: await facts(audioNode), startMs: 1000, inMs: 0, outMs: 3000, muted: false }] },
      { id: 'caption', kind: 'subtitle', clips: [], cues: [cue] },
    ] }
    await atomicWriteJson(getWorkflowFilePath(join(f.dataDirectory, 'workflows'), graph.id), graph)
    const saved = await f.publishVersion({ ...f.save, expectedGraphRevision: graph.revision, sequenceSelection: {
      outputNodeId: f.output.id, nodeIds: [f.output.id, renderNode.id],
    } })
    const request = f.request(saved.id, [f.a.asset.id])
    const bindings = [{ slotId: 'video-1', assetId: f.a.asset.id }, { slotId: 'image-1', assetId: still.id }, { slotId: 'audio-1', assetId: sound.id }]
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(version?.summary.requiredSlots.map(slot => [slot.id, slot.mediaKind])).toEqual([['video-1', 'video'], ['image-1', 'image'], ['audio-1', 'audio']])
    expect(JSON.stringify(version?.bundle)).not.toContain(still.id)
    await expect(f.service.prepareCanvasTemplateInstance({ ...request, operationId: 'mixed-invalid', slotBindings: bindings.map(binding =>
      binding.slotId === 'audio-1' ? { ...binding, assetId: still.id } : binding) })).rejects.toMatchObject({ code: 'sequence_recipe_local_media_required' })
    await f.service.prepareCanvasTemplateInstance({ ...request, slotBindings: bindings })
    const instance = await f.projects.transfers.publish({ operationId: request.operationId })
    const liveData = await f.data.readStrict()
    const owner = liveData.workspaceItems.find(item => item.kind === 'canvas' && item.id === instance.workspaceItemId)
    if (owner?.kind !== 'canvas') throw new Error('Missing published instance')
    const published = await f.repository.getPrimaryWorkflow(owner.workflowOwnerId)
    const sequence = timeline(published).data.sequence
    expect(editSequenceDurationMs(sequence)).toBe(5000)
    expect(sequence.tracks.map(track => track.kind)).toEqual(['video', 'audio', 'subtitle'])
    expect(sequence.tracks[2]?.cues?.[0]).toMatchObject({ startMs: cue.startMs, endMs: cue.endMs, text: cue.text })
    const sourceTypes = sequence.tracks.flatMap(track => track.clips.map(clip => published.nodes.find(node => node.id === clip.source.nodeId)?.type))
    expect(sourceTypes).toEqual(['video_asset', 'image_asset', 'audio_asset'])
    const render = published.nodes.find(node => node.type === 'local_media_recipe')
    expect(render).toMatchObject({ id: expect.not.stringMatching(/^native-render-recipe$/u), data: renderNode.data })
    expect(published.edges).toContainEqual(expect.objectContaining({ sourceNodeId: timeline(published).id, targetNodeId: render?.id, targetHandle: 'localMedia' }))
    const metadata = await readPublishedSequenceInstance({ dataDirectory: f.dataDirectory, store: f.store, readData: () => f.data.readStrict() }, instance.workspaceItemId)
    expect(metadata).toMatchObject({ templateVersion: 1, sequenceId: sequence.id, renderNodeId: render?.id })
    const assertOwner = async () => { await f.data.assertExistingWorkflowOwner(owner.workflowOwnerId) }
    const readWorkflow = (id: string) => f.repository.getWorkflow(id)
    const media = new CanvasLocalMediaService({ dataDirectory: f.dataDirectory, readWorkflow,
      resolveOriginal: (workflow, nodeId) => resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId }, {
        managed: f.library.managed, findAsset: async id => (await f.data.readStrict()).assetCache.items.find(asset => asset.id === id),
      }),
      importOriginal: async (file, signal) => ({ contentId: (await f.library.managed.importFile(file.filePath, { signal })).content.id }),
    })
    try {
      const makeRunner = () => new WorkflowInstanceRunner({ dataDirectory: f.dataDirectory, readWorkflow, media, assertOwner,
        resolveInstance: id => readPublishedSequenceInstance({ dataDirectory: f.dataDirectory, store: f.store, readData: () => f.data.readStrict() }, id),
      })
      const run = await makeRunner().start({ workspaceItemId: instance.workspaceItemId, operationId: 'mixed-render', name: 'Opening film',
        expectedGraphRevision: published.revision, expectedSequenceRevision: sequence.revision }, assertOwner)
      expect(run.render.action).toMatchObject({ width: 640, height: 360, frameRate: { numerator: 24, denominator: 1 } })
      const reopened = makeRunner()
      await vi.waitFor(async () => expect(await reopened.getRun(instance.workspaceItemId, run.operationId, assertOwner)).toMatchObject({
        state: 'succeeded', receipt: { durationMs: 5000, artifacts: [{ role: 'video' }] },
      }), { timeout: 15000, interval: 100 })
      const finished = await reopened.getRun(instance.workspaceItemId, run.operationId, assertOwner)
      const file = await f.library.managed.resolve(finished!.receipt!.artifacts![0]!.contentId)
      expect(inspectMp4Video(await readFile(file.filePath))).toMatchObject({ width: 640, height: 360 })
    } finally { await media.dispose() }

    expect(f.notCalled).not.toHaveBeenCalled()
  }, 30000)
})
