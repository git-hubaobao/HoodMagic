/** Actual official runtime and production AnimationService/Main review paths.
 * Receipt loss is an explicit test-owned fault after the native save. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationDeletionImpact, AnimationDocument } from '../../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../../shared/creative/contracts'
import { AnimationService } from '../../animation/AnimationService'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeExtensions } from '../CreativeExtensions'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
// @ts-expect-error Existing authorized local model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Reads real linked official-runtime outputs.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Selection follows Main's actual directory/schema receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/review-policy-boundaries-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe.skipIf(!executable)('official runtime mandatory human review and unknown policy boundary', () => {
  it.each(['mandatory-confirmation', 'policy-switch-preserves-unknown', 'same-input-trash-preflight'] as const)('%s preserves the original action and saved source', async mode => {
    await mkdir(outputRoot, { recursive: true }); const output = await mkdtemp(join(outputRoot, `${mode}-`)), temporary = resolve('../../tmp/autonomy-r2-runtime/review-policy'); await mkdir(temporary, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite')), data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'review-boundary-project', title: 'Actual review and unknown source', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const forbidden = vi.fn(async (): Promise<never> => { throw Error('No image/media transport, rendering, shell, upload or asset operation is permitted') })
    const nativeDiagnostics: Json[] = []
    const animation = new AnimationService({ persistence: { execute: async input => {
      try { return await repository.workbench({ type: 'animationCall', input }) }
      catch (error) {
        const animationId = 'animationId' in input.input ? String(input.input.animationId) : undefined
        nativeDiagnostics.push({ request: structuredClone(input), error: { message: String(error), stack: error instanceof Error ? error.stack : undefined }, ...(animationId ? { actualImpact: await repository.workbench({ type: 'animationCall', input: { type: 'deletionImpact', input: { animationId } } }).catch(inspection => ({ inspectionError: String(inspection) })) } : {}) })
        throw error
      }
    } }, directory: join(profile, 'animation'), assets: { read: forbidden, import: forbidden, publish: forbidden, exportFile: forbidden }, createFrames: forbidden })
    const nativeSave = vi.spyOn(animation, 'save'), nativePurge = vi.spyOn(animation, 'purge')
    let step = 0, pending: { tool: string; callId: string; args: Json } | undefined, current: AnimationDocument | undefined, impact: AnimationDeletionImpact | undefined, lostSourceId = '', injected = false
    const linked: Json[] = [], wires: Json[] = [], policyFacts: Json[] = [], nativeSetup: Json[] = [], discovery = createRuntimeDiscoveryFixture()
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId)
        if (pending.tool === 'animation_trash' && mode === 'same-input-trash-preflight') { expect(receipt).toMatchObject({ effect: 'none', code: 'animation_deletion_blocked' }); linked.push({ ...pending, receipt }); pending = undefined }
        else if (pending.tool === 'animation_purge') { expect(receipt).toMatchObject({ effect: 'none', code: 'tool_approval_rejected' }); linked.push({ ...pending, receipt }); pending = undefined }
        else if (pending.tool === 'animation_save' && mode === 'policy-switch-preserves-unknown') { linked.push({ ...pending, receipt: receipt ?? { transportError: 'The actual Main source remains unknown; no business success is fabricated.' } }); pending = undefined }
        else { if (!receipt || receipt.error) throw Error(`review_boundary_receipt_invalid:${JSON.stringify({ pending, receipt })}`); linked.push({ ...pending, receipt: structuredClone(receipt) }); if (pending.tool === 'animation_deletion_impact') impact = receipt.result as AnimationDeletionImpact; else current = receipt.result as AnimationDocument; pending = undefined }
      }
      const instructions = mode === 'mandatory-confirmation' ? [
        { tool: 'animation_deletion_impact', args: { animationId: current?.id } },
        { tool: 'animation_purge', args: { animationId: current?.id, expectedRevision: current?.revision, impactFingerprint: impact?.impactFingerprint } },
      ] : mode === 'same-input-trash-preflight' ? [
        { tool: 'animation_create', args: { title: 'Same input active source must remain protected', template: 'title' } },
        { tool: 'animation_trash', args: { animationId: current?.id, expectedRevision: current?.revision } },
      ] : [
        { tool: 'animation_create', args: { title: 'Exact original saved before receipt loss', template: 'title' } },
        { tool: 'animation_save', args: { animationId: current?.id, expectedRevision: current?.revision, content: { ...current?.content, title: 'Durable native title after the one actual save' } } },
      ]
      const instruction = instructions[step]; if (!instruction) return []
      const discover = discovery(body, call, instruction.tool); if (discover) return [discover]
      const args = instruction.args as Json, chosen = call(instruction.tool, args); chosen.function.arguments = JSON.stringify({ input: args }); pending = { callId: chosen.id, tool: instruction.tool, args }; step++; return [chosen]
    }, finalText: () => mode === 'mandatory-confirmation' ? 'The required human confirmation was refused. The exact recycled native source and versions remain available.' : 'The exact original native save has an unknown acknowledgement. Keep its identity and inspect it; changing review policy cannot authorize a replay.' } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), animation, ports: {}, extensions: new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'actual-existing-local-policy-boundary', binding: { providerId: 'existing-authorized-local-model', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => { wires.push(structuredClone(body)); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }) })
    const commit = projects.commit.bind(projects)
    projects.commit = async (...args) => { const completion = args[2].find(mutation => mutation.kind === 'operation' && mutation.value.tool === 'animation_save' && mutation.value.phase === 'completed'); if (mode === 'policy-switch-preserves-unknown' && !injected && completion) { injected = true; lostSourceId = completion.id; policyFacts.push({ explicitFault: 'Test rejects the Harness receipt commit after real AnimationService native publication.', sourceOperationId: lostSourceId, native: await animation.get(current!.id) }); throw Error('test-only actual native save receipt lost') } return commit(...args) }
    const setPolicy = async (reviewPolicy: 'manual' | 'automatic', operationId: string) => { const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId, expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy } }); policyFacts.push({ reviewPolicy, settings: await service.settings(), gates: await service.gates.list(created.projectId), approvals: await service.toolApprovals.list(created.projectId, created.sessionId, true) }) }
    const poll = async (read: () => Promise<boolean>, label: string) => { const began = Date.now(); while (!await read()) { if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError)); if (Date.now() - began > 65000) throw Error(`official_review_boundary_timeout:${label}`); await pause(25) } }
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, nativeBefore: unknown, nativeAfter: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      await setPolicy('automatic', 'review-boundary-select-local-auto')
      if (mode === 'mandatory-confirmation') {
        // A separately prepared native source isolates the human confirmation
        // boundary. The failing same-input create/trash path is retained in
        // review-policy-diagnostic-fourth.log and its immutable raw evidence.
        const binding = { clientId: 'explicit-local-review-preparation', projectId: created.projectId, sessionId: created.sessionId, revision: 1 }
        await projects.commit('grant-isolated-review-preparation', {}, [{ kind: 'operation', id: binding.clientId, projectId: created.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: 'Explicit test-owned source preparation', projectId: created.projectId, sessionId: created.sessionId, credentialId: 'isolated-local-only', revoked: false } }], null)
        const prepare = async (operationId: string, name: string, args: Json) => {
          const receipt = await service.executeExternalTool(binding, { operationId, name, args })
          nativeSetup.push({ operationId, name, args, receipt })
          return receipt.result as AnimationDocument
        }
        current = await prepare('prepare-create-independent-source', 'animation_create', { title: 'Separately prepared editable source retained after refusal', template: 'title' })
        current = await prepare('prepare-trash-independent-source', 'animation_trash', { animationId: current.id, expectedRevision: current.revision })
        current = await prepare('prepare-detach-independent-source', 'animation_set_projects', { animationId: current.id, expectedRevision: current.revision, projectIds: [] })
      }
      await service.initialize()
      await service.request({ type: 'send', operationId: 'review-boundary-original', sessionId: created.sessionId, text: mode === 'mandatory-confirmation' ? 'In this isolated local native fixture, prepare the source for permanent deletion, present its exact mandatory confirmation, and preserve the source if I refuse.' : 'Save the exact editable native animation once. Preserve any unknown acknowledgement under its original operation and never replay that action.' })
      if (mode === 'mandatory-confirmation') {
        await poll(async () => (await service.toolApprovals.list(created.projectId, created.sessionId)).length === 1, 'mandatory-confirmation')
        const approval = (await service.toolApprovals.list(created.projectId, created.sessionId))[0] as CreativeToolApproval
        expect(approval).toMatchObject({ toolName: 'animation_purge', turnId: 'review-boundary-original', status: 'pending' }); expect(approval.summary.en).toContain('cannot be undone'); expect(nativePurge).not.toHaveBeenCalled(); expect(impact).toMatchObject({ canPurge: true, projectLinks: [] })
        nativeBefore = await repository.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: current!.id } } })
        await setPolicy('manual', 'mandatory-switch-manual'); await setPolicy('automatic', 'mandatory-switch-back-auto'); await pause(100)
        expect(await service.toolApprovals.list(created.projectId, created.sessionId)).toEqual([approval]); expect(nativePurge).not.toHaveBeenCalled()
        await service.request({ type: 'resolveToolApproval', operationId: 'actual-owning-session-refusal', projectId: created.projectId, sessionId: created.sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision: 'reject' })
        await poll(async () => (await projects.get('operation', 'review-boundary-original'))?.value.phase === 'completed', 'refusal-consumed-by-original-call')
        nativeAfter = await repository.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: current!.id } } }); expect(nativeAfter).toEqual(nativeBefore); expect(nativePurge).not.toHaveBeenCalled(); expect(await service.gates.list(created.projectId)).toEqual([]); expect(step).toBe(2)
      } else if (mode === 'policy-switch-preserves-unknown') {
        await poll(async () => injected && (await service.gates.list(created.projectId)).length === 1, 'actual-receipt-loss-gate')
        const unknown = (await projects.get('operation', lostSourceId))!, gates = await service.gates.list(created.projectId); expect(unknown.value.phase).toBe('reconciliation_required'); expect(nativeSave).toHaveBeenCalledTimes(1)
        nativeBefore = await animation.get(current!.id); expect(nativeBefore).toMatchObject({ revision: 2, content: { title: 'Durable native title after the one actual save' } })
        await setPolicy('manual', 'unknown-switch-manual'); await setPolicy('automatic', 'unknown-switch-back-auto'); await pause(200)
        expect(await projects.get('operation', lostSourceId)).toEqual(unknown); expect(await service.gates.list(created.projectId)).toEqual(gates); expect(nativeSave).toHaveBeenCalledTimes(1); nativeAfter = await animation.get(current!.id); expect(nativeAfter).toEqual(nativeBefore); expect(step).toBe(2)
      } else {
        await poll(async () => (await projects.get('operation', 'review-boundary-original'))?.value.phase === 'completed', 'same-input-protected-before-write')
        expect(step).toBe(2); expect(await service.gates.list(created.projectId)).toEqual([])
        nativeAfter = await animation.get(current!.id); expect(nativeAfter).toEqual(current)
        expect(nativeAfter).toMatchObject({ revision: 1 }); expect(nativeSave).not.toHaveBeenCalled(); expect(nativePurge).not.toHaveBeenCalled()
        expect(nativeDiagnostics).toHaveLength(1)
        expect(nativeDiagnostics[0]?.actualImpact).toMatchObject({ canTrash: false, blockers: expect.arrayContaining([expect.objectContaining({ code: 'animation_operation_unreviewed', id: 'review-boundary-original' })]) })
        const refused = (await projects.list('operation', created.projectId)).find(record => record.value.tool === 'animation_trash')
        expect(refused).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'animation_deletion_blocked', outcome: 'not_executed' } })
      }
      expect(forbidden).not.toHaveBeenCalled(); status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close(); await animation.dispose()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeReviewPolicyBoundaries.native.test.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/CreativeToolApprovals.ts', 'apps/video-tool/src/main/creative/CreativeEffectGate.ts', 'apps/video-tool/src/main/animation/AnimationService.ts', 'apps/video-tool/src/main/animation/AnimationLifecycleStore.ts', 'apps/video-tool/src/main/persistence/AuthoritativePreflightRefusal.ts']
      await writeFile(join(output, 'actual-official-review-policy-proof.json'), JSON.stringify({ status, mode, failure, nativeDiagnostics, boundary: 'Fixed official OpenCode actual model requests and Main schema/tool execution, production AnimationService/native SQLite save/trash/detach/impact, mandatory owning-session review and durable unknown gate. Mandatory mode separately prepares create/trash/detach through explicitly granted native Main tools before the official input, then actual runtime discovers impact/purge; this does not pass the separately retained same-input self-reference failure. Review verdict is actual Main request, not packaged UI. Unknown mode injects receipt-write failure only after a real native save, then changes Main settings. Same-input mode separately verifies the actual active root self-reference remains protected before the native write and returns known effect:none with zero gate; it does not call this a successful trash. No purge is performed, no real model/media/OAuth/upload or packaged UI.', profile, created, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, current, impact, injected, lostSourceId, nativeBefore, nativeAfter, nativeSaveCalls: nativeSave.mock.calls.length, nativePurgeCalls: nativePurge.mock.calls.length, linked, wires, policyFacts, nativeSetup, operations: await projects.list('operation', created.projectId), gates: await service.gates.list(created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), realAutonomousModel: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); nativeSave.mockRestore(); nativePurge.mockRestore(); repository.close()
    }
  }, 100000)
})
