import { createHash } from 'node:crypto'
import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseBuffer } from 'music-metadata'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult, WorkflowAudioGenerationNode, WorkflowTextGenerationNode, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { CanvasTextDocumentSaveService } from '../../workflows/CanvasTextDocumentSaveService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { NativeObservationResult } from './NativeMediaObservation'
import { audioTone, createNativeTextVideoAudioChainFixture as fixture } from './NativeTextVideoAudioChainFixture'

const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const out = resolve('../../output/project-canvas/retirement-native-media')

describe('native Canvas text, audio and video delivery chains', () => {
  it('B04 generates a real editable text document, retains an immutable original, saves human text with CAS and continues from that current document across disk reopening', async () => {
    const f = await fixture(), initialPrompt = '写一句关于黄昏纸船的中文故事。', manualText = '人工保留：纸船的名字叫归航。'
    let failure: unknown
    try {
      const initial = await f.getWorkflow(f.canvas.workflowId)
      const created = (await f.execute('canvas_create_nodes', { workflowId: initial.id, expectedGraphRevision: initial.revision, nodes: [{ key: 'native-text', kind: 'text', position: { x: 80, y: 80 }, prompt: initialPrompt }] }, 'b04-create-text')).result as CanvasCommandResult
      const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'native-text')!.permanentNodeId
      const native = await f.getWorkflow(initial.id), node = native.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      expect(node.type).toBe('text_generation'); expect(node.data.modelConfigId).toBe(f.model.id)
      const preflight = await f.execute('canvas_preflight', { workflowId: native.id, nodeId, expectedWorkflowRevision: native.revision }, 'b04-initial-preflight')
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'B04-native-construction-and-preflight.json'), JSON.stringify({ status: (preflight.result as { ok: boolean }).ok ? 'Passed' : 'Failed', node, preflight, submissions: f.submissions }, null, 2))
      expect(preflight.result).toMatchObject({ ok: true })
      const accepted = await f.execute('canvas_generate', { workflowId: native.id, nodeId, expectedWorkflowRevision: native.revision }, 'b04-generate-original'), run = accepted.result as GenerationRun
      await f.host.waitForRun(run.id); await f.text.waitForIdle()
      const completed = await f.host.queries.requireRun(run.id), view = await f.text.getNodeView(native.id, nodeId), artifact = view.artifacts.find(item => item.runId === run.id)!
      expect(completed).toMatchObject({ status: 'succeeded', owner: { kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, nodeId }, configurationSnapshot: { modelConfigId: f.model.id, upstreamModel: 'gpt-6-astra' } })
      expect(completed.inputSnapshot.prompt).toBe(initialPrompt); expect(view.activeText).toBe(f.submissions[0]!.output)
      const originalText = await f.host.resolveTextArtifact(artifact)
      expect(originalText).toBe(f.submissions[0]!.output); expect(artifact.contentIdentity).toBe(`sha256:${digest(originalText!)}`)
      expect(f.submissions).toHaveLength(1); expect(await f.execute('canvas_generate', { workflowId: native.id, nodeId, expectedWorkflowRevision: native.revision }, 'b04-generate-original')).toEqual(accepted)
      const generatedWorkflow = await f.getWorkflow(native.id), generatedNode = generatedWorkflow.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      expect(generatedNode.data.documentText).toBe(originalText)
      const selected = await f.host.queries.getSelection(native.id, nodeId)
      if (!selected?.runId || !selected.artifactId) throw new Error('Native text selection was not committed.')
      const human = new CanvasTextDocumentSaveService({ workflows: f.f.repository, generationHost: f.host })
      const command = { commandId: 'b04-human-body', workflowId: native.id, expectedGraphRevision: generatedWorkflow.revision, operations: [{ type: 'edit_text_document' as const, nodeId, documentText: manualText, selection: { revision: selected.revision, runId: selected.runId, artifactId: selected.artifactId } }] }
      const edited = await human.apply(command)
      expect((await f.text.getNodeView(native.id, nodeId)).activeText).toBe(manualText)
      await expect(human.apply({ ...command, commandId: 'b04-human-stale', operations: [{ ...command.operations[0]!, documentText: '必须拒绝的旧版本覆盖。' }] })).rejects.toThrow()
      expect((await f.text.getNodeView(native.id, nodeId)).activeText).toBe(manualText)
      expect(await f.host.resolveTextArtifact(artifact)).toBe(originalText)
      const current = await f.getWorkflow(native.id), currentNode = current.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      const prompt = '保留现有人工正文并续写一句，不要改掉纸船的名字。'
      const prepared = await f.execute('canvas_apply', { workflowId: native.id, expectedGraphRevision: current.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...currentNode, data: { ...currentNode.data, generationPrompt: prompt, includeDocumentContext: true } }] }] }, 'b04-continue-prompt')
      const nextRevision = (prepared.result as CanvasCommandResult).graphRevision
      const next = (await f.execute('canvas_generate', { workflowId: native.id, nodeId, expectedWorkflowRevision: nextRevision }, 'b04-continue-generate')).result as GenerationRun
      await f.host.waitForRun(next.id); await f.text.waitForIdle()
      expect(await f.host.queries.requireRun(next.id)).toMatchObject({ status: 'succeeded', inputSnapshot: { prompt, documentText: manualText } })
      expect(f.submissions).toHaveLength(2); expect(JSON.stringify(f.submissions[1]!.body)).toContain(manualText)
      expect((await f.text.getNodeView(native.id, nodeId)).activeText).toContain(manualText)
      expect(await f.host.resolveTextArtifact(artifact)).toBe(originalText)
      const reopenedWorkflow = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(native.id)
      expect((reopenedWorkflow.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode).data.documentText).toBe(f.submissions[1]!.output)
      const reopenedStore = new SqliteGenerationRepository(f.f.databasePath)
      let projection
      try { projection = await reopenedStore.readAtomicProjection(native.id); expect(projection.runs.filter(item => item.nodeId === nodeId)).toHaveLength(2); expect(projection.artifacts.find(item => item.id === artifact.id)).toEqual(artifact) } finally { await reopenedStore.close() }
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([]); expect(f.f.notCalled).not.toHaveBeenCalled()
      await writeFile(join(out, 'B04-complete-native-text-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Actual V5 credential/install/discovery/default, Main text adapter/HTTP serialization, production business ports/Harness journal, native scheduler/SQLite, immutable controlled original, editable graph body, human document/selection transaction and stale CAS refusal, continuation from exact current human body, disk graph and separate SQLite readers. Only provider HTTP returns deterministic local text. No autonomous planning model, paid media, production Electron Main process or packaged UI.', profileDirectory: f.f.root, ...f.created, ...f.canvas, nodeId, preflight, accepted, completed, artifact, originalText, selected, humanGraphRevision: edited.graphRevision, next, reopenedWorkflow, projection, submissions: f.submissions, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
      await writeFile(join(out, 'B04-original.txt'), originalText!, 'utf8')
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `B04-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, profileDirectory: f.f.root, submissions: f.submissions, workflow: await f.getWorkflow(f.canvas.workflowId), operations: await f.projects.list('operation', f.created.projectId) }, null, 2)) }
      await f.close()
    }
  }, 60000)

  it('B07 audio generates decoded native originals, recovers a durable completed receipt after a real local CAS collision, selects history and preserves human changes on disk', async () => {
    const f = await fixture(), prompt = '请朗读第一条候选音频。'
    let failure: unknown
    try {
      const graph = await f.getWorkflow(f.canvas.workflowId)
      const created = (await f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [{ key: 'native-audio', kind: 'audio', position: { x: 80, y: 120 }, prompt }] }, 'b07-audio-create')).result as CanvasCommandResult
      const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'native-audio')!.permanentNodeId
      const initial = await f.getWorkflow(graph.id), node = initial.nodes.find(item => item.id === nodeId) as WorkflowAudioGenerationNode
      expect(node).toMatchObject({ type: 'audio_generation', data: { prompt, audioIntent: 'speech', modelConfigId: f.audioModel.id, parameterState: { schemaId: 'minimax_speech_v1', values: { format: 'mp3' } } } })
      expect((await f.execute('canvas_preflight', { workflowId: graph.id, nodeId, expectedWorkflowRevision: initial.revision }, 'b07-audio-preflight')).result).toMatchObject({ ok: true })
      const first = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: initial.revision }, 'b07-audio-first')).result as GenerationRun
      await f.host.waitForRun(first.id)
      const firstComplete = await f.host.queries.requireRun(first.id), firstArtifact = (await f.host.queries.getArtifacts(first.id))[0]!
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'B07-audio-first-run.json'), JSON.stringify({ firstComplete, firstArtifact, submissions: f.audioSubmissions }, null, 2))
      expect(firstComplete).toMatchObject({ status: 'succeeded', owner: { kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, nodeId }, configurationSnapshot: { modelConfigId: f.audioModel.id, upstreamModel: 'speech-2.8-hd' } })
      const firstOriginal = await f.audioArtifacts.get(firstArtifact.id)
      expect(firstOriginal).toBeDefined(); expect((await parseBuffer(await readFile(firstOriginal!.filePath), { mimeType: 'audio/mpeg' })).format.duration).toBeGreaterThan(0.4)
      expect(digest(await readFile(firstOriginal!.filePath))).toBe(f.audioSubmissions[0]!.hash)
      const secondPrompt = '请朗读第二条不同的候选音频。', current = await f.getWorkflow(graph.id), currentNode = current.nodes.find(item => item.id === nodeId) as WorkflowAudioGenerationNode
      const update = (await f.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: current.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...currentNode, data: { ...currentNode.data, prompt: secondPrompt } }] }] }, 'b07-audio-next-prompt')).result as CanvasCommandResult
      // An actual empty directory at the new content hash blocks atomic file publication.
      // It belongs only to this isolated profile; no successful original is touched.
      const secondBytes = audioTone(1), collision = join(f.f.dataDirectory, 'generated-results', 'audio', 'content', `${digest(secondBytes)}.mp3`)
      await mkdir(collision)
      const second = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: update.graphRevision }, 'b07-audio-second')).result as GenerationRun
      await f.host.waitForRun(second.id)
      const saveFailed = await f.host.queries.requireRun(second.id)
      await writeFile(join(out, 'B07-audio-original-save-failure.json'), JSON.stringify({ expectedFault: 'Real local atomic publication collision after a complete MiniMax HTTP response', saveFailed, submissions: f.audioSubmissions }, null, 2))
      expect(saveFailed).toMatchObject({ status: 'failed', error: { code: 'audio_result_save_failed', recoveryAvailable: true } })
      expect(f.audioSubmissions).toHaveLength(2); expect(await f.host.queries.getArtifacts(second.id)).toEqual([])
      await rmdir(collision)
      const recovered = await f.audio.recoverResult(second.id, 'b07-audio-recover-same-receipt')
      await f.host.waitForRun(recovered.id)
      const recoveredComplete = await f.host.queries.requireRun(recovered.id), recoveredArtifact = (await f.host.queries.getArtifacts(recovered.id))[0]!
      expect(recoveredComplete).toMatchObject({ status: 'succeeded', submittedBy: 'recovery', inputSnapshot: { prompt: secondPrompt } })
      expect(f.audioSubmissions).toHaveLength(2)
      const secondOriginal = await f.audioArtifacts.get(recoveredArtifact.id)
      expect(secondOriginal!.contentHash).toBe(digest(secondBytes)); expect(secondOriginal!.contentHash).not.toBe(firstOriginal!.contentHash)
      const selected = await f.host.queries.getSelection(graph.id, nodeId)
      expect(selected!.artifactId).toBe(recoveredArtifact.id)
      const pinned = await f.audio.pinArtifact({ commandId: 'b07-audio-pin-first', workflowId: graph.id, nodeId, runId: first.id, artifactId: firstArtifact.id, expectedSelectionRevision: selected!.revision })
      expect(pinned).toMatchObject({ policy: 'pinned', runId: first.id, artifactId: firstArtifact.id })
      await expect(f.audio.pinArtifact({ commandId: 'b07-audio-stale-pin', workflowId: graph.id, nodeId, runId: recovered.id, artifactId: recoveredArtifact.id, expectedSelectionRevision: selected!.revision })).rejects.toThrow()
      const observed = (await f.execute('native_observe', { source: { kind: 'generation_run', id: first.id, revision: firstComplete.revision }, artifactId: firstArtifact.id, expectedContentHash: firstOriginal!.contentHash, method: 'original' }, 'b07-audio-observe-pinned')).result as NativeObservationResult
      expect(observed.media[0]).toMatchObject({ type: 'audio', mimeType: 'audio/mpeg', method: 'original_audio', contentHash: firstOriginal!.contentHash })
      expect(digest(Buffer.from(observed.media[0]!.data, 'base64'))).toBe(firstOriginal!.contentHash)
      const beforeHuman = await f.getWorkflow(graph.id), beforeHumanNode = beforeHuman.nodes.find(item => item.id === nodeId) as WorkflowAudioGenerationNode, humanPrompt = '人工续改：保留首条已选音频，下一次语速更慢。'
      const human = await f.f.repository.applyCanvasCommand({ commandId: 'b07-audio-human-edit', workflowId: graph.id, expectedGraphRevision: beforeHuman.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...beforeHumanNode, data: { ...beforeHumanNode.data, prompt: humanPrompt, parameterState: { ...beforeHumanNode.data.parameterState!, values: { ...beforeHumanNode.data.parameterState!.values, speed: 0.8 } } } }] }] })
      const reopenedWorkflow = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(graph.id), reopened = new SqliteGenerationRepository(f.f.databasePath)
      let projection
      try { projection = await reopened.readAtomicProjection(graph.id); expect(projection.selections.find(item => item.nodeId === nodeId)).toMatchObject({ policy: 'pinned', artifactId: firstArtifact.id }); expect(projection.artifacts.filter(item => item.nodeId === nodeId)).toHaveLength(2) } finally { await reopened.close() }
      expect((reopenedWorkflow.nodes.find(item => item.id === nodeId) as WorkflowAudioGenerationNode).data).toMatchObject({ prompt: humanPrompt, parameterState: { values: { speed: 0.8 } } })
      expect((await f.audio.getNodeView(graph.id, nodeId)).activeArtifact!.id).toBe(firstArtifact.id)
      expect(await f.host.queries.requireRun(first.id)).toEqual(firstComplete); expect(await readFile(firstOriginal!.filePath)).toEqual(f.audioOriginals[0])
      await writeFile(join(out, 'B07-audio-native-chain-proof.json'), JSON.stringify({ status: 'Passed', acceptanceBoundary: 'B07 audio subchain; video has its separate proof.', boundary: 'Production V5 installation/default and Main audio adapter, real HTTP JSON/hex serialization, native scheduler/SQLite, MP3 validator and controlled original CAS, actual on-disk publication fault, same-source durable-receipt recovery without provider resubmission, historical artifact selection and stale CAS refusal, exact audio observation and human editable graph preserved across separate disk readers. Only HTTP response is a deterministic local transport. No real supplier, autonomous planning model, production Electron Main process or packaged UI.', profileDirectory: f.f.root, ...f.created, ...f.canvas, nodeId, firstComplete, firstArtifact, firstOriginal, saveFailed, recoveredComplete, recoveredArtifact, secondOriginal, pinned, observed, humanGraphRevision: human.graphRevision, reopenedWorkflow, projection, submissions: f.audioSubmissions, realMediaSupplier: 'Unrun', autonomousRealModel: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', videoSubchainProof: 'B07-video-native-chain-proof.json' }, null, 2))
      await writeFile(join(out, 'B07-audio-first-original.mp3'), await readFile(firstOriginal!.filePath)); await writeFile(join(out, 'B07-audio-second-original.mp3'), await readFile(secondOriginal!.filePath))
    } catch (error) { failure = error; throw error }
    finally { if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `B07-audio-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, profileDirectory: f.f.root, submissions: f.audioSubmissions, workflow: await f.getWorkflow(f.canvas.workflowId), projection: await f.f.database.readAtomicProjection(f.canvas.workflowId) }, null, 2)) }; await f.close() }
  }, 60000)

  it('B07 video generates decoded production-native MP4 originals, observes actual frames, selects a historical candidate and preserves manual graph edits across disk readers', async () => {
    const f = await fixture(), prompt = '第一版视频：红色纸船平稳驶向港口。'
    let failure: unknown
    try {
      const graph = await f.getWorkflow(f.canvas.workflowId), created = (await f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [{ key: 'native-video', kind: 'video', position: { x: 80, y: 160 }, prompt }] }, 'b07-video-create')).result as CanvasCommandResult
      const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'native-video')!.permanentNodeId, initial = await f.getWorkflow(graph.id), node = initial.nodes.find(item => item.id === nodeId) as WorkflowVideoGenerationNode
      expect(node).toMatchObject({ type: 'video_generation', data: { prompt, modelConfigId: f.videoModel.id } })
      const preflight = await f.execute('canvas_preflight', { workflowId: graph.id, nodeId, expectedWorkflowRevision: initial.revision }, 'b07-video-preflight')
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'B07-video-native-construction-and-preflight.json'), JSON.stringify({ node, preflight, videoRequests: f.videoRequests }, null, 2))
      expect(preflight.result).toMatchObject({ ok: true })
      const first = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: initial.revision }, 'b07-video-first')).result as GenerationRun
      await f.host.waitForRun(first.id)
      const firstComplete = await f.host.queries.requireRun(first.id), firstArtifact = (await f.host.queries.getArtifacts(first.id))[0]!
      await writeFile(join(out, 'B07-video-first-run.json'), JSON.stringify({ firstComplete, firstArtifact, requests: f.videoRequests, downloads: f.videoDownloads }, null, 2))
      expect(firstComplete).toMatchObject({ status: 'succeeded', owner: { kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, nodeId }, configurationSnapshot: { modelConfigId: f.videoModel.id } })
      const firstOriginal = (await f.video.resolveArtifact(firstArtifact.id, firstArtifact.contentIdentity))!, firstBytes = await readFile(firstOriginal.filePath)
      expect(firstOriginal.sha256).toBe(digest(firstBytes)); expect(firstBytes).toEqual(f.videoOriginals[0])
      const mediaFacts = await inspectVideoInputFile(firstOriginal.filePath, 'Video')
      expect(mediaFacts).toMatchObject({ mimeType: 'video/mp4', width: 1280, height: 720 }); expect(mediaFacts.durationSeconds).toBeGreaterThan(0.9)
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
      const observed = (await f.execute('native_observe', { source: { kind: 'generation_run', id: first.id, revision: firstComplete.revision }, artifactId: firstArtifact.id, expectedContentHash: firstOriginal.sha256, method: 'video_frames', frameTimesSeconds: [0.25, 0.75] }, 'b07-video-observe-original-frames')).result as NativeObservationResult
      expect(observed.media).toHaveLength(2)
      for (const frame of observed.media) { expect(frame).toMatchObject({ type: 'image', sourceHash: firstOriginal.sha256, method: 'sampled_video_frame' }); expect(digest(Buffer.from(frame.data, 'base64'))).toBe(frame.contentHash) }
      const current = await f.getWorkflow(graph.id), currentNode = current.nodes.find(item => item.id === nodeId) as WorkflowVideoGenerationNode, secondPrompt = '第二版视频：绿色纸船靠近灯塔。'
      const prepared = (await f.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: current.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...currentNode, data: { ...currentNode.data, prompt: secondPrompt } }] }] }, 'b07-video-second-prompt')).result as CanvasCommandResult
      const second = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: prepared.graphRevision }, 'b07-video-second')).result as GenerationRun
      await f.host.waitForRun(second.id)
      const secondComplete = await f.host.queries.requireRun(second.id), secondArtifact = (await f.host.queries.getArtifacts(second.id))[0]!
      expect(secondComplete.status).toBe('succeeded'); expect(secondArtifact.contentIdentity).not.toBe(firstArtifact.contentIdentity)
      const selected = (await f.host.queries.getSelection(graph.id, nodeId))!, pinned = await f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'b07-video-pin-first', workflowId: graph.id, nodeId, runId: first.id, artifactId: firstArtifact.id, expectedSelectionRevision: selected.revision })
      expect(pinned).toMatchObject({ policy: 'pinned', artifactId: firstArtifact.id })
      await expect(f.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'b07-video-stale-pin', workflowId: graph.id, nodeId, runId: second.id, artifactId: secondArtifact.id, expectedSelectionRevision: selected.revision })).rejects.toThrow()
      const humanPrompt = '人工续改：保留首版视频作为当前版本，下一版调整镜头运动。', beforeHuman = await f.getWorkflow(graph.id), beforeHumanNode = beforeHuman.nodes.find(item => item.id === nodeId) as WorkflowVideoGenerationNode
      const human = await f.f.repository.applyCanvasCommand({ commandId: 'b07-video-human-edit', workflowId: graph.id, expectedGraphRevision: beforeHuman.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...beforeHumanNode, data: { ...beforeHumanNode.data, prompt: humanPrompt, seed: 17 } }] }] })
      const reopenedGraph = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(graph.id), reopened = new SqliteGenerationRepository(f.f.databasePath)
      let projection
      try { projection = await reopened.readAtomicProjection(graph.id); expect(projection.selections.find(item => item.nodeId === nodeId)).toMatchObject({ policy: 'pinned', artifactId: firstArtifact.id }); expect(projection.artifacts.filter(item => item.nodeId === nodeId)).toHaveLength(2) } finally { await reopened.close() }
      expect((reopenedGraph.nodes.find(item => item.id === nodeId) as WorkflowVideoGenerationNode).data).toMatchObject({ prompt: humanPrompt, seed: 17 })
      expect(await f.host.queries.requireRun(first.id)).toEqual(firstComplete); expect(await readFile(firstOriginal.filePath)).toEqual(firstBytes); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2)
      expect(f.f.notCalled).not.toHaveBeenCalled()
      await writeFile(join(out, 'B07-video-native-chain-proof.json'), JSON.stringify({ status: 'Passed', acceptanceBoundary: 'B07 video subchain; audio has its separate proof.', boundary: 'Actual V5 official installation/default, Main video composition, official Ark HTTP wrapper and task protocol, generation host/scheduler/SQLite, production result downloader and MP4 materializer, decoded original and sampled real video frames, history selection with stale CAS rejection, human editable graph and selection preserved across separate disk readers. Only provider HTTP and media download transports return deterministic local fixtures; no real supplier, autonomous planning model, production Electron Main process or packaged UI.', profileDirectory: f.f.root, ...f.created, ...f.canvas, nodeId, node, preflight, firstComplete, firstArtifact, firstOriginal, mediaFacts, observed, secondComplete, secondArtifact, pinned, humanGraphRevision: human.graphRevision, reopenedGraph, projection, requests: f.videoRequests, downloads: f.videoDownloads, realMediaSupplier: 'Unrun', autonomousRealModel: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
      await writeFile(join(out, 'B07-video-first-original.mp4'), firstBytes)
      for (const [index, frame] of observed.media.entries()) await writeFile(join(out, `B07-video-original-frame-${index + 1}.png`), Buffer.from(frame.data, 'base64'))
    } catch (error) { failure = error; throw error }
    finally { if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `B07-video-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, profileDirectory: f.f.root, workflow: await f.getWorkflow(f.canvas.workflowId), projection: await f.f.database.readAtomicProjection(f.canvas.workflowId), requests: f.videoRequests, downloads: f.videoDownloads }, null, 2)) }; await f.close() }
  }, 60000)

  it('rejects retired owner, media and frame-mode calls before any provider or owner change', async () => {
    const f = await fixture()
    try {
      const before = await f.f.data.readStrict()
      const graph = await f.getWorkflow(f.canvas.workflowId)
      await expect(f.execute('project_create_task', { kind: 'chat', title: 'Retired' }, 'retired-owner')).rejects.toThrow()
      for (const name of ['chat_media_save_draft', 'chat_audio_generate', 'chat_video_generate', 'chat_video_recover', 'chat_result_to_canvas']) {
        await expect(f.execute(name, { workspaceItemId: 'legacy' }, 'blocked-' + name)).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
      }
      for (const mode of ['text_only','first_frame','last_frame','first_last_frame','extend']) {
        await expect(f.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision,
          nodes: [{ key: 'legacy', kind: 'video', position: { x: 0, y: 0 }, mode }] }, 'retired-' + mode)).rejects.toThrow()
      }
      expect((await f.f.data.readStrict()).workspaceItems).toEqual(before.workspaceItems)
      expect(await f.getWorkflow(graph.id)).toEqual(graph)
      expect(f.audioSubmissions).toHaveLength(0)
      expect(f.videoRequests).toHaveLength(0)
    } finally { await f.close() }
  })
})
