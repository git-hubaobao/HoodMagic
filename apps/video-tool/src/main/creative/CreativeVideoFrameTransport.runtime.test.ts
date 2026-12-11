/** D06: actual native MP4 -> controlled original reader -> ffmpeg frames ->
 * official OpenCode -> adapted model request. The endpoint decodes pixels; it
 * is a deterministic local protocol fixture, not autonomous visual reasoning. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasCommandResult } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import type { NativeObservationResult } from './tools/NativeMediaObservation'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
// @ts-expect-error Shared deterministic fixture is outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'

type Json = Record<string, unknown>
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/video-frame-wire')
function imageUrls(value: unknown): string[] {
  if (typeof value === 'string') return /^data:image\/(png|jpeg|webp);base64,/u.test(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap(imageUrls)
  return value && typeof value === 'object' ? Object.values(value).flatMap(imageUrls) : []
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('D06 production native sampled video frames on the official model wire', () => {
  it.each(['chat_completions', 'responses'] as const)('%s preserves the original, exact timestamps, frame hashes and observation limits', async protocol => {
    const f = await createNativeTextVideoAudioChainFixture()
    const directory = join(output, `${protocol}-${basename(f.f.root)}`); await mkdir(directory, { recursive: true })
    const wire: Json[] = [], receipts: CreativeToolReceipt[] = [], requests: Json[] = []
    let runtime: OpenCodeRuntimeAdapter | undefined, model: { origin: string; evidence: unknown[]; close(): Promise<void> } | undefined, failure: unknown
    try {
      const executable = process.env.HOODMAGIC_OPENCODE_EXE!
      expect(digest(await readFile(executable))).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const initial = await f.getWorkflow(f.canvas.workflowId)
      const creation = (await f.execute('canvas_create_nodes', { workflowId: initial.id, expectedGraphRevision: initial.revision, nodes: [{ key: 'opaque-video', kind: 'video', position: { x: 80, y: 160 }, prompt: 'An opaque local moving subject.' }] }, `d06-create-${protocol}`)).result as CanvasCommandResult
      const nodeId = creation.nodeIdentityAssignments.find(item => item.draftNodeId === 'opaque-video')!.permanentNodeId
      const graph = await f.getWorkflow(initial.id)
      const accepted = (await f.execute('canvas_generate', { workflowId: graph.id, nodeId, expectedWorkflowRevision: graph.revision }, `d06-generate-${protocol}`)).result as GenerationRun
      await f.host.waitForRun(accepted.id); await f.host.waitForIdle()
      const run = await f.host.queries.requireRun(accepted.id), artifact = (await f.host.queries.getArtifacts(run.id))[0]!
      expect(run.status).toBe('succeeded')
      const original = await f.video.resolveArtifact(artifact.id, artifact.contentIdentity)
      expect(original).toBeDefined()
      const input = { source: { kind: 'generation_run', id: run.id, revision: run.revision }, artifactId: artifact.id, expectedContentHash: artifact.contentIdentity.replace(/^sha256:/u, ''), method: 'video_frames', frameTimesSeconds: [0, 0.5] }
      const descriptor = f.harness.business.catalog().find(item => item.name === 'native_observe')!
      model = await startCreativeHarnessFixture({ outputDirectory: join(directory, 'model-fixture'), delayMs: 10, scenario: {
        selectCalls: ({ messages, call }: { messages: { role: string }[]; call(name: string, args: Json): unknown }) => messages.some(message => message.role === 'tool') ? [] : [call('native_observe', input)],
        finalText: async ({ body, requestIndex }: { body: Json; requestIndex: number }) => {
          const samples = []
          for (const url of imageUrls(body)) {
            const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
            const pixels = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
            const firstPixel = [...pixels.data.subarray(0, 4)]
            samples.push({ hash: digest(bytes), width: pixels.info.width, height: pixels.info.height, firstPixel, color: firstPixel[0]! > firstPixel[1]! && firstPixel[0]! > firstPixel[2]! ? 'red' : 'other' })
          }
          wire.push({ requestIndex, samples })
          return `DETERMINISTIC_SAMPLED_FRAME_PIXELS_${samples.length && samples.every(sample => sample.color === 'red') ? 'RED' : 'UNAVAILABLE'}; only sampled still frames were inspected; motion, intervening frames and audio were not observed.`
        },
      } }) as typeof model
      runtime = new OpenCodeRuntimeAdapter({ executablePath: executable, profileDirectory: join(f.f.root, `video-frame-model-${protocol}`),
        binding: { providerId: 'local-frame-protocol-fixture', modelId: `frame-${protocol}`, protocol, toolCallingVerified: true, supportsImages: true, maxOutputTokens: 4096, contextTokens: 32000 },
        transport: ({ body, signal }) => { requests.push(body); return fetch(`${model!.origin}/v1/${protocol === 'responses' ? 'responses' : 'chat/completions'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) },
        tools: { definitions: [{ name: descriptor.name, description: descriptor.description, parameters: descriptor.inputSchema, outputSchema: descriptor.outputSchema }],
          execute: async invocation => {
            expect(invocation.toolName).toBe('native_observe'); expect(invocation.args).toEqual(input)
            const receipt = await f.execute(invocation.toolName, invocation.args, `d06-observe-${protocol}`)
            receipts.push(receipt)
            return { ...receipt, state: receipt.phase, targetRefs: receipt.targets }
          },
        },
      })
      await runtime.start(); const sessionId = await runtime.createSession({ title: `Opaque native video ${protocol}` })
      const messages = await runtime.send(sessionId, 'Read this exact native original using native_observe at the two specified timestamps. Describe the actual pixels and retain the observation limits.', `msg_native_video_frames_${protocol}`)
      expect(receipts).toHaveLength(1)
      const observed = receipts[0]!.result as NativeObservationResult
      expect(observed.observation).toMatchObject({ sourceRef: input.source, sourceHash: input.expectedContentHash, method: 'video_frames', artifactId: artifact.id })
      expect(observed.observation.limitations).toContain('Only the listed frames were observed; video motion and audio were not observed.')
      expect(observed.media).toHaveLength(2)
      expect(observed.media.map(media => [media.requestedFrameTimeSeconds, media.frameTimeSeconds])).toEqual([[0, 0], [0.5, 0.5]])
      expect(observed.media.every(media => media.method === 'sampled_video_frame' && media.sourceHash === input.expectedContentHash && media.sourceRevision === run.revision)).toBe(true)
      const transported = wire.flatMap(item => item.samples as Json[])
      expect(transported.length).toBeGreaterThanOrEqual(2)
      for (const media of observed.media) expect(transported).toContainEqual(expect.objectContaining({ hash: media.contentHash, width: 1280, height: 720, color: 'red' }))
      expect(messages.some(message => message.completed && !message.error && JSON.stringify(message.parts).includes('DETERMINISTIC_SAMPLED_FRAME_PIXELS_RED'))).toBe(true)
      expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(1)
      expect(await f.host.queries.requireRun(run.id)).toEqual(run)
      expect(await f.video.resolveArtifact(artifact.id, artifact.contentIdentity)).toEqual(original)
      expect(f.f.notCalled).not.toHaveBeenCalled()
      await writeFile(join(directory, 'D06-native-video-frame-wire-proof.json'), JSON.stringify({ status: 'Passed', observedAt: new Date().toISOString(), protocol, contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
        boundary: 'Actual Main business tool, V5 video adapter/native generation scheduler/SQLite, controlled local MP4 original, native ffmpeg extraction at explicit timestamps, official OpenCode and gateway, actual Chat Completions/Responses image bytes decoded by the deterministic local endpoint. No arbitrary file path, invented source, re-generation or upload. This proves sampled-frame transport and limits, not autonomous video understanding or full motion/audio observation.',
        runtime: { version: OPENCODE_VERSION, sha256: OPENCODE_WINDOWS_EXE_SHA256 }, profileDirectory: f.f.root, projectId: f.created.projectId, input, run, artifact, original,
        observation: observed.observation, media: observed.media.map(({ data: _data, ...metadata }) => metadata), wire, receipts: receipts.map(receipt => ({ ...receipt, result: { observation: observed.observation, media: observed.media.map(({ data: _data, ...metadata }) => metadata) } })), messages, providerRequests: f.videoRequests, modelFixtureEvidence: model?.evidence,
        autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
      }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(join(directory, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : String(failure), profileDirectory: f.f.root, wire, receipts, modelRequests: requests, providerRequests: f.videoRequests, runtime: runtime?.diagnostics, fixtureEvidence: model?.evidence }, null, 2))
      await runtime?.close(); await model?.close(); await f.close()
    }
  }, 120000)
})
