/** Exact official-runtime requests over the production goal contract/evaluator,
 * with a deliberately narrow reader of actual saved WorkflowRepository graphs.
 * Graph source/mask identities here do not substitute for media byte delivery. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { GoalNativeReader, GoalProposal, GoalRequirement } from '../CreativeGoalTypes'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeExtensions } from '../CreativeExtensions'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
// @ts-expect-error Existing authorized local deterministic model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parser reads linked actual official-runtime tool outputs.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Tool selection follows actual Main directory/schema receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/media-goal-boundaries-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}

describe.skipIf(!executable)('official runtime exact editable workflow and finished-media goal boundaries', () => {
  it.each(['workflow-only', 'reference-versus-mask', 'no-draft-downgrade'] as const)('%s consumes actual Main schema, saved graph and goal receipts', async mode => {
    await mkdir(outputRoot, { recursive: true })
    const output = await mkdtemp(join(outputRoot, `${mode}-`)), temporary = resolve('../../tmp/autonomy-r2-runtime/media-goal-boundaries'); await mkdir(temporary, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite')), data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'runtime-media-goal-project', title: 'Actual workflow goal boundaries', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const workflows = new WorkflowRepository({ dataDirectory: profile, assertProjectExists: async id => { await projects.requireProject(id, false) } })
    const empty = await workflows.getPrimaryWorkflow(created.projectId)
    const graph: WorkflowDocument = { ...empty, nodes: [
      { id: 'exact-prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'A red tree based on the original reference' } },
      { id: 'exact-reference', type: 'image_asset', position: { x: 0, y: 100 }, data: { assetId: 'authorized-reference-identity', assetUrl: 'hoodmagic-media://asset/authorized-reference-identity', name: 'Reference', status: 'Active', namespace: 'hoodmagic' } },
      { id: 'exact-generator', type: 'image_generation', position: { x: 300, y: 0 }, data: { label: 'Image', providerProfileId: 'authorized-provider', modelConfigId: 'authorized-image-model', prompt: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' } },
    ], edges: [
      { id: 'exact-prompt-edge', sourceNodeId: 'exact-prompt', sourceHandle: 'text', targetNodeId: 'exact-generator', targetHandle: 'prompt', order: 0 },
      { id: 'exact-reference-edge', sourceNodeId: 'exact-reference', sourceHandle: 'image', targetNodeId: 'exact-generator', targetHandle: 'referenceImages', order: 0 },
    ] }
    const saved = await workflows.saveWorkflow({ workflow: graph, expectedRevision: empty.revision })
    const forbidden = async (): Promise<never> => { throw Error('No media supplier, generation, adoption, observation or synthetic delivery is authorized by this boundary fixture') }
    const readGraph = async (ref: { kind: string; id: string }) => { if (ref.kind !== 'workflow' || ref.id !== saved.id) throw Error('Exact saved project workflow required'); return workflows.getWorkflow(ref.id) }
    const reader: GoalNativeReader = { resolveExisting: async (_context, ref) => { const value = await readGraph(ref); return { ref: { ...ref, id: value.id } } }, created: forbidden,
      read: async (_context, ref) => { const value = await readGraph(ref); return { kind: 'canvas', ref, token: `saved-native-workflow:${value.id}:${value.revision}`, value } },
      delivery: forbidden, adoption: forbidden, observations: forbidden,
      versions: async (_context, reads) => { const value = await workflows.getWorkflow(saved.id); return Object.fromEntries(reads.map(read => [read.key, `saved-native-workflow:${value.id}:${value.revision}`])) },
    }
    const graphRequirement: GoalRequirement = { id: 'editable-reference-workflow', kind: 'canvas_graph', targetSlot: 'workflow', exact: true,
      nodes: [{ key: 'prompt', type: 'prompt', data: { text: 'A red tree based on the original reference' } }, { key: 'reference', type: 'image_asset', data: { assetId: 'authorized-reference-identity' } }, { key: 'generate', type: 'image_generation', data: { modelConfigId: 'authorized-image-model', functionMode: 'generate', count: 1 } }],
      edges: [{ source: 'prompt', sourceHandle: 'text', target: 'generate', targetHandle: 'prompt', order: 0 }, { source: 'reference', sourceHandle: 'image', target: 'generate', targetHandle: 'referenceImages', order: 0 }] }
    const workflowOnly: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'workflow', kind: 'workflow', source: 'existing', ref: { kind: 'workflow', id: saved.id } }], requirements: [graphRequirement] }
    const finished: GoalProposal = { ...workflowOnly, slots: [...workflowOnly.slots, { id: 'finished-media', kind: 'generation_run', source: 'created' }], requirements: [...workflowOnly.requirements, { id: 'finished-task', kind: 'task_terminal', sourceSlot: 'finished-media' }, { id: 'finished-original', kind: 'originals', sourceSlot: 'finished-media', count: 1 }] }
    const malformedMask: GoalProposal = { ...workflowOnly, requirements: [{ ...graphRequirement, nodes: graphRequirement.nodes.map(node => node.key === 'generate' ? { ...node, data: { ...node.data, functionMode: 'image_editor' } } : node) }] }
    let step = 0, pending: { callId: string; tool: string; args: Json } | undefined, maskChanged = false
    const linked: Json[] = [], wires: Json[] = [], graphFacts: Json[] = [], discovery = createRuntimeDiscoveryFixture()
    const instructions = mode === 'reference-versus-mask' ? [
      { tool: 'native_goal_propose', args: malformedMask, check: (receipt: Json) => { expect(receipt).toMatchObject({ effect: 'none', recovery: 'after_correction' }); expect(JSON.stringify(receipt)).toContain('separate image/mask') } },
      { tool: 'native_goal_propose', args: workflowOnly, check: (receipt: Json) => expect(receipt.result).toMatchObject({ state: 'policy_admitted' }) },
      { tool: 'native_goal_read', args: {}, check: (receipt: Json) => expect(receipt.result).toMatchObject({ goal: { status: 'confirmed', bindings: [{ slotId: 'workflow', ref: { kind: 'workflow', id: saved.id } }] } }) },
      { tool: 'native_goal_read', args: {}, check: (receipt: Json) => expect(receipt.result).toMatchObject({ goal: { status: 'confirmed' } }) },
    ] : mode === 'no-draft-downgrade' ? [
      { tool: 'native_goal_propose', args: finished, check: (receipt: Json) => expect(receipt.result).toMatchObject({ state: 'policy_admitted' }) },
      { tool: 'native_goal_read', args: {}, check: (receipt: Json) => expect(receipt.result).toMatchObject({ goal: { status: 'confirmed', proposal: finished } }) },
      { tool: 'native_goal_propose', args: workflowOnly, check: (receipt: Json) => expect(receipt).toMatchObject({ effect: 'none', code: 'creative_goal_already_proposed' }) },
      { tool: 'native_goal_propose', args: { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }, check: (receipt: Json) => expect(receipt).toMatchObject({ effect: 'none', code: 'creative_goal_already_proposed' }) },
    ] : [
      { tool: 'native_goal_propose', args: workflowOnly, check: (receipt: Json) => expect(receipt.result).toMatchObject({ state: 'policy_admitted' }) },
      { tool: 'native_goal_read', args: {}, check: (receipt: Json) => expect(receipt.result).toMatchObject({ goal: { status: 'confirmed', bindings: [{ slotId: 'workflow', ref: { kind: 'workflow', id: saved.id } }] } }) },
    ]
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) { const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId); if (!receipt) throw Error('actual_media_goal_receipt_missing'); linked.push({ ...pending, receipt: structuredClone(receipt) }); instructions[step - 1]!.check(receipt); pending = undefined }
      const instruction = instructions[step]; if (!instruction) return []
      const discover = discovery(body, call, instruction.tool); if (discover) return [discover]
      const args = instruction.args as unknown as Json, selected = call(instruction.tool, args); selected.function.arguments = JSON.stringify({ input: args }); pending = { callId: selected.id, tool: instruction.tool, args }; step++; return [selected]
    }, finalText: () => mode === 'workflow-only' ? 'The exact connected editable reference workflow is saved. Generation remains for the later manual action requested.' : 'The original full goal remains authoritative. Finished media is still missing; a saved graph or draft does not prove media delivery.' } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(profile, 'creative'), goalReader: reader, ports: {}, animation: {} as AnimationApi, extensions: new CreativeExtensions({ projects, root: join(profile, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'actual-local-media-goal-boundary', binding: { providerId: 'existing-authorized-local-model', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => {
      wires.push(structuredClone(body))
      if (mode === 'reference-versus-mask' && !maskChanged && step === 3 && pending?.tool === 'native_goal_read' && [...(creativeScenarioReplies(body) as Map<string, Json>).values()].some(receipt => object(receipt.result).rootTurnId === 'media-boundary-original-user')) {
        const beforeEvaluation = await service.goals.evaluateRoot(created.projectId, 'media-boundary-original-user', true); expect(beforeEvaluation).toMatchObject({ complete: true, status: 'Passed' }); graphFacts.push({ testOwnedCurrentMainEvaluationBeforeMask: beforeEvaluation }); const current = await workflows.getWorkflow(saved.id), mask: WorkflowDocument = { ...current, nodes: current.nodes.map(node => node.type === 'image_generation' ? { ...node, data: { ...node.data, functionMode: 'image_editor', imageEditorSource: { sourceNodeId: 'exact-reference', assetId: 'authorized-reference-identity' }, invocationInputs: [{ kind: 'asset', role: 'image', order: 0, assetId: 'authorized-reference-identity', contentIdentity: 'sha256:source-identity-fixture' }, { kind: 'asset', role: 'mask', order: 1, assetId: 'separate-mask-identity', contentIdentity: 'sha256:mask-identity-fixture' }] } } : node) }
        graphFacts.push({ testOwnedNativeMutation: 'Ordinary saved graph is changed through WorkflowRepository CAS to exact source+separate-mask identity; not media bytes or human gesture.', before: current, after: await workflows.saveWorkflow({ workflow: mask, expectedRevision: current.revision }) }); maskChanged = true
      }
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'media-boundary-select-local-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      const originalText = mode === 'no-draft-downgrade' ? 'Create the editable connected reference-image workflow AND deliver the finished generated image original. Do not downgrade the finished media to a draft or discussion.' : 'Create an editable connected reference-image workflow in ordinary generate mode only. Leave media generation for my later manual action.'
      await service.request({ type: 'send', operationId: 'media-boundary-original-user', sessionId: created.sessionId, text: originalText })
      const began = Date.now(); while (true) {
        if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError))
        const root = await projects.get('operation', 'media-boundary-original-user'), repairs = (await projects.list('operation', created.projectId)).filter(row => row.value.repairOf === 'media-boundary-original-user')
        if (root?.value.phase === 'completed' && (mode === 'workflow-only' || repairs.length === 1 && repairs[0]!.value.phase === 'completed')) break
        if (root && ['failed', 'failed_before_submit', 'reconciliation_required'].includes(String(root.value.phase))) throw Error(`actual_media_goal_terminal:${JSON.stringify(root.value)}`)
        if (Date.now() - began > 80000) throw Error('actual_media_goal_timeout'); await pause(25)
      }
      expect(step).toBe(instructions.length); expect(linked).toHaveLength(step)
      const root = (await projects.get('operation', 'media-boundary-original-user'))!, goal = (await service.goals.read(created.projectId, root.id))!, repairs = (await projects.list('operation', created.projectId)).filter(row => row.value.repairOf === root.id)
      expect(goal.proposal).toEqual(mode === 'no-draft-downgrade' ? finished : workflowOnly); expect(goal).toMatchObject({ version: 2, admission: { kind: 'policy_admitted' } })
      expect((await projects.list('document', created.projectId)).filter(row => row.value.kind === 'decision')).toEqual([]); expect(await projects.list('work', created.projectId)).toEqual([]); expect(await service.gates.list(created.projectId)).toEqual([])
      if (mode === 'workflow-only') { expect(root.value.goalAssessment).toMatchObject({ complete: true }); expect(repairs).toEqual([]) }
      else {
        expect(repairs).toHaveLength(1)
        const objective = JSON.parse(String(repairs[0]!.value.text)) as Json
        expect(repairs[0]!.value.frozenInput).toMatchObject({ nativeGoalText: originalText, nativeGoalTurnId: root.id }); expect(repairs[0]!.value.goalScope).toMatchObject({ hash: goal.hash })
        if (mode === 'no-draft-downgrade') { expect(root.value.goalAssessment).toMatchObject({ complete: false, conditions: [{ id: 'editable-reference-workflow', status: 'Passed' }, { id: 'finished-task', status: 'Blocked' }, { id: 'finished-original', status: 'Blocked' }] }); expect(objective).toMatchObject({ passedRequirementIds: ['editable-reference-workflow'], missing: [{ id: 'finished-task' }, { id: 'finished-original' }] }); expect(await workflows.getWorkflow(saved.id)).toEqual(saved) }
        else { expect(maskChanged).toBe(true); expect(objective).toMatchObject({ missing: [{ id: 'editable-reference-workflow' }] }) }
        expect((await projects.get('operation', `goal-progress:${root.id}`))!.value.attempts).toHaveLength(1)
      }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeMediaGoalBoundaries.native.test.ts', 'apps/video-tool/src/main/creative/CreativeGoalContracts.ts', 'apps/video-tool/src/main/creative/CreativeGoalProposalContract.ts', 'apps/video-tool/src/main/creative/CreativeGoalRepair.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/shared/nativeTools/goalSchema.ts']
      await writeFile(join(output, 'actual-official-media-goal-boundary-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Fixed official OpenCode actual Main discovery/load/tool receipts, production goal schema/admission/evaluator/repair and disk SQLite. A narrow test-owned reader reads exact real WorkflowRepository saved graphs; reference and mask are identity fixtures without media bytes. Mask graph change is explicit test-owned native CAS. No media submission, original delivery, human edit gesture, real autonomous model or packaged UI.', profile, created, saved, finalGraph: await workflows.getWorkflow(saved.id), graphFacts, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, linked, wires, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), operations: await projects.list('operation', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); repository.close()
    }
  }, 130000)
})
