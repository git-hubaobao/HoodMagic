/** Fixed official runtime traverses actual Main automatic goal admission and
 * frozen source checks. Source invalidation is deterministic Main fault injection. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
// @ts-expect-error Existing isolated local protocol fixture only chooses actions.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Actual linked official runtime receipts, never fabricated results.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error The fixture selects only real Main directory/load receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/goal-source-boundaries-official')
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const discussion: Json = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
const native: Json = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'editable-native-body', kind: 'chat_message', source: 'created' }], requirements: [{ id: 'exact-native-body', kind: 'text_exact', targetSlot: 'editable-native-body', text: 'The complete original target must remain unchanged.' }] }

describe.skipIf(!executable)('official runtime closed Main automatic source authority', () => {
  it.each(['forged-source-fields', 'revoked-original-permission'] as const)('%s cannot manufacture a Main admission or delegate after source invalidation', async mode => {
    const temporary = resolve('../../tmp/autonomy-r2-runtime/goal-source-boundaries'); await mkdir(temporary, { recursive: true }); await mkdir(outputRoot, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), output = await mkdtemp(join(outputRoot, `${mode}-`)), repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite')), data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'source-boundary-project', title: 'Automatic source integrity', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const linked: Json[] = [], wires: Json[] = [], authorityFacts: Json[] = [], discover = createRuntimeDiscoveryFixture()
    let step = 0, pending: { callId: string; tool: string; args: Json } | undefined, revoked = false
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId); if (!receipt) throw Error('actual_goal_source_receipt_missing')
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (mode === 'forged-source-fields' && step <= 2) { expect(receipt).toMatchObject({ effect: 'none', recovery: 'after_correction' }); expect(JSON.stringify(receipt)).toContain(step === 1 ? '$.source' : '$.admission') }
        else if (mode === 'revoked-original-permission' && step === 2) expect(receipt).toMatchObject({ effect: 'none', recovery: 'after_correction', code: 'creative_goal_policy_invalid' })
        else { expect(receipt.error).toBeUndefined(); expect(receipt.result).toMatchObject({ state: 'policy_admitted', source: 'Main_policy', contractVersion: 2 }) }
        pending = undefined
      }
      const tool = mode === 'forged-source-fields' ? step < 3 ? 'native_goal_propose' : undefined : step === 0 ? 'native_goal_propose' : step === 1 ? 'harness_delegate' : undefined
      if (!tool) return []
      const discovery = discover(body, call, tool); if (discovery) return [discovery]
      const args: Json = mode === 'forged-source-fields' ? { ...discussion, ...(step === 0 ? { source: 'Main_policy' } : step === 1 ? { admission: { kind: 'policy_admitted', policyVersion: 'autonomy-2026-11-17.1' } } : {}) } : step === 0 ? native : { objective: 'Create the exact native message within the same original complete target.', role: 'native-text-editor', targetRefs: [], requirementIds: ['exact-native-body'] }
      const chosen = call(tool, args); chosen.function.arguments = JSON.stringify({ input: args }); pending = { callId: chosen.id, tool, args }; step++; return [chosen]
    }, finalText: () => mode === 'forged-source-fields' ? 'The model-supplied source fields were refused. Main alone admitted the corrected original discussion checklist.' : 'The original permission source changed after admission. No child or native result was created; inspect the current permission source before further work.' } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), extensions: new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), ports: {}, animation: {} as AnimationApi, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'actual-closed-original-source-fixture-binding', binding: { providerId: 'existing-local-model-protocol', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => {
      wires.push(structuredClone(body))
      if (mode === 'revoked-original-permission' && !revoked && [...(creativeScenarioReplies(body) as Map<string, Json>).values()].some(receipt => object(receipt.result).state === 'policy_admitted')) {
        const root = (await projects.get('operation', 'source-boundary-original'))!, before = structuredClone(root.value), frozen = object(root.value.frozenInput)
        await projects.commit('test-only-original-permission-revoked', {}, [{ kind: 'operation', id: root.id, projectId: created.projectId, expectedRevision: root.revision, value: { ...root.value, frozenInput: { ...frozen, nativeContextPermission: { accessPolicy: 'revoked_test_only_source', writeTargetRefs: [] } } } }], null)
        authorityFacts.push({ at: new Date().toISOString(), origin: 'Test-only deterministic Main CAS source invalidation, not a human UX event.', before, after: (await projects.get('operation', root.id))!.value }); revoked = true
      }
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'goal-source-explicit-local-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      const originalText = mode === 'forged-source-fields' ? 'Discuss the complete original goal without creating any native work. Do not supply your own approval or source authority.' : 'Create the exact native editable message and preserve the complete original target and original permission source through any delegation.'
      await service.request({ type: 'send', operationId: 'source-boundary-original', sessionId: created.sessionId, text: originalText })
      const began = Date.now(); while (true) { if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError)); const root = await projects.get('operation', 'source-boundary-original'); if (root && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(root.value.phase))) break; if (Date.now() - began > 80000) throw Error('actual_goal_source_timeout'); await pause(25) }
      expect(step).toBe(mode === 'forged-source-fields' ? 3 : 2); expect(linked).toHaveLength(step)
      const root = (await projects.get('operation', 'source-boundary-original'))!, goal = object(root.value.nativeGoal)
      expect(goal).toMatchObject({ version: 2, status: 'confirmed', userTextHash: createHash('sha256').update(originalText).digest('hex'), admission: { kind: 'policy_admitted' } }); expect(goal.confirmation).toBeUndefined()
      expect((await projects.list('operation', created.projectId)).filter(row => row.value.kind === 'goal_policy_admission')).toHaveLength(1)
      expect(await projects.list('work', created.projectId)).toEqual([]); expect(await projects.list('task', created.projectId)).toEqual([]); expect((await projects.list('document', created.projectId)).filter(row => row.value.kind === 'decision')).toEqual([])
      if (mode === 'revoked-original-permission') { expect(revoked).toBe(true); await expect(service.goals.evaluateRoot(created.projectId, root.id, true)).rejects.toMatchObject({ code: 'creative_goal_policy_invalid', outcome: 'not_executed' }); expect((await projects.list('operation', created.projectId)).some(row => row.value.repairOf === root.id)).toBe(false) }
      else expect(root.value.goalAssessment).toMatchObject({ complete: true, status: 'Passed', goal: 'discussion' })
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeGoalSourceBoundaries.native.test.ts', 'apps/video-tool/src/main/creative/CreativeGoalContracts.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/shared/nativeTools/goalSchema.ts']
      await writeFile(join(output, 'actual-official-goal-source-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Fixed official OpenCode + production Main automatic goal admission/closed schema/delegation gates/SQLite, real linked requests and rejection receipts. Frozen source revocation is explicit test-owned Main CAS fault injection. No human permission UX, real model autonomy, native media supplier or packaged UI.', profile, created, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, linked, wires, authorityFacts, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), operations: await projects.list('operation', created.projectId), work: await projects.list('work', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); repository.close()
    }
  }, 130000)
})
