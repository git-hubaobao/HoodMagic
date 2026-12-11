import { createHash } from 'node:crypto'
import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseBuffer } from 'music-metadata'
import { setChatVideoDraft, type ChatVideoDraft } from '@hoodmagic/storage'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult, WorkflowAudioGenerationNode, WorkflowTextGenerationNode, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { CanvasTextDocumentSaveService } from '../../workflows/CanvasTextDocumentSaveService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { ChatAudioAccepted, ChatAudioDraftRecord } from '../../../shared/workbench/chatAudio'
import type { ChatResultCanvasReceipt } from '../../../shared/ipc/chatResultCanvasTransfer'
import type { NativeObservationResult } from './NativeMediaObservation'
import type { NativeChatCanvasOutputTypes } from './NativeChatCanvasOutputTypes'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeEffectGateService } from '../CreativeEffectGate'
import { audioTone, createNativeTextVideoAudioChainFixture as fixture } from './NativeTextVideoAudioChainFixture'

const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/text-video-audio-chains')

describe('native Canvas text and independent audio/video delivery chains', () => {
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

  it('B03 audio keeps independent Chat owners, generates and recovers exact originals, adopts history into native library/Canvas, and preserves an interrupted request as unknown without resubmission', async () => {
    const f = await fixture(), prompt = '这是独立 Chat 的第一条语音。'
    let failure: unknown
    try {
      const canvasesBeforeChat = (await f.f.data.readStrict()).workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id)
      const nativeChat = (await f.execute('project_create_task', { kind: 'chat', title: 'B03 independent native audio Chat' }, 'b03-audio-create-chat')).result as { workspaceItemId: string }, chat = { workspaceItemId: nativeChat.workspaceItemId }
      const draft = (await f.execute('chat_audio_draft', chat, 'b03-audio-draft')).result as ChatAudioDraftRecord
      const configuration = await f.chatAudio.configuration(), model = configuration.models.find(item => item.id === f.audioModel.id)!
      expect(model).toBeDefined()
      const parameterState = { schemaId: model.parameters.schemaId, values: Object.fromEntries(model.parameters.controls.map(control => [control.key, control.defaultValue])) }
      const saved = (await f.execute('chat_audio_save_draft', { ...chat, expectedRevision: draft.revision, draft: { ...draft.draft, mode: 'speech', speech: { ...draft.draft.speech, prompt, modelConfigId: model.id, parameterState } } }, 'b03-audio-save-draft')).result as ChatAudioDraftRecord
      const firstReceipt = await f.execute('chat_audio_generate', { ...chat, expectedDraftRevision: saved.revision }, 'b03-audio-first'), first = firstReceipt.result as ChatAudioAccepted
      await f.host.waitForRun(first.run.id)
      const firstComplete = await f.host.queries.requireRun(first.run.id), firstArtifact = (await f.host.queries.getArtifacts(first.run.id))[0]!
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'B03-audio-first-run.json'), JSON.stringify({ firstReceipt, firstComplete, firstArtifact, submissions: f.audioSubmissions }, null, 2))
      expect(firstComplete).toMatchObject({ status: 'succeeded', owner: { kind: 'chat', workspaceItemId: chat.workspaceItemId, messageId: first.messageId }, inputSnapshot: { prompt }, configurationSnapshot: { modelConfigId: f.audioModel.id, upstreamModel: 'speech-2.8-hd' } })
      expect(first.run.workflowId).not.toBe(f.canvas.workflowId)
      expect((await f.f.data.readStrict()).workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id)).toEqual(canvasesBeforeChat)
      expect(await f.execute('chat_audio_generate', { ...chat, expectedDraftRevision: saved.revision }, 'b03-audio-first')).toEqual(firstReceipt)
      expect(f.audioSubmissions).toHaveLength(1)
      const firstOriginal = (await f.audioArtifacts.get(firstArtifact.id))!, bytes = await readFile(firstOriginal.filePath)
      expect(digest(bytes)).toBe(f.audioSubmissions[0]!.hash); expect((await parseBuffer(bytes, { mimeType: 'audio/mpeg' })).format.duration).toBeGreaterThan(0.4)
      const collision = join(f.f.dataDirectory, 'generated-results', 'audio', 'content', `${digest(audioTone(1))}.mp3`)
      await mkdir(collision)
      const second = await f.chatAudio.retry({ ...chat, messageId: first.messageId, runId: first.run.id, commandId: 'b03-audio-explicit-known-retry' })
      await f.host.waitForRun(second.run.id)
      const saveFailed = await f.host.queries.requireRun(second.run.id)
      await writeFile(join(out, 'B03-audio-original-save-failure.json'), JSON.stringify({ expectedFault: 'Actual local atomic CAS publication collision after a complete HTTP response', saveFailed, submissions: f.audioSubmissions }, null, 2))
      expect(saveFailed).toMatchObject({ status: 'failed', error: { code: 'audio_result_save_failed', recoveryAvailable: true }, retrySourceRunId: first.run.id })
      await rmdir(collision)
      const otherChat = (await f.execute('project_create_task', { kind: 'chat', title: 'B03 foreign audio owner control' }, 'b03-audio-other-chat')).result as { workspaceItemId: string }
      await expect(f.execute('chat_audio_recover', { workspaceItemId: otherChat.workspaceItemId, messageId: first.messageId, runId: second.run.id }, 'b03-audio-reject-other-chat')).rejects.toThrow()
      await expect(f.execute('chat_audio_recover', { ...chat, messageId: 'wrong-existing-message-identity', runId: second.run.id }, 'b03-audio-reject-other-message')).rejects.toThrow()
      await f.projects.commit('b03-audio-human-takeover', { targetId: chat.workspaceItemId }, [{ kind: 'lease', id: 'b03-audio-human-lease', projectId: f.created.projectId, expectedRevision: 0, value: { targetId: chat.workspaceItemId, active: true, actor: 'human' } }], null)
      await expect(f.execute('chat_audio_recover', { ...chat, messageId: first.messageId, runId: second.run.id }, 'b03-audio-reject-human-lease')).rejects.toThrow('manual editing')
      const lease = (await f.projects.get('lease', 'b03-audio-human-lease'))!
      await f.projects.commit('b03-audio-human-release', { targetId: chat.workspaceItemId }, [{ kind: 'lease', id: lease.id, projectId: f.created.projectId, expectedRevision: lease.revision, value: { ...lease.value, active: false } }], null)
      expect(f.audioSubmissions).toHaveLength(2)
      const recoveredReceipt = await f.execute('chat_audio_recover', { ...chat, messageId: first.messageId, runId: second.run.id }, 'b03-audio-recover-same-receipt'), recovered = recoveredReceipt.result as ChatAudioAccepted
      await f.host.waitForRun(recovered.run.id)
      const recoveredComplete = await f.host.queries.requireRun(recovered.run.id)
      expect(recoveredComplete).toMatchObject({ status: 'succeeded', submittedBy: 'recovery', owner: firstComplete.owner })
      expect(f.audioSubmissions).toHaveLength(2)
      const currentMessage = await f.chatAudio.message({ ...chat, messageId: first.messageId }), selection = currentMessage.generation.selection!
      const pin = await f.execute('chat_audio_pin', { ...chat, messageId: first.messageId, runId: first.run.id, artifactId: firstArtifact.id, expectedSelectionRevision: selection.revision }, 'b03-audio-pin-first')
      expect(pin.result).toMatchObject({ policy: 'pinned', artifactId: firstArtifact.id })
      const observed = (await f.execute('native_observe', { source: { kind: 'generation_run', id: first.run.id, revision: firstComplete.revision }, artifactId: firstArtifact.id, expectedContentHash: firstOriginal.contentHash, method: 'original' }, 'b03-audio-observe-original')).result as NativeObservationResult
      expect(digest(Buffer.from(observed.media[0]!.data, 'base64'))).toBe(firstOriginal.contentHash)
      const libraryReceipt = await f.execute('chat_audio_to_library', { ...chat, messageId: first.messageId, runId: first.run.id, artifactId: firstArtifact.id, title: 'B03 pinned native audio original', folderId: null }, 'b03-audio-library'), entryId = (libraryReceipt.result as { entryId: string }).entryId
      const libraryEntry = await f.f.library.sources.requireEntry(entryId), libraryOriginal = await f.f.library.sources.resolveLocal(libraryEntry.entry)
      expect('filePath' in libraryOriginal).toBe(true)
      if (!('filePath' in libraryOriginal)) throw Error('Audio library original not materialized.')
      expect(digest(await readFile(libraryOriginal.filePath))).toBe(firstOriginal.contentHash)
      const destination = await f.getWorkflow(f.canvas.workflowId), adoptInput = { source: { kind: 'generation_artifact', ...chat, messageId: first.messageId, runId: first.run.id, artifactId: firstArtifact.id }, target: { kind: 'existing', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: destination.revision } }
      const adopted = await f.execute('chat_result_to_canvas', adoptInput, 'b03-audio-native-adoption'), receipt = adopted.result as ChatResultCanvasReceipt
      expect(receipt).toMatchObject({ state: 'published', workflowId: destination.id, targetWorkspaceItemId: f.canvas.workspaceItemId })
      const adoptedGraph = await f.getWorkflow(destination.id), adoptedNode = adoptedGraph.nodes.find(item => item.id === receipt.nodeId) as WorkflowAudioGenerationNode
      expect(adoptedNode).toMatchObject({ type: 'audio_generation', data: { modelConfigId: f.audioModel.id, prompt, audioIntent: 'speech', parameterState } })
      const adoptedArtifact = (await f.host.queries.getArtifacts(receipt.runId)).find(item => item.id === receipt.artifactId)!
      expect(adoptedArtifact.contentIdentity).toBe(firstArtifact.contentIdentity)
      expect(await f.execute('chat_result_to_canvas', adoptInput, 'b03-audio-native-adoption')).toEqual(adopted)
      expect(f.audioSubmissions).toHaveLength(2)
      const humanPrompt = '人工续改：保留已采用原件，下一条语音更慢。', currentDraft = await f.chatAudio.draft(chat.workspaceItemId)
      const humanDraft = await f.chatAudio.saveDraft({ operationId: 'b03-audio-human-draft', ...chat, expectedRevision: currentDraft.revision, draft: { ...currentDraft.draft, speech: { ...currentDraft.draft.speech, prompt: humanPrompt, parameterState: { ...parameterState, values: { ...parameterState.values, speed: 0.8 } } } } })
      await expect(f.chatAudio.saveDraft({ operationId: 'b03-audio-stale-draft', ...chat, expectedRevision: currentDraft.revision, draft: currentDraft.draft })).rejects.toThrow()
      const humanGraph = await f.f.repository.applyCanvasCommand({ commandId: 'b03-audio-human-node', workflowId: destination.id, expectedGraphRevision: adoptedGraph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...adoptedNode, data: { ...adoptedNode.data, prompt: humanPrompt } }] }] })
      const reopenedGraph = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(destination.id)
      expect((reopenedGraph.nodes.find(item => item.id === receipt.nodeId) as WorkflowAudioGenerationNode).data.prompt).toBe(humanPrompt)
      expect((await f.chatAudio.draft(chat.workspaceItemId)).draft.speech.prompt).toBe(humanPrompt)
      expect((await f.chatAudio.message({ ...chat, messageId: first.messageId })).generation.activeArtifact!.id).toBe(firstArtifact.id)
      const stopDraft = await f.chatAudio.saveDraft({ operationId: 'b03-audio-stop-draft', ...chat, expectedRevision: humanDraft.revision, draft: { ...humanDraft.draft, speech: { ...humanDraft.draft.speech, prompt: '停止本地等待；供应商可能已经受理。' } } })
      const stoppedReceipt = await f.execute('chat_audio_generate', { ...chat, expectedDraftRevision: stopDraft.revision }, 'b03-audio-unknown-original'), stopping = stoppedReceipt.result as ChatAudioAccepted
      await vi.waitFor(() => expect(f.audioSubmissions).toHaveLength(3), { timeout: 15000 })
      let cancelError: unknown
      try { await f.execute('chat_audio_cancel', { ...chat, messageId: stopping.messageId, runId: stopping.run.id }, 'b03-audio-cancel-original') } catch (error) { cancelError = error }
      await vi.waitFor(async () => expect((await f.host.queries.requireRun(stopping.run.id)).status).toBe('submission_unknown'), { timeout: 15000 })
      const unknown = await f.host.queries.requireRun(stopping.run.id)
      expect(f.audioSubmissions[2]!.stopped).toBe(true); expect(await f.host.queries.getArtifacts(stopping.run.id)).toEqual([])
      await expect(f.chatAudio.retry({ ...chat, messageId: stopping.messageId, runId: stopping.run.id, commandId: 'b03-audio-no-id-bypass' })).rejects.toMatchObject({ code: 'submission_unknown' })
      await expect(f.chatAudio.recover({ ...chat, messageId: stopping.messageId, runId: stopping.run.id, commandId: 'b03-audio-no-invented-receipt' })).rejects.toMatchObject({ code: 'provider_reconcile_recovery_ineligible' })
      expect(f.audioSubmissions).toHaveLength(3)
      expect(await f.host.queries.requireRun(first.run.id)).toEqual(firstComplete)
      const reopened = new SqliteGenerationRepository(f.f.databasePath)
      let chatProjection, canvasProjection
      try { chatProjection = await reopened.readAtomicProjection(first.run.workflowId); canvasProjection = await reopened.readAtomicProjection(destination.id); expect(chatProjection.runs.find(item => item.id === stopping.run.id)).toMatchObject({ status: 'submission_unknown' }); expect(chatProjection.selections.find(item => item.nodeId === first.messageId)).toMatchObject({ policy: 'pinned', artifactId: firstArtifact.id }); expect(canvasProjection.artifacts.find(item => item.id === receipt.artifactId)).toMatchObject({ contentIdentity: firstArtifact.contentIdentity }) } finally { await reopened.close() }
      await writeFile(join(out, 'B03-audio-native-chain-proof.json'), JSON.stringify({ status: 'Passed', acceptanceBoundary: 'B03 audio subchain; video has its separate proof.', boundary: 'Independent native Chat draft/message/owner with no added hidden Canvas, production V5/default, MiniMax adapter and MP3 original/CAS, real local publication failure and same-source durable receipt recovery without resubmission, historical selection, audio observation, library adoption and standard editable Canvas generation-node adoption, human Chat/Canvas edits and exact CAS rejection, interrupted local waiting remains submission_unknown and refuses retry or invented receipt recovery, separate SQLite and graph readers. Only provider HTTP is deterministic local transport. Real supplier, autonomous planning model, production Electron Main and packaged UI remain Unrun.', profileDirectory: f.f.root, ...f.created, chat, originalCanvasIds: canvasesBeforeChat, configuration, saved, firstReceipt, firstComplete, firstArtifact, firstOriginal, saveFailed, recoveredReceipt, recoveredComplete, pin, observed, libraryReceipt, libraryEntry, adopted, adoptedNode, adoptedArtifact, humanDraft, humanGraphRevision: humanGraph.graphRevision, reopenedGraph, stopping, cancelError: cancelError instanceof Error ? { name: cancelError.name, message: cancelError.message, code: (cancelError as { code?: string }).code } : cancelError, unknown, gates: await f.harness.gates.list(f.created.projectId), chatProjection, canvasProjection, submissions: f.audioSubmissions, videoSubchainProof: 'B03-video-native-chain-proof.json', realMediaSupplier: 'Unrun', autonomousRealModel: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
      await writeFile(join(out, 'B03-audio-first-original.mp3'), bytes)
    } catch (error) { failure = error; throw error }
    finally { if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `B03-audio-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, profileDirectory: f.f.root, submissions: f.audioSubmissions, operations: await f.projects.list('operation', f.created.projectId) }, null, 2)) }; await f.close() }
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

  it('B03 video owns an independent Chat draft and provider tasks, recovers the original local download, adopts a chosen native candidate, preserves human edits and cancels the original queued task', async () => {
    const f = await fixture(), prompt = '独立 Chat 第一版：红色纸船在港口等待。'
    let failure: unknown
    try {
      const canvasesBeforeChat = (await f.f.data.readStrict()).workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id)
      const created = (await f.execute('project_create_task', { kind: 'chat', title: 'B03 independent native video Chat' }, 'b03-video-create-chat')).result as NativeChatCanvasOutputTypes['project_create_task'], chat = { workspaceItemId: created.workspaceItemId }
      const emptyDraft = (await f.execute('chat_media_draft', chat, 'b03-video-empty-draft')).result as NativeChatCanvasOutputTypes['chat_media_draft']
      const draft: ChatVideoDraft = { videoGenerationMode: 'text_only', modelConfigId: f.videoModel.id, resolution: '720p', ratio: 'adaptive', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '', composer: { videoPrompt: prompt, videoReferences: [], imagePrompt: '', image: { modelConfigId: '', providerProfileId: '', size: '1024x1024', aspectRatio: '1:1', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } }
      const savedDraft = (await f.execute('chat_media_save_draft', { ...chat, expectedRevision: emptyDraft.revision, draft }, 'b03-video-save-draft')).result as NativeChatCanvasOutputTypes['chat_media_save_draft']
      expect(savedDraft.draft).toMatchObject(draft)
      const firstIntent = { ...chat, request: { prompt } }
      f.videoTransport.blockDownloads = true
      const firstReceipt = await f.execute('chat_video_generate', firstIntent, 'b03-video-first'), first = firstReceipt.result as NativeChatCanvasOutputTypes['chat_video_generate']
      expect(first.task).toMatchObject({ id: first.taskId, conversationId: chat.workspaceItemId, origin: { kind: 'quick_generate', conversationId: chat.workspaceItemId }, modelConfigId: f.videoModel.id, prompt })
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
      await f.videoCoordinator.refreshTask(first.taskId)
      const rawTask = async (taskId: string) => (await f.f.data.readStrict()).tasks.find(item => item.id === taskId)!
      await vi.waitFor(async () => expect(await rawTask(first.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'failed' }), { timeout: 15000 })
      const automaticList = vi.spyOn(f.videoCoordinator, 'listTasks').mockImplementation(async () => { throw new Error('Exact native read/recovery/cancel must not trigger the legacy automatic recovery list.') })
      const originalSaveFailure = await rawTask(first.taskId)
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'B03-video-original-save-failure.json'), JSON.stringify({ expectedFault: 'Actual production downloader receives HTTP 503 after the provider task succeeded; provider task identity is retained.', originalSaveFailure, requests: f.videoRequests, downloads: f.videoDownloads }, null, 2))
      const beforeRecovery = await f.execute('chat_video_read', { ...chat, taskId: first.taskId }, 'b03-video-read-local-failure')
      expect(beforeRecovery.result).toMatchObject({ state: 'succeeded', task: { localSaveStatus: 'failed' } })
      await expect(f.execute('native_observe', { source: { kind: 'video_task', id: first.taskId, parentId: chat.workspaceItemId }, expectedContentHash: f.videoDownloads[0]!.hash, method: 'video_frames', frameTimesSeconds: [0.25] }, 'b03-video-refuse-unsaved-original')).rejects.toThrow()
      const initialRecoveryRead = beforeRecovery.result as NativeChatCanvasOutputTypes['chat_video_read']
      await expect(f.execute('chat_video_recover', { ...chat, taskId: first.taskId, expectedProviderTaskId: initialRecoveryRead.task.providerTaskId!, expectedUpdatedAt: initialRecoveryRead.task.updatedAt }, 'b03-video-recovery-known-local-failure')).rejects.toThrow('local materialization is confirmed failed')
      const knownRecoveryFailure = (await f.projects.get('operation', 'b03-video-recovery-known-local-failure'))!
      expect(knownRecoveryFailure.value).toMatchObject({ phase: 'rejected', outcome: 'failed', rejectionCode: 'chat_video_local_recovery_failed', diagnostics: [{ effect: 'committed', recovery: 'inspect_original' }] })
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
      const recoveryBaseline = await rawTask(first.taskId)
      const readForRecovery = (await f.execute('chat_video_read', { ...chat, taskId: first.taskId }, 'b03-video-read-after-known-recovery-failure')).result as NativeChatCanvasOutputTypes['chat_video_read']
      const recoveryInput = { ...chat, taskId: first.taskId, expectedProviderTaskId: readForRecovery.task.providerTaskId!, expectedUpdatedAt: readForRecovery.task.updatedAt }
      expect(recoveryInput.expectedProviderTaskId).toBe(originalSaveFailure.providerTaskId)
      const recoveryDownloadsBeforeRefusal = f.videoDownloads.length, recoverPort = f.ports.recoverChatVideoTask!
      expect(f.harness.business.catalog().find(tool => tool.name === 'chat_video_recover')).toMatchObject({ access: 'write', mayCharge: false, mayUpload: false, idempotency: 'operation_receipt' })
      await expect(f.execute('chat_video_recover', { ...recoveryInput, expectedProviderTaskId: 'different-provider-task' }, 'b03-video-recover-wrong-provider')).rejects.toThrow()
      await expect(f.execute('chat_video_recover', { ...recoveryInput, expectedUpdatedAt: 'stale-version' }, 'b03-video-recover-stale-version')).rejects.toThrow()
      expect((await f.projects.get('operation', 'b03-video-recover-stale-version'))!.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'chat_video_recovery_version_changed', diagnostics: [{ path: '$.expectedUpdatedAt', effect: 'none' }] })
      const recoveryOtherChat = (await f.execute('project_create_task', { kind: 'chat', title: 'B03 recovery foreign Chat control' }, 'b03-video-recover-other-chat')).result as NativeChatCanvasOutputTypes['project_create_task']
      await expect(f.execute('chat_video_recover', { ...recoveryInput, workspaceItemId: recoveryOtherChat.workspaceItemId }, 'b03-video-recover-wrong-owner')).rejects.toThrow()
      const recoveryOtherProject = await f.projects.createProject({ operationId: 'b03-video-recover-other-project', title: 'B03 recovery project isolation', creationMode: 'chat' }) as { projectId: string; sessionId: string }
      await expect(f.harness.business.execute('chat_video_recover', recoveryInput, { ...recoveryOtherProject, operationId: 'b03-video-recover-wrong-project' })).rejects.toThrow()
      const replaceRecoveryTask = async (task: typeof originalSaveFailure) => f.f.data.transact(data => ({ ...data, tasks: data.tasks.map(item => item.id === task.id ? task : item) }))
      await replaceRecoveryTask({ ...recoveryBaseline, status: 'unknown', error: { code: 'video_task_submission_unknown', message: 'Deterministic unknown original control.' } })
      await expect(f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-refuse-unknown')).rejects.toThrow()
      expect((await f.projects.get('operation', 'b03-video-recover-refuse-unknown'))!.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'chat_video_recovery_not_terminal' })
      const missingSource = { ...recoveryBaseline }; delete missingSource.videoUrl; delete missingSource.localFilePath
      await replaceRecoveryTask(missingSource)
      await expect(f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-no-source')).rejects.toThrow()
      await replaceRecoveryTask(recoveryBaseline)
      // A real human lease is persisted after initial admission but before the
      // native port's second authorization. No download may cross that boundary.
      f.ports.recoverChatVideoTask = async (input, authorize) => {
        await f.projects.commit('b03-video-late-human-takeover', {}, [{ kind: 'lease', id: 'b03-video-recovery-lease', projectId: f.created.projectId, expectedRevision: 0, value: { targetId: chat.workspaceItemId, active: true, actor: 'human' } }], null)
        return recoverPort(input, authorize)
      }
      await expect(f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-late-lease')).rejects.toThrow()
      expect((await f.projects.get('operation', 'b03-video-recover-late-lease'))!.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'chat_video_recovery_authority_changed' })
      const recoveryLease = (await f.projects.get('lease', 'b03-video-recovery-lease'))!
      await f.projects.commit('b03-video-release-human-recovery-lease', {}, [{ kind: 'lease', id: recoveryLease.id, projectId: f.created.projectId, expectedRevision: recoveryLease.revision, value: { ...recoveryLease.value, active: false } }], null)
      // The existing gate must also be checked again immediately before GET.
      f.ports.recoverChatVideoTask = async (input, authorize) => {
        await f.harness.gates.recordUnknown({ scope: { ...f.created, operationId: 'b03-video-existing-unknown-effect' }, tool: 'chat_video_generate', reason: 'outcome_unknown' })
        return recoverPort(input, authorize)
      }
      await expect(f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-late-gate')).rejects.toThrow()
      expect((await f.projects.get('operation', 'b03-video-recover-late-gate'))!.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'creative_effect_reconciliation_required' })
      const recoveryGate = (await f.harness.gates.list(f.created.projectId))[0]!
      await f.harness.gates.releaseFromHuman({ operationId: 'b03-video-recovery-gate-human-release', projectId: f.created.projectId, gateId: recoveryGate.id, expectedRevision: recoveryGate.revision, reason: 'Fixture human reviewed the distinct original unknown identity; no request is replayed.' })
      f.ports.recoverChatVideoTask = recoverPort
      expect(f.videoDownloads).toHaveLength(recoveryDownloadsBeforeRefusal)
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
      f.videoTransport.blockDownloads = false
      const recoveredReceipt = await f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-original')
      const recoveryDownloadsAfterSuccess = f.videoDownloads.length
      expect(recoveredReceipt).toMatchObject({ operationId: 'b03-video-recover-original', tool: 'chat_video_recover', execution: 'succeeded', delivery: 'ready', result: { taskId: first.taskId, state: 'succeeded', task: { providerTaskId: originalSaveFailure.providerTaskId, localSaveStatus: 'saved' }, original: { id: first.taskId, sha256: f.videoDownloads[0]!.hash, sizeBytes: expect.any(Number) }, media: { mimeType: 'video/mp4', width: 1280, height: 720 } } })
      expect(JSON.stringify(recoveredReceipt)).not.toMatch(/localFilePath|localFileUrl|videoUrl|providerBaseUrl/u)
      expect(await f.execute('chat_video_recover', recoveryInput, 'b03-video-recover-original')).toEqual(recoveredReceipt)
      expect(f.videoDownloads).toHaveLength(recoveryDownloadsAfterSuccess)
      await vi.waitFor(async () => expect(await rawTask(first.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'saved' }), { timeout: 15000 })
      const recovered = await rawTask(first.taskId), firstOriginal = (await f.videoCoordinator.resolveMediaArtifact(first.taskId))!, firstBytes = await readFile(firstOriginal.filePath)
      expect(digest(firstBytes)).toBe(f.videoDownloads[0]!.hash); expect(recovered.providerTaskId).toBe(originalSaveFailure.providerTaskId)
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
      expect(await f.execute('chat_video_generate', firstIntent, 'b03-video-first')).toEqual(firstReceipt)
      expect((await f.f.data.readStrict()).workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id)).toEqual(canvasesBeforeChat)
      const secondPrompt = '独立 Chat 第二版：绿色纸船驶向灯塔。', secondReceipt = await f.execute('chat_video_generate', { ...chat, request: { prompt: secondPrompt } }, 'b03-video-second'), second = secondReceipt.result as NativeChatCanvasOutputTypes['chat_video_generate']
      await f.videoCoordinator.refreshTask(second.taskId)
      await vi.waitFor(async () => expect(await rawTask(second.taskId)).toMatchObject({ status: 'succeeded', localSaveStatus: 'saved' }), { timeout: 15000 })
      const secondComplete = await rawTask(second.taskId), secondOriginal = (await f.videoCoordinator.resolveMediaArtifact(second.taskId))!, secondBytes = await readFile(secondOriginal.filePath), secondHash = digest(secondBytes)
      expect(secondHash).not.toBe(digest(firstBytes)); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(2)
      const facts = await inspectVideoInputFile(secondOriginal.filePath, 'Video')
      expect(facts).toMatchObject({ mimeType: 'video/mp4', width: 1280, height: 720 }); expect(facts.durationSeconds).toBeGreaterThan(0.9)
      const observed = (await f.execute('native_observe', { source: { kind: 'video_task', id: second.taskId, parentId: chat.workspaceItemId }, expectedContentHash: secondHash, method: 'video_frames', frameTimesSeconds: [0.25, 0.75] }, 'b03-video-observe-chosen')).result as NativeObservationResult
      expect(observed.media).toHaveLength(2)
      for (const frame of observed.media) { expect(frame).toMatchObject({ type: 'image', method: 'sampled_video_frame', sourceHash: secondHash }); expect(digest(Buffer.from(frame.data, 'base64'))).toBe(frame.contentHash) }
      const otherChat = (await f.execute('project_create_task', { kind: 'chat', title: 'B03 foreign video owner control' }, 'b03-video-other-chat')).result as NativeChatCanvasOutputTypes['project_create_task']
      await expect(f.execute('chat_video_read', { workspaceItemId: otherChat.workspaceItemId, taskId: second.taskId }, 'b03-video-reject-other-owner')).rejects.toMatchObject({ code: 'chat_video_owner_invalid', outcome: 'not_executed' })
      expect((await f.projects.get('operation', 'b03-video-reject-other-owner'))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'chat_video_owner_invalid', outcome: 'not_executed' })
      const destination = await f.getWorkflow(f.canvas.workflowId), adoptionInput = { source: { kind: 'video_task', ...chat, taskId: second.taskId }, target: { kind: 'existing', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: destination.revision } }
      const adopted = await f.execute('chat_result_to_canvas', adoptionInput, 'b03-video-adopt-second'), receipt = adopted.result as ChatResultCanvasReceipt
      expect(receipt).toMatchObject({ state: 'published', workflowId: destination.id, targetWorkspaceItemId: f.canvas.workspaceItemId })
      const adoptedGraph = await f.getWorkflow(destination.id), adoptedNode = adoptedGraph.nodes.find(item => item.id === receipt.nodeId) as WorkflowVideoGenerationNode
      expect(adoptedNode).toMatchObject({ type: 'video_generation', data: { modelConfigId: f.videoModel.id, prompt: secondPrompt, resolution: '720p', duration: 5 } })
      const adoptedArtifact = (await f.host.queries.getArtifacts(receipt.runId)).find(item => item.id === receipt.artifactId)!, adoptedSelection = await f.host.queries.getSelection(destination.id, receipt.nodeId)
      expect(adoptedArtifact.contentIdentity).toBe(`sha256:${secondHash}`); expect(adoptedSelection!.artifactId).toBe(receipt.artifactId)
      expect(await f.execute('chat_result_to_canvas', adoptionInput, 'b03-video-adopt-second')).toEqual(adopted)
      const humanPrompt = '人工续改：保留第二版原件，下一版调整镜头。', humanDraft: ChatVideoDraft = { ...draft, seed: '23', composer: { ...draft.composer!, videoPrompt: humanPrompt } }
      await f.f.data.transact(data => setChatVideoDraft(data, chat.workspaceItemId, humanDraft))
      await expect(f.execute('chat_media_save_draft', { ...chat, expectedRevision: savedDraft.revision, draft }, 'b03-video-stale-draft')).rejects.toMatchObject({ code: 'chat_media_revision_conflict', outcome: 'not_executed', diagnostics: [{ path: '$.expectedRevision', effect: 'none' }] })
      expect((await f.projects.get('operation', 'b03-video-stale-draft'))!.value).toMatchObject({ phase: 'rejected', rejectionCode: 'chat_media_revision_conflict', outcome: 'not_executed' })
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
      const humanGraph = await f.f.repository.applyCanvasCommand({ commandId: 'b03-video-human-node', workflowId: destination.id, expectedGraphRevision: adoptedGraph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...adoptedNode, data: { ...adoptedNode.data, prompt: humanPrompt, seed: 23 } }] }] })
      const queuedReceipt = await f.execute('chat_video_generate', { ...chat, request: { prompt: '保持排队供取消：这是独立的第三个视频请求。' } }, 'b03-video-queued-original'), queued = queuedReceipt.result as NativeChatCanvasOutputTypes['chat_video_generate']
      expect(queued.state).toBe('queued')
      await vi.waitFor(async () => expect((await rawTask(queued.taskId)).providerTaskId).toEqual(expect.any(String)), { timeout: 15000 })
      const queuedForRecovery = (await f.execute('chat_video_read', { ...chat, taskId: queued.taskId }, 'b03-video-read-queued-for-recovery')).result as NativeChatCanvasOutputTypes['chat_video_read']
      await expect(f.execute('chat_video_recover', { ...chat, taskId: queued.taskId, expectedProviderTaskId: queuedForRecovery.task.providerTaskId!, expectedUpdatedAt: queuedForRecovery.task.updatedAt }, 'b03-video-recover-refuse-nonterminal')).rejects.toMatchObject({ code: 'chat_video_recovery_not_terminal' })
      expect((await f.projects.get('operation', 'b03-video-recover-refuse-nonterminal'))!.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'chat_video_recovery_not_terminal' })
      const cancelled = await f.execute('chat_video_cancel', { ...chat, taskId: queued.taskId }, 'b03-video-cancel-original')
      expect(cancelled.result).toMatchObject({ taskId: queued.taskId, state: 'cancelled' })
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(3); expect(f.videoRequests.filter(item => item.method === 'DELETE')).toHaveLength(1)
      const reopenedData = await new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')).readStrict(), reopenedGraph = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(destination.id), reopened = new SqliteGenerationRepository(f.f.databasePath)
      let projection
      try { projection = await reopened.readAtomicProjection(destination.id); expect(projection.artifacts.find(item => item.id === receipt.artifactId)).toMatchObject({ contentIdentity: `sha256:${secondHash}` }); expect(projection.selections.find(item => item.nodeId === receipt.nodeId)).toMatchObject({ artifactId: receipt.artifactId }) } finally { await reopened.close() }
      const reopenedChat = reopenedData.workspaceItems.find(item => item.id === chat.workspaceItemId)
      expect(reopenedChat?.kind === 'chat' && reopenedChat.videoDraft?.composer?.videoPrompt).toBe(humanPrompt)
      expect((reopenedGraph.nodes.find(item => item.id === receipt.nodeId) as WorkflowVideoGenerationNode).data).toMatchObject({ prompt: humanPrompt, seed: 23 })
      expect(reopenedData.tasks.find(item => item.id === queued.taskId)).toMatchObject({ status: 'cancelled', conversationId: chat.workspaceItemId })
      expect(await readFile(firstOriginal.filePath)).toEqual(firstBytes); expect(await readFile(secondOriginal.filePath)).toEqual(secondBytes); expect(await rawTask(first.taskId)).toEqual(recovered); expect(await rawTask(second.taskId)).toEqual(secondComplete); expect(f.f.notCalled).not.toHaveBeenCalled()
      // Lose only the tool acknowledgement after the exact native recovery
      // succeeded. The journal/gate must retain this identity across reopening,
      // and neither the same operation nor another ID may resend recovery.
      const ackTask = (await f.execute('chat_video_read', { ...chat, taskId: second.taskId }, 'b03-video-read-before-lost-ack')).result as NativeChatCanvasOutputTypes['chat_video_read']
      const ackInput = { ...chat, taskId: second.taskId, expectedProviderTaskId: ackTask.task.providerTaskId!, expectedUpdatedAt: ackTask.task.updatedAt }, recoveryInvocations = vi.fn(), downloadsBeforeLostAck = f.videoDownloads.length
      f.ports.recoverChatVideoTask = async (input, authorize) => { recoveryInvocations(); await recoverPort(input, authorize); throw new Error('fixture_recovery_acknowledgement_lost') }
      await expect(f.execute('chat_video_recover', ackInput, 'b03-video-lost-recovery-ack')).rejects.toThrow('fixture_recovery_acknowledgement_lost')
      const lostRecoveryAck = (await f.projects.get('operation', 'b03-video-lost-recovery-ack'))!, lostRecoveryGates = await f.harness.gates.list(f.created.projectId)
      expect(lostRecoveryAck.value).toMatchObject({ tool: 'chat_video_recover', phase: 'reconciliation_required', scope: { operationId: 'b03-video-lost-recovery-ack' } })
      expect(lostRecoveryGates[0]!.value.unknownEffects).toMatchObject([{ operationId: 'b03-video-lost-recovery-ack', tool: 'chat_video_recover' }])
      await expect(f.execute('chat_video_recover', ackInput, 'b03-video-lost-recovery-ack')).rejects.toThrow()
      await expect(f.execute('chat_video_recover', ackInput, 'b03-video-recovery-new-id-bypass')).rejects.toThrow()
      expect(recoveryInvocations).toHaveBeenCalledTimes(1)
      expect(f.videoDownloads).toHaveLength(downloadsBeforeLostAck)
      expect(await f.projects.get('operation', 'b03-video-recovery-new-id-bypass')).toBeUndefined()
      const reopenedRecoveryStore = new SqliteGenerationRepository(f.f.databasePath)
      let coldRecoveryOperation, coldRecoveryGates
      try {
        const coldProjects = new CreativeProjectService(reopenedRecoveryStore, new VideoToolDataStore(join(f.f.dataDirectory, 'data.json'))), coldGates = new CreativeEffectGateService(coldProjects)
        coldRecoveryOperation = await coldProjects.get('operation', 'b03-video-lost-recovery-ack'); coldRecoveryGates = await coldGates.list(f.created.projectId)
        expect(coldRecoveryOperation).toEqual(lostRecoveryAck); expect(coldRecoveryGates).toEqual(lostRecoveryGates)
        await expect(coldGates.assertAllowed({ ...f.created, operationId: 'b03-video-cold-new-id-bypass' }, 'write')).rejects.toThrow()
      } finally { await reopenedRecoveryStore.close() }
      f.ports.recoverChatVideoTask = recoverPort
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(3)
      expect(automaticList).not.toHaveBeenCalled()
      await writeFile(join(out, 'B03-video-native-chain-proof.json'), JSON.stringify({ status: 'Passed', acceptanceBoundary: 'B03 video subchain; independent audio has separate proof.', boundary: 'Actual native independent Chat shared image/video draft and CAS, V5 installation/default, production NativeChatMediaPreparation, VideoTaskCoordinator and official Ark adapter, provider task and local result persistence, deliberately failed local download followed by public chat_video_recover through actual production business port and native single-task downloadTask using the same original provider identity/version without generation resubmission; owner/project/provider/version/nonterminal/unknown/source refusals, late human lease and gate rechecks, exact replay, lost acknowledgement with durable original operation and gate across a separate SQLite reader, two decoded distinct MP4 candidates, exact chosen-video frame observation, native standard editable Canvas adoption and immutable original/selection, direct human native Chat draft and Canvas edits with stale CAS refusal, queued provider cancellation with DELETE on original identity, separate JSON/graph/SQLite readers. Only HTTP/media transport returns deterministic local fixtures. No real supplier, autonomous planning model, production Electron Main or packaged UI.', profileDirectory: f.f.root, ...f.created, chat, canvasesBeforeChat, savedDraft, firstReceipt, originalSaveFailure, beforeRecovery, knownRecoveryFailure, recoveryBaseline, recoveryInput, recoveredReceipt, recovered, firstOriginal, secondReceipt, secondComplete, secondOriginal, facts, observed, adopted, adoptedNode, adoptedArtifact, adoptedSelection, humanGraphRevision: humanGraph.graphRevision, humanDraft, queuedReceipt, cancelled, reopenedChat, reopenedGraph, projection, requests: f.videoRequests, downloads: f.videoDownloads, publicRecoveryTool: 'Passed', lostRecoveryAck, lostRecoveryGates, coldRecoveryOperation, coldRecoveryGates, realMediaSupplier: 'Unrun', autonomousRealModel: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
      await writeFile(join(out, 'B03-video-first-original.mp4'), firstBytes); await writeFile(join(out, 'B03-video-chosen-original.mp4'), secondBytes)
      for (const [index, frame] of observed.media.entries()) await writeFile(join(out, `B03-video-chosen-frame-${index + 1}.png`), Buffer.from(frame.data, 'base64'))
    } catch (error) { failure = error; throw error }
    finally { if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `B03-video-failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, profileDirectory: f.f.root, data: await f.f.data.readStrict(), requests: f.videoRequests, downloads: f.videoDownloads, operations: await f.projects.list('operation', f.created.projectId) }, null, 2)) }; await f.close() }
  }, 60000)
})
