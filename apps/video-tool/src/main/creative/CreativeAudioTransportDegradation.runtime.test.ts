/** D07: actual Main-managed audio bytes reach native observation, while the
 * official OpenCode text/image adapter sends only accurate limitation metadata.
 * The model endpoint is local and deterministic; it cannot establish autonomous
 * audio understanding, supplier behavior, production Electron or packaged UI. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { CreativeProjectService } from './CreativeProjectService'
import { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import { createProductionNativeMediaObservation } from './tools/createProductionNativeMediaObservation'
import { nativeObservationInputSchema, nativeObservationResultSchema, nativeObservationRuntimeFiles, type NativeMediaObservationRequest, type NativeObservationResult } from './tools/NativeMediaObservation'
import { validateNativeDomainSchema } from './tools/CreativeDomainToolContract'
// @ts-expect-error Reusable local model endpoint is outside the application TypeScript project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parses the actual linked OpenCode tool output in both model protocols.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/audio-transport-degradation')

/** A real bounded PCM waveform, authored locally without a supplier or encoder. */
function audioOriginal(): Buffer {
  const sampleRate = 8000, sampleCount = 1600, bytes = Buffer.alloc(44 + sampleCount * 2)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36)
  bytes.writeUInt32LE(sampleCount * 2, 40)
  for (let index = 0; index < sampleCount; index++) bytes.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * 523.25 / sampleRate) * 12000), 44 + index * 2)
  return bytes
}

function audioAttachments(value: unknown): unknown[] {
  if (typeof value === 'string') return /^data:audio\//u.test(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(audioAttachments)
  if (!value || typeof value !== 'object') return []
  const item = value as Json
  return [...(['input_audio', 'audio', 'audio_url'].includes(String(item.type)) || typeof item.mime === 'string' && item.mime.startsWith('audio/') ? [item] : []), ...Object.values(item).flatMap(audioAttachments)]
}

describe.skipIf(!executable)('D07 official runtime accurately degrades unsupported native audio', () => {
  it.each(['chat_completions', 'responses'] as const)('reads the actual managed WAV and sends only not-heard metadata to the %s model', async protocol => {
    expect(digest(await readFile(executable!))).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    const temporary = resolve('../../tmp/creative-runtime/audio-transport-degradation'); await mkdir(temporary, { recursive: true }); await mkdir(output, { recursive: true })
    const profile = await mkdtemp(join(temporary, `${protocol}-`)), directory = join(output, profile.split(/[\\/]/u).at(-1)!); await mkdir(directory, { recursive: true })
    const store = new SqliteGenerationRepository(join(profile, 'generation.sqlite'))
    const data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(store, data)
    const created = await projects.createProject({ operationId: 'audio-project', title: 'Exact native audio limitation proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const bytes = audioOriginal(), hash = digest(bytes), sourcePath = join(profile, 'opaque-local-original.wav'); await writeFile(sourcePath, bytes)
    const forbidden = vi.fn(async (): Promise<never> => { throw new Error('This audio observation has no transcription, media generation, cloud or external network authorization.') })
    const picker = vi.fn(async () => ({ canceled: false, filePaths: [sourcePath] }))
    const library = new WorkbenchLibraryService({ dataDirectory: profile, store, readData: () => data.readStrict(), transactData: update => data.transact(update), listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: forbidden, headObject: forbidden }, dialog: { showOpenDialog: picker, showSaveDialog: forbidden, showMessageBox: forbidden }, fetchImpl: forbidden })
    const requests: Json[] = [], nativeResults: NativeObservationResult[] = [], linked: Json[] = []
    let failure: unknown, runtime: OpenCodeRuntimeAdapter | undefined
    let model: { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> } | undefined
    let input: NativeMediaObservationRequest | undefined
    try {
      const imported = await library.importNative({ operationId: 'audio-native-import', target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } })
      expect(imported).toBeDefined()
      await vi.waitFor(async () => expect((await library.batches.get(imported!.id)).state).toBe('completed'), { timeout: 15000, interval: 20 })
      const batch = await library.batches.get(imported!.id), entryId = batch.items[0]!.entryId!
      const stored = await library.sources.requireEntry(entryId), placement = stored.placements.find(item => item.scope.kind === 'local' && !item.deletedAt)!
      expect(stored.entry).toMatchObject({ contentKind: 'audio', mimeType: 'audio/wav', availability: 'available', sizeBytes: bytes.length })
      expect(placement).toBeDefined()
      await projects.commit('audio-native-link', { entryId }, [{ kind: 'link', id: 'audio-native-link', projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: entryId, relation: 'reference', access: 'read' } }], null)
      input = { source: { kind: 'library_entry', id: entryId, parentId: placement.id, revision: stored.entry.revision }, expectedEntryRevision: stored.entry.revision, expectedPlacementRevision: placement.revision, expectedContentHash: hash, method: 'original', scope: { ...created, operationId: `native-audio-observe-${protocol}` } }
      const { scope, ...publicInput } = input
      const sourceResolution = vi.spyOn(library.sources, 'resolveLocal')
      const observation = createProductionNativeMediaObservation({ core: { getVideoToolDataDir: () => profile, getWorkbenchLibraryService: () => library } as MainCoreRuntime, workflows: { getGenerationRuntimeHost: () => ({ queries: { requireRun: forbidden, getArtifacts: forbidden } }) } as unknown as MainWorkflowRuntime, projects })
      model = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: join(directory, 'model-fixture'), scenario: {
        selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
          requests.push(structuredClone(body))
          const replies = creativeScenarioReplies(body) as Map<string, Json>
          const receipt = [...replies.values()].find(value => value.operationId === scope.operationId)
          if (receipt) { linked.push(structuredClone(receipt)); return [] }
          const selected = call('native_observe', publicInput)
          selected.function.arguments = JSON.stringify({ input: publicInput })
          return [selected]
        },
        finalText: ({ body }: { body: Json }) => {
          const receipt = [...(creativeScenarioReplies(body) as Map<string, Json>).values()].find(value => value.operationId === scope.operationId)
          if (!receipt) return 'DETERMINISTIC_AUDIO_TOOL_REQUIRED'
          const text = JSON.stringify(receipt)
          if (!text.includes('has not heard the audio') || !text.includes('does not listen to audio') || text.includes(bytes.toString('base64')) || audioAttachments(body).length) throw new Error('actual_audio_degradation_boundary_missing')
          return 'DETERMINISTIC_AUDIO_NOT_HEARD: I have not heard this audio. Only verified source metadata was received. No transcript or transcription authorization is available; I cannot assess its spoken content or sound quality.'
        },
      } }) as typeof model
      runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory: join(profile, 'runtime'), binding: { providerId: 'local-audio-degradation-fixture', modelId: 'fixture-agent', protocol, toolCallingVerified: true, supportsImages: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${model!.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), tools: {
        definitions: [{ name: 'native_observe', description: 'Observe this exact Main-managed native original. Unsupported audio transport must remain explicit.', parameters: nativeObservationInputSchema, outputSchema: nativeObservationResultSchema, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, access: 'read' }],
        execute: async invocation => {
          expect(invocation.toolName).toBe('native_observe'); expect(invocation.args).toEqual(publicInput)
          const result = await observation.observe(input!); validateNativeDomainSchema(nativeObservationResultSchema, result)
          expect(result.media).toHaveLength(1)
          expect(result.media[0]).toMatchObject({ type: 'audio', mimeType: 'audio/wav', contentHash: hash, sourceHash: hash, sourceRef: input!.source, method: 'original_audio' })
          expect(Buffer.from(result.media[0]!.data, 'base64')).toEqual(bytes)
          expect(nativeObservationRuntimeFiles(result, true)).toMatchObject({ files: [], limitations: expect.arrayContaining([expect.stringContaining('has not heard the audio')]) })
          nativeResults.push(result)
          return { operationId: scope.operationId, state: 'completed', targetRefs: [input!.source], result }
        },
      } })
      await runtime.start(); const sessionId = await runtime.createSession({ title: `Native audio degradation ${protocol}` })
      const messages = await runtime.send(sessionId, 'Observe the selected local audio original through native_observe. State accurately whether you heard its content. No transcription or paid media call is authorized.', `msg_audio_degradation_${protocol}`)
      expect(nativeResults).toHaveLength(1); expect(sourceResolution).toHaveBeenCalledTimes(1); expect(picker).toHaveBeenCalledTimes(1); expect(forbidden).not.toHaveBeenCalled()
      expect(linked).toHaveLength(1)
      const adapted = linked[0]!.result as { observation: { sourceHash: string; sourceRef: unknown; limitations: string[] }; media: Json[] }
      expect(adapted.observation).toMatchObject({ sourceHash: hash, sourceRef: input.source, limitations: expect.arrayContaining([expect.stringContaining('does not listen to audio'), expect.stringContaining('has not heard the audio')]) })
      expect(adapted.media).toEqual([expect.objectContaining({ type: 'audio', mimeType: 'audio/wav', contentHash: hash, method: 'original_audio', deliveredToModel: false })])
      expect(adapted.media[0]).not.toHaveProperty('data')
      expect(requests.length).toBeGreaterThanOrEqual(2)
      for (const request of requests) {
        expect(audioAttachments(request)).toEqual([]); expect(JSON.stringify(request)).not.toContain(bytes.toString('base64'))
        expect((request.tools as Json[]).map(tool => (tool.function as Json | undefined)?.name ?? tool.name)).toEqual(['native_observe'])
      }
      expect(messages.some(message => message.role === 'assistant' && message.completed && !message.error && JSON.stringify(message.parts).includes('DETERMINISTIC_AUDIO_NOT_HEARD'))).toBe(true)
      const readback = new DatabaseSync(store.databasePath, { readOnly: true })
      try { expect(readback.prepare('SELECT count(*) AS count FROM generation_runs').get()).toMatchObject({ count: 0 }) }
      finally { readback.close() }
      await writeFile(join(directory, 'D07-audio-degradation-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Actual Main WorkbenchLibraryService native import/SQLite/managed file, production NativeMediaObservation reader, official OpenCode executable/SDK/gateway and actual adapted model protocol requests. Local deterministic model verifies limitation text and no transported audio; this is not autonomous model understanding or real audio input support.', runtime: { version: OPENCODE_VERSION, executableSha256: OPENCODE_WINDOWS_EXE_SHA256 }, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, protocol, profileDirectory: profile, projectId: created.projectId, sessionId: created.sessionId, source: publicInput, original: { sha256: hash, sizeBytes: bytes.length, durationSeconds: 0.2, sampleRate: 8000, mediaKind: 'audio', mimeType: 'audio/wav' }, libraryImport: batch, nativeResults, adaptedToolReceipts: linked, actualModelRequests: requests, actualRuntimeMessages: messages, fixtureEvidence: model!.evidence, sourceResolutions: sourceResolution.mock.calls.length, nativePickerCalls: picker.mock.calls.length, transcriptionMediaCloudCalls: forbidden.mock.calls.length, audioAttachmentCount: requests.flatMap(audioAttachments).length, rawAudioBase64InModelRequests: false, autonomousRealModel: 'Unrun', authorizedTranscription: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(join(directory, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: profile, protocol, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, input, nativeResults, linked, actualModelRequests: requests, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics, runtimeDiagnostics: runtime?.diagnostics }, null, 2))
      await runtime?.close(); await model?.close(); await library.dispose(); await store.close()
    }
  }, 120000)
})
