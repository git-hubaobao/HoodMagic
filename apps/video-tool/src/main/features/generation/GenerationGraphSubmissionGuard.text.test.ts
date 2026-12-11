import { createHash } from 'node:crypto'
import type { GenerationArtifact, GenerationModelCapabilities, GenerationQueryService, GenerationRun } from '@hoodmagic/generation-core'
import { compileCanvasGraphGenerationInput, createDocumentTextSnapshotIdentity, createPrimaryWorkflow, sanitizeGenerationInputSnapshot, type CanvasGenerationNode, type GenerationInputSnapshot } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { GenerationGraphSubmissionGuard } from './GenerationGraphSubmissionGuard'

const originalText = 'Original upstream result: the red square is on the left.'
const identity = `sha256:${createHash('sha256').update(originalText).digest('hex')}`
const capabilities: GenerationModelCapabilities = { mediaKind: 'text', asynchronous: false, supportsCancellation: true, supportsReconciliation: false, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] }
const catalog = { providerId: 'text-provider', modelId: 'gpt-6.1-sol', outputMediaKind: 'text' as const, acceptedInputMediaKinds: [] }

const fixture = (instructions = 'Summarize the reference in one sentence.', managed = false) => {
  const workflow = createPrimaryWorkflow('generated-text-context')
  const source: CanvasGenerationNode = { id: 'text-source', type: 'text_generation', position: { x: 0, y: 0 }, data: { label: 'Source', prompt: '', providerId: catalog.providerId, model: catalog.modelId, temperature: 0.2, maxTokens: 100 } }
  const target: CanvasGenerationNode = { ...structuredClone(source), id: 'text-target', data: { ...source.data, prompt: instructions, generationPrompt: instructions } }
  workflow.nodes = [source, target]
  workflow.edges = [{ id: 'text-context', sourceNodeId: source.id, sourceHandle: 'text', targetNodeId: target.id, targetHandle: 'prompt', order: 0, binding: { mode: 'pinned', sourceNodeId: source.id, runId: 'source-run', artifactId: 'source-artifact', contentIdentity: identity } }]
  const sourceRun: GenerationRun = { id: 'source-run', commandId: 'source-command', commandFingerprint: 'source-fingerprint', workflowId: workflow.id, nodeId: source.id, mediaKind: 'text', status: 'succeeded', revision: 1, submissionSequence: 1, inputSnapshot: { prompt: 'Create original source' }, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: workflow.revision, artifactIds: ['source-artifact'], acceptedAt: workflow.updatedAt, updatedAt: workflow.updatedAt, completedAt: workflow.updatedAt }
  const artifact = { id: 'source-artifact', runId: sourceRun.id, workflowId: workflow.id, nodeId: source.id, mediaKind: 'text', availability: 'available', contentIdentity: identity, locator: managed ? { kind: 'controlled_local', url: 'hoodmagic-workbench://original/text' } : { kind: 'inline_text', text: originalText } } as GenerationArtifact
  const compiled = compileCanvasGraphGenerationInput({ workflow, targetNodeId: target.id, selections: {}, candidates: { [source.id]: [{ runId: sourceRun.id, artifactId: artifact.id, status: 'succeeded', acceptedAt: workflow.updatedAt, submissionSequence: 1, outputIndex: 0, role: 'primary', isPrimary: true, resolvable: true }] }, artifacts: { [artifact.id]: { artifactId: artifact.id, runId: sourceRun.id, sourceNodeId: source.id, mediaKind: 'text', origin: 'provider_generation', role: 'primary', availability: 'available', contentIdentity: identity, contentHash: identity.slice(7), locatorKind: managed ? 'controlled_local' : 'inline_text', text: originalText } }, catalog: () => catalog })
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics))
  const makeRun = (snapshot: GenerationInputSnapshot) => ({ id: 'target-run', workflowId: workflow.id, nodeId: target.id, mediaKind: 'text', status: 'accepted', artifactIds: [], graphSnapshot: snapshot, inputSnapshot: { prompt: snapshot.prompt.text }, configurationSnapshot: { providerId: catalog.providerId, model: catalog.modelId, temperature: 0.2, maxTokens: 100 } } as unknown as GenerationRun)
  const guard = new GenerationGraphSubmissionGuard({ queries: { getRun: async () => sourceRun, getArtifacts: async () => [artifact] } as unknown as GenerationQueryService, capabilitiesFor: () => capabilities, resolveCatalogCapability: async () => catalog, resolveCatalogCapabilityForIdentity: async () => catalog, resolveTextArtifact: async () => originalText })
  return { guard, snapshot: compiled.snapshot, makeRun, artifact, sourceRun }
}

describe('generated text context and current instructions', () => {
  it.each([false, true])('validates the frozen original and composed request for managed=%s', async managed => {
    const f = fixture(undefined, managed)
    expect(f.snapshot.prompt.text).toContain(originalText)
    expect(f.snapshot.prompt.text).toContain('Summarize the reference in one sentence.')
    await expect(f.guard.validate(f.makeRun(f.snapshot))).resolves.toEqual({ ok: true })
  })

  it('retains the legacy exact generated prompt without target instructions', async () => {
    const f = fixture('')
    expect(f.snapshot.prompt.text).toBe(originalText)
    expect(f.snapshot.prompt.contentIdentity).toBe(identity)
    await expect(f.guard.validate(f.makeRun(f.snapshot))).resolves.toEqual({ ok: true })
  })

  it.each(['artifact identity', 'artifact text', 'artifact owner', 'artifact run', 'artifact unavailable', 'run owner', 'run workflow', 'run status', 'run artifact list'] as const)('still rejects changed %s for a composed prompt', async change => {
    const f = fixture()
    if (change === 'artifact identity') Object.assign(f.artifact, { contentIdentity: `sha256:${'b'.repeat(64)}` })
    if (change === 'artifact text') Object.assign(f.artifact, { locator: { kind: 'inline_text', text: 'Tampered upstream body' } })
    if (change === 'artifact owner') Object.assign(f.artifact, { nodeId: 'other-node' })
    if (change === 'artifact run') Object.assign(f.artifact, { runId: 'other-run' })
    if (change === 'artifact unavailable') Object.assign(f.artifact, { availability: 'missing' })
    if (change === 'run owner') Object.assign(f.sourceRun, { nodeId: 'other-node' })
    if (change === 'run workflow') Object.assign(f.sourceRun, { workflowId: 'other-workflow' })
    if (change === 'run status') Object.assign(f.sourceRun, { status: 'failed' })
    if (change === 'run artifact list') Object.assign(f.sourceRun, { artifactIds: [] })
    await expect(f.guard.validate(f.makeRun(f.snapshot))).resolves.toMatchObject({ ok: false, error: { code: 'graph_validation_failed', providerCode: 'missing_artifact' } })
  })

  it('rejects a forged source body even when the final prompt is recomposed consistently', async () => {
    const f = fixture()
    const prompt = f.snapshot.prompt
    const forgedText = 'Forged source body'
    const changed = { ...f.snapshot, prompt: { ...prompt, textContext: { ...prompt.textContext!, sourceText: forgedText }, text: ['Reference text:', forgedText, '', 'Instructions:', prompt.textContext!.instructions].join('\n') } }
    expect(sanitizeGenerationInputSnapshot(changed)).toBeDefined()
    await expect(f.guard.validate(f.makeRun(changed))).resolves.toMatchObject({ ok: false, error: { providerCode: 'missing_artifact' } })
  })

  it.each(['final text', 'final identity', 'instructions', 'extra context field', 'missing source text', 'non-text output'] as const)('rejects inconsistent or malformed frozen %s', async change => {
    const f = fixture()
    const changed = structuredClone(f.snapshot) as unknown as { prompt: Record<string, unknown>; outputMediaKind: string }
    const context = changed.prompt.textContext as Record<string, unknown>
    if (change === 'final text') changed.prompt.text = String(changed.prompt.text) + ' injected'
    if (change === 'final identity') changed.prompt.contentIdentity = 'forged'
    if (change === 'instructions') context.instructions = 'Changed instruction without a new frozen prompt'
    if (change === 'extra context field') context.artifactId = 'forged-artifact'
    if (change === 'missing source text') delete context.sourceText
    if (change === 'non-text output') changed.outputMediaKind = 'video'
    expect(sanitizeGenerationInputSnapshot(changed)).toBeUndefined()
  })

  it('rejects a different original identity even if its composed identity is internally consistent', async () => {
    const f = fixture()
    const context = { ...f.snapshot.prompt.textContext!, sourceContentIdentity: `sha256:${'c'.repeat(64)}` }
    const changed = { ...f.snapshot, prompt: { ...f.snapshot.prompt, textContext: context, contentIdentity: `text-context:${context.sourceContentIdentity}:${createDocumentTextSnapshotIdentity(context.instructions)}` } }
    expect(sanitizeGenerationInputSnapshot(changed)).toBeDefined()
    await expect(f.guard.validate(f.makeRun(changed))).resolves.toMatchObject({ ok: false, error: { providerCode: 'missing_artifact' } })
  })
})
