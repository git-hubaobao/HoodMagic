import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeInputReference } from '../../../shared/creative/contracts'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeExtensions } from '../CreativeExtensions'
import { creativeFingerprint } from '../CreativeStore'
import { NativeAgentRuntime } from '../runtime/NativeAgentRuntime'
import { NATIVE_AGENT_VERSION } from '../runtime/contracts'
import { NativeMediaObservation, nativeObservationFields, nativeObservationRuntimeFiles } from './NativeMediaObservation'
// @ts-expect-error Reusable local fixture is outside the application TypeScript project.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Test-only discovery follows the actual Main tool directory and load receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

const MODEL_CONFIG_ID = 'local-pixel-model-config'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const evidenceDirectory = () => path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native', 'media-wire')
type ImageWire = { requestIndex: number; worker: boolean; hash: string; color: string; firstPixel: readonly number[] }
function imageUrls(value: unknown): string[] {
  if (typeof value === 'string') return /^data:image\/(png|jpeg|webp);base64,/u.test(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(imageUrls)
  if (value && typeof value === 'object') return Object.values(value).flatMap(imageUrls)
  return []
}
async function poll(check: () => Promise<boolean>, timeout = 90000) {
  const start = Date.now()
  while (!await check()) {
    if (Date.now() - start > timeout) throw new Error('native_media_wire_poll_timeout')
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

describe('embedded agent image bytes through production Harness and worker scheduling', () => {
  it.each(['chat_completions', 'responses'] as const)('delivers native_observe tool-result attachments to the actual %s model request', async protocol => {
    const parent = path.resolve('../../tmp/creative-runtime/native-media-wire'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, `tool-${protocol}-`)), out = evidenceDirectory(); await mkdir(out, { recursive: true })
    const bytes = await sharp({ create: { width: 5, height: 6, channels: 4, background: '#0000ff' } }).png().toBuffer(), hash = sha(bytes)
    const source = { kind: 'generation_run' as const, id: 'exact-native-observe-run', revision: 7 }, wire: { requestIndex: number; hash: string; firstPixel: number[] }[] = []
    const service = new NativeMediaObservation({ authorize: async () => {}, readOriginal: async () => ({ ref: source, contentHash: hash, mediaKind: 'image', mimeType: 'image/png', sizeBytes: bytes.length, readBytes: async () => bytes }) })
    let toolInvocations = 0
    const input = { source, artifactId: 'exact-blue-output', expectedContentHash: hash, method: 'original' as const, scope: { projectId: 'fixture-project', sessionId: 'fixture-session', operationId: 'fixture-observe' } }
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, scenario: {
      selectCalls: ({ messages, call }: { messages: { role: string }[]; call(name: string, args: Record<string, unknown>): unknown }) => messages.some(message => message.role === 'tool') ? [] : [call('native_observe', { source, artifactId: input.artifactId, expectedContentHash: hash, method: 'original' })],
      finalText: async ({ body, requestIndex }: { body: unknown; requestIndex: number }) => {
        const url = imageUrls(body).at(-1)
        if (!url) return 'DETERMINISTIC_FIXTURE_NO_TOOL_IMAGE_BYTES'
        const received = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'), pixels = await sharp(received).ensureAlpha().raw().toBuffer()
        wire.push({ requestIndex, hash: sha(received), firstPixel: [...pixels.subarray(0, 4)] })
        return `DETERMINISTIC_TOOL_PIXELS_${pixels[2]! > pixels[0]! ? 'BLUE' : 'RED'} sha256=${sha(received)}`
      },
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const runtime = new NativeAgentRuntime({ profileDirectory: root, binding: { providerId: 'fixture', modelId: 'fixture-agent', protocol, toolCallingVerified: true, supportsImages: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }), tools: {
      definitions: [{ name: 'native_observe', description: 'Read exact native original pixels.', parameters: { type: 'object', properties: nativeObservationFields, required: ['source', 'artifactId', 'expectedContentHash', 'method'], additionalProperties: false } }],
      execute: async () => { toolInvocations++; return { operationId: 'fixture-observe', state: 'completed', targetRefs: [source], result: await service.observe(input) } },
    } })
    let failure: unknown
    try {
      await runtime.start(); const sessionId = await runtime.createSession({ title: `Native image tool result ${protocol}` })
      const messages = await runtime.send(sessionId, 'Use native_observe for the exact output and describe actual pixels from its tool result.', `msg_native_tool_image_${protocol}`)
      expect(toolInvocations).toBe(1); expect(wire).toContainEqual(expect.objectContaining({ hash, firstPixel: [0, 0, 255, 255] }))
      expect(messages.some(message => message.role === 'assistant' && JSON.stringify(message.parts).includes('DETERMINISTIC_TOOL_PIXELS_BLUE') && message.completed && !message.error)).toBe(true)
      await writeFile(path.join(out, `native-observe-tool-${protocol}-proof.json`), JSON.stringify({ status: 'Passed', boundary: 'Actual embedded agent + SDK + Main gateway + NativeMediaObservation + deterministic local pixel fixture. Real image bytes are returned by a native tool, projected to an attachment and decoded from the following adapted model request. No autonomous model, paid provider or packaged UI.', runtimeVersion: NATIVE_AGENT_VERSION, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profileDirectory: root, protocol, toolInvocations, hash, wire, requests: fixture.evidence }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(path.join(out, `failure-tool-${protocol}-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, wire, toolInvocations, requests: fixture.evidence, diagnostics: runtime.diagnostics }, null, 2))
      await runtime.close(); await fixture.close()
    }
  }, 120000)
  it('makes deterministic answers depend on actual transported pixels, inherits the originals, and refuses stale/vision-disabled input', async () => {
    const parent = path.resolve('../../tmp/creative-runtime/native-media-wire'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-')), out = evidenceDirectory(); await mkdir(out, { recursive: true })
    const repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
    const data = new VideoToolDataStore(path.join(root, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data)
    let bytes = await sharp({ create: { width: 7, height: 9, channels: 4, background: '#0000ff' } }).png().toBuffer()
    const blueHash = sha(bytes), wire: ImageWire[] = [], requestMessages: unknown[] = [], inputPreparations: { ids: string[]; hash: string }[] = []
    let sourceHash = blueHash, sourceRevision = 1
    const source = () => ({ kind: 'library_entry' as const, id: 'pixel-fixture-original', parentId: 'pixel-fixture-local-placement', revision: sourceRevision })
    const reference = (): CreativeInputReference => ({ kind: 'library_entry', id: source().id, placementId: source().parentId, revision: sourceRevision, placementRevision: 1, contentHash: sourceHash, contentKind: 'image', inputSupport: 'tool_reference', label: 'Opaque local image fixture' })
    const observation = new NativeMediaObservation({ authorize: async () => {}, readOriginal: async () => ({ ref: source(), contentHash: sourceHash, mediaKind: 'image', mimeType: 'image/png', sizeBytes: bytes.length, readBytes: async () => bytes }) })
    const discover = createRuntimeDiscoveryFixture()
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, 'fixture'), scenario: {
      selectCalls: ({ body, userText, call }: { body: { messages?: { tool_calls?: { function?: { name?: string } }[] }[] }; userText: string; call(name: string, args: Record<string, unknown>): unknown }) => {
        const done = (body.messages ?? []).flatMap(message => message.tool_calls ?? []).map(item => item.function?.name)
        const emit = (name: string, args: Record<string, unknown>) => done.includes(name) ? [] : [discover(body, call, name) ?? call(name, args)]
        if (userText.includes('Role: pixels')) return emit('project_document', { expectedRevision: 0, title: 'Pixel fixture native delivery', text: 'The deterministic worker used inherited original image bytes. The fixture proof records its actual pixel answer.' })
        if (userText.includes('PIXEL_PARENT_BLUE')) return emit('harness_delegate', { objective: 'PIXEL_WORKER: inspect the inherited image original and save a native editable document.', role: 'pixels', dependsOn: [], targetRefs: [] })
        return []
      },
      finalText: async ({ body, context, requestIndex }: { body: unknown; context: string; requestIndex: number }) => {
        requestMessages.push({ requestIndex, messages: (body as { messages?: unknown }).messages })
        const url = imageUrls(body).at(-1)
        if (!url) return 'DETERMINISTIC_FIXTURE_NO_IMAGE_BYTES'
        const original = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'), pixels = await sharp(original).ensureAlpha().raw().toBuffer()
        const color = pixels[2]! > pixels[0]! ? 'blue' : 'red'
        wire.push({ requestIndex, worker: context.includes('Role: pixels'), hash: sha(original), color, firstPixel: [...pixels.subarray(0, 4)] })
        return `DETERMINISTIC_FIXTURE_PIXELS_${color.toUpperCase()} sha256=${sha(original)}`
      },
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const values = new Map<string, string>(), extensions = new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async id => values.get(id), set: async (id, value) => { values.set(id, value) }, delete: async id => { values.delete(id) } } })
    const binding = { providerId: 'local-pixel-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, supportsImages: true, maxOutputTokens: 4096, contextTokens: 32000 }
    const configurationFingerprint = creativeFingerprint({ modelConfigId: MODEL_CONFIG_ID, binding })
    const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), extensions, animation: {} as AnimationApi, ports: {},
      listModels: async () => [{ modelConfigId: MODEL_CONFIG_ID, label: 'Local pixel model', providerLabel: 'Local deterministic fixture', state: 'ready' }],
      inputReferences: async () => [reference()],
      prepareInputContext: async () => 'The image label is deliberately opaque. Read attached bytes; the title does not disclose the pixel color.',
      prepareInputMedia: async (_projectId, refs, binding) => {
        const selected = refs[0]!
        const result = await observation.observe({ source: { kind: 'library_entry', id: selected.id, parentId: selected.placementId!, revision: selected.revision! }, expectedContentHash: selected.contentHash!, expectedEntryRevision: selected.revision!, expectedPlacementRevision: selected.placementRevision!, method: 'original', scope: { projectId: 'fixture', sessionId: 'fixture', operationId: 'fixture-read' } })
        const prepared = nativeObservationRuntimeFiles(result, binding.supportsImages === true)
        inputPreparations.push({ ids: refs.map(ref => ref.id), hash: result.observation.sourceHash })
        return { files: [...prepared.files], text: prepared.limitations.join('\n'), observations: [{ ...result.observation, modelId: binding.modelId, partHashes: result.media.map(media => media.contentHash) }] }
      },
      resolveModel: async settings => {
        if (settings.modelId !== MODEL_CONFIG_ID) throw new Error('pixel_fixture_model_config_not_selected')
        return { binding, configurationFingerprint, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
      },
      runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }),
    })
    let failure: unknown
    try {
      await service.initialize()
      const initial = await service.settings()
      await service.request({ type: 'saveSettings', operationId: 'pixels-model-settings', expectedRevision: initial.revision, settings: { ...initial.settings, modelId: MODEL_CONFIG_ID } })
      expect((await service.settings()).settings.modelId).toBe(MODEL_CONFIG_ID)
      const created = await projects.createProject({ operationId: 'pixels-project', title: 'Native pixel proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      await service.request({ type: 'send', operationId: 'pixels-parent-blue', sessionId: created.sessionId, text: 'PIXEL_PARENT_BLUE: describe the actual opaque image and delegate an independent pixel check.', context: [reference()] })
      await poll(async () => (await projects.get('operation', 'pixels-parent-blue'))?.value.phase === 'completed' && (await projects.list('work', created.projectId)).some(work => work.value.state === 'succeeded'))
      expect(wire.some(item => !item.worker && item.color === 'blue' && item.hash === blueHash)).toBe(true)
      expect(wire.some(item => item.worker && item.color === 'blue' && item.hash === blueHash)).toBe(true)
      const work = (await projects.list('work', created.projectId))[0]!
      const inherited = (await projects.get('operation', `delegate-turn:${work.id}`))!.value.inheritedContext as { parentGoal: string; references: CreativeInputReference[] }
      expect(inherited.parentGoal).toContain('PIXEL_PARENT_BLUE'); expect(inherited.references).toEqual([reference()])
      expect(inputPreparations.filter(item => item.hash === blueHash)).toHaveLength(2)
      expect((await projects.list('document', created.projectId)).some(document => document.value.sourceWorkItemId === work.id)).toBe(true)
      const stale = reference(), requestCount = fixture.evidence.length
      bytes = await sharp({ create: { width: 7, height: 9, channels: 4, background: '#ff0000' } }).png().toBuffer(); sourceHash = sha(bytes); sourceRevision = 2
      await expect(service.request({ type: 'send', operationId: 'pixels-stale-rejected', sessionId: created.sessionId, text: 'This stale reference must never reach the model.', context: [stale] })).rejects.toBeDefined()
      await expect(observation.observe({ source: source(), expectedContentHash: blueHash, expectedEntryRevision: 2, expectedPlacementRevision: 1, method: 'original', scope: { projectId: created.projectId, sessionId: created.sessionId, operationId: 'pixels-stale-original' } })).rejects.toMatchObject({ diagnostics: [{ path: '$.expectedContentHash', effect: 'none' }] })
      expect(fixture.evidence).toHaveLength(requestCount)
      await service.request({ type: 'send', operationId: 'pixels-parent-red', sessionId: created.sessionId, text: 'PIXEL_PARENT_RED: describe the current opaque original.', context: [reference()] })
      await poll(async () => (await projects.get('operation', 'pixels-parent-red'))?.value.phase === 'completed')
      expect(wire.some(item => !item.worker && item.color === 'red' && item.hash === sourceHash)).toBe(true)
      const admittedInputs = await Promise.all(['pixels-parent-blue', `delegate-turn:${work.id}`, 'pixels-parent-red'].map(id => projects.get('operation', id)))
      for (const input of admittedInputs) {
        expect(input).toBeDefined()
        expect(input!.value).toMatchObject({
          frozenInput: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, nativeModelBinding: binding, settings: { modelId: MODEL_CONFIG_ID } },
          contextEnvelope: { admission: { model: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, providerId: binding.providerId, modelId: binding.modelId, protocol: binding.protocol } } },
        })
      }
      const messages = (await projects.session(created.sessionId)).value.messages
      expect(messages.some(message => message.text.includes('DETERMINISTIC_FIXTURE_PIXELS_BLUE'))).toBe(true)
      expect(messages.some(message => message.text.includes('DETERMINISTIC_FIXTURE_PIXELS_RED'))).toBe(true)
      const result = await observation.observe({ source: source(), expectedContentHash: sourceHash, expectedEntryRevision: 2, expectedPlacementRevision: 1, method: 'original', scope: { projectId: created.projectId, sessionId: created.sessionId, operationId: 'pixels-no-vision' } })
      expect(nativeObservationRuntimeFiles(result, false)).toMatchObject({ files: [], limitations: [expect.stringContaining('no visual observation')] })
      let disabledTransportCalls = 0
      const disabled = new NativeAgentRuntime({ profileDirectory: path.join(root, 'vision-disabled'), binding: { providerId: 'fixture', modelId: 'text-only-fixture', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: false, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { disabledTransportCalls++; throw new Error('must_not_submit') }, tools: { definitions: [], execute: async () => { throw new Error('must_not_execute') } } })
      await expect(disabled.send('unused-session', 'image rejected before submit', 'msg_no_vision', nativeObservationRuntimeFiles(result, true).files)).rejects.toThrow('runtime_media_input_rejected_before_submit')
      expect(disabledTransportCalls).toBe(0)
      const observations = await projects.list('observation', created.projectId)
      expect(observations).toHaveLength(3)
      expect(observations.every(item => item.value.state === 'submitted_to_transport')).toBe(true)
      await writeFile(path.join(out, 'native-media-wire-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'embedded agent + production Harness/SQLite/scheduler + deterministic local model fixture. The fixture decodes transported image bytes and answers by pixel channel, not autonomous model reasoning. Main source-reader authority is a local callback fixture; production original reader is tested separately. No paid API, cloud upload or packaged Electron UI.', runtime: { version: NATIVE_AGENT_VERSION, source: 'embedded' }, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profileDirectory: root, projectId: created.projectId, sessionId: created.sessionId, modelConfiguration: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, binding }, admittedInputs, wire, inputPreparations, inherited, worker: work, observations, changedHashRejectedBeforeTransport: true, noVisionTransportCalls: disabledTransportCalls, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(path.join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, wire, inputPreparations, modelRequests: fixture.evidence, requestMessages }, null, 2))
      await service.close(); await fixture.close(); await repository.close()
    }
  }, 180000)
})
