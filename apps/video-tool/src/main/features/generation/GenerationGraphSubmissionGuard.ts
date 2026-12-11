import type {
  GenerationModelCapabilities,
  GenerationPreSubmitValidationResult,
  GenerationQueryService,
  GenerationRun,
  MediaKind,
  StartGenerationCommand,
} from '@hoodmagic/generation-core'
import { generationArtifactOrigin, generationRunPurpose } from '@hoodmagic/generation-core'
import {
  type CanvasCatalogModelCapability,
  type CanvasGenerationArtifact,
  type CanvasGenerationNode,
  type CanvasMediaKind,
  compileCanvasGraphGenerationInput,
  type GenerationInputReferenceSnapshot,
  type GenerationInputSnapshot,
  type GenerationInvocationInputSnapshot,
  resolveCanvasInputBinding,
  sanitizeGenerationInputSnapshot,
  workflowExecutionInputEdges,
  type WorkflowDocument,
  type WorkflowOutputCandidate,
  type WorkflowOutputSelection,
} from '@hoodmagic/video-core'
import {
  commandMatchesGraphSnapshot,
  graphCompilationError,
  graphMaterializedInvocationInputs,
  isExactModelCapability,
} from './GenerationGraphCommandSnapshot'
import { materialMentionsMatchGraphSnapshot } from './GenerationGraphMaterialMentionValidation'
import {
  assetContentIdentitiesFromGraphSnapshot,
  assetMediaKindsFromGraphSnapshot,
  mergeVerifiedAssetContentIdentities,
} from './GenerationGraphMaterialSnapshot'
import {
  candidateStatus,
  compilerArtifact,
  compilerSelection,
  durableFailure,
  resolvedUrlFor,
  verifiedArtifactContentHash,
} from './GenerationGraphSubmissionProjection'
import {
  createMainAuthoredVideoGenerationCommand,
  type MainAuthoredVideoGenerationCommandInput,
  normalizeVideoGenerationGraph,
} from './video/VideoGenerationInputCompiler'
import {
  canonicalizeVideoStaticAssetClaims,
  resolveVideoStaticAssetContentIdentities,
  type VideoStaticAssetContentIdentityResolver,
  verifiedVideoStaticAssetMediaKinds,
  videoStaticAssetIdentitiesAreVerified,
} from './video/VideoStaticAssetIdentityGuard'

export type PersistedGenerationModelIdentity = Readonly<{
  mediaKind: CanvasMediaKind
  providerId: string
  modelId: string
  modelConfigId?: string
}>
export type GenerationGraphSubmissionGuardDependencies = Readonly<{
  resolveTextArtifact?: (
    artifact: import('@hoodmagic/generation-core').GenerationArtifact,
  ) => Promise<string | undefined>
  queries: GenerationQueryService
  capabilitiesFor: (mediaKind: CanvasMediaKind) => GenerationModelCapabilities | undefined
  resolveCatalogCapability: (node: CanvasGenerationNode) => Promise<CanvasCatalogModelCapability | undefined>
  resolveCatalogCapabilityForIdentity: (
    identity: PersistedGenerationModelIdentity,
  ) => Promise<CanvasCatalogModelCapability | undefined>
  resolveVideoStaticAssetContentIdentity?: VideoStaticAssetContentIdentityResolver
}>
const generationNodeTypes = new Set(['audio_generation', 'image_generation', 'text_generation', 'video_generation'])

export class GenerationGraphSubmissionGuard {
  private storyboardSnapshotValidator: ((run: GenerationRun, snapshot: GenerationInputSnapshot) => Promise<boolean>) | undefined
  registerStoryboardSnapshotValidator(validate: (run: GenerationRun, snapshot: GenerationInputSnapshot) => Promise<boolean>): void {
    if (this.storyboardSnapshotValidator) throw new Error('Storyboard snapshot validator is already registered.')
    this.storyboardSnapshotValidator = validate
  }
  constructor(private readonly dependencies: GenerationGraphSubmissionGuardDependencies) {}

  async compileAcceptedCommand(
    command: StartGenerationCommand,
    workflow: WorkflowDocument,
  ): Promise<StartGenerationCommand> {
    const target = workflow.nodes.find((node) => node.id === command.nodeId)
    if (
      !target ||
      !generationNodeTypes.has(target.type) ||
      target.type.replace('_generation', '') !== command.mediaKind
    ) {
      throw Object.assign(new Error(`Generation node ${command.nodeId} is missing or changed media kind.`), {
        code: 'invalid_graph',
      })
    }
    const generationTarget = target as CanvasGenerationNode
    const catalogCapability = await this.dependencies.resolveCatalogCapability(generationTarget)
    const capability = this.withExecutorCapabilities(command.mediaKind, catalogCapability)
    const resolvedStaticAssetContentIdentities =
      command.mediaKind === 'video'
        ? await resolveVideoStaticAssetContentIdentities(
            workflow,
            command.nodeId,
            this.dependencies.resolveVideoStaticAssetContentIdentity,
          )
        : undefined
    const staticAssetContentIdentities = mergeVerifiedAssetContentIdentities(
      assetContentIdentitiesFromGraphSnapshot(command.graphSnapshot),
      resolvedStaticAssetContentIdentities ?? {},
    )
    const assetMediaKinds = assetMediaKindsFromGraphSnapshot(command.graphSnapshot)
    const state = await this.loadCompilerState(workflow, command.nodeId)
    const invocationInputs = graphMaterializedInvocationInputs(command, workflow, generationTarget)
    if (!invocationInputs) {
      throw Object.assign(new Error('Generation invocation inputs are malformed.'), {
        code: 'snapshot_mismatch',
      })
    }
    const mode = command.mediaKind === 'image' ? (command.inputSnapshot.mode as Record<string, unknown>) : undefined
    const invocationConfiguration =
      generationTarget.type === 'image_generation' &&
      generationTarget.data.functionMode === 'image_editor' &&
      Number.isSafeInteger(command.configurationSnapshot.count)
        ? {
            count: command.configurationSnapshot.count as number,
            ...(Object.hasOwn(command.configurationSnapshot, 'editSizeOverride')
              ? { editSizeOverride: command.configurationSnapshot.editSizeOverride as string }
              : {}),
          }
        : undefined
    if (
      mode?.type === 'edit' &&
      Object.hasOwn(mode, 'mask') &&
      (invocationConfiguration?.count !== 1 ||
        (invocationConfiguration.editSizeOverride !== undefined &&
          (typeof invocationConfiguration.editSizeOverride !== 'string' ||
            !invocationConfiguration.editSizeOverride.trim())))
    ) {
      throw Object.assign(new Error('Masked image edit invocation configuration is invalid.'), {
        code: 'snapshot_mismatch',
      })
    }
    const result = compileCanvasGraphGenerationInput({
      workflow,
      targetNodeId: command.nodeId,
      ...state,
      catalog: () => capability,
      ...(Object.keys(staticAssetContentIdentities).length ? { staticAssetContentIdentities } : {}),
      ...(Object.keys(assetMediaKinds).length ? { assetMediaKinds } : {}),
      invocationInputs,
      ...(invocationConfiguration ? { invocationConfiguration } : {}),
    })
    if (!result.ok) throw graphCompilationError(result.diagnostics)
    const compiledSnapshot = sanitizeGenerationInputSnapshot(result.snapshot)
    if (!compiledSnapshot) {
      throw Object.assign(new Error('Accepted generation graph snapshot is invalid.'), { code: 'snapshot_mismatch' })
    }
    if (
      command.mediaKind === 'video' &&
      !videoStaticAssetIdentitiesAreVerified(compiledSnapshot, staticAssetContentIdentities)
    ) {
      throw Object.assign(
        new Error(
          'Video references must use a verified SHA-256 content identity. Re-import or promote the selected asset before submitting.',
        ),
        { code: 'video_content_identity_required' },
      )
    }
    const canonicalizedCommand = canonicalizeVideoStaticAssetClaims(command, compiledSnapshot)
    const normalized =
      command.mediaKind === 'video' && capability
        ? normalizeVideoGenerationGraph(canonicalizedCommand, compiledSnapshot, capability)
        : command.mediaKind === 'video'
          ? undefined
          : Object.freeze({ command, snapshot: compiledSnapshot })
    const snapshot = normalized ? sanitizeGenerationInputSnapshot(normalized.snapshot) : undefined
    if (!normalized || !snapshot || !commandMatchesGraphSnapshot(normalized.command, snapshot)) {
      throw Object.assign(
        new Error(
          !normalized
            ? 'Accepted generation input could not be normalized.'
            : !snapshot
              ? 'Accepted generation graph snapshot is invalid after normalization.'
              : 'Accepted generation input does not match the persisted graph, selection, and catalog model.',
        ),
        { code: 'snapshot_mismatch' },
      )
    }
    return Object.freeze({
      ...normalized.command,
      graphSnapshot: snapshot as unknown as import('@hoodmagic/generation-core').JsonObject,
    })
  }

  async compileMainAuthoredVideoCommand(
    input: MainAuthoredVideoGenerationCommandInput,
    workflow: WorkflowDocument,
  ): Promise<StartGenerationCommand> {
    const target = workflow.nodes.find((node) => node.id === input.nodeId)
    if (target?.type !== 'video_generation') {
      throw Object.assign(new Error(`Video generation node ${input.nodeId} is missing or changed media kind.`), {
        code: 'invalid_graph',
      })
    }
    const catalogCapability = await this.dependencies.resolveCatalogCapability(target)
    const capability = this.withExecutorCapabilities('video', catalogCapability)
    const staticAssetContentIdentities = await resolveVideoStaticAssetContentIdentities(
      workflow,
      input.nodeId,
      this.dependencies.resolveVideoStaticAssetContentIdentity,
    )
    const state = await this.loadCompilerState(workflow, input.nodeId)
    const result = compileCanvasGraphGenerationInput({
      workflow,
      targetNodeId: input.nodeId,
      ...state,
      catalog: () => capability,
      staticAssetContentIdentities,
      assetMediaKinds: verifiedVideoStaticAssetMediaKinds(workflow, input.nodeId, staticAssetContentIdentities),
    })
    if (!result.ok) throw graphCompilationError(result.diagnostics)
    const compiledSnapshot = sanitizeGenerationInputSnapshot(result.snapshot)
    if (!compiledSnapshot) {
      throw Object.assign(new Error('Accepted generation graph snapshot is invalid.'), { code: 'snapshot_mismatch' })
    }
    if (!videoStaticAssetIdentitiesAreVerified(compiledSnapshot, staticAssetContentIdentities)) {
      throw Object.assign(
        new Error(
          'Video references must use a verified SHA-256 content identity. Re-import or promote the selected asset before submitting.',
        ),
        { code: 'video_content_identity_required' },
      )
    }
    const normalized = capability
      ? createMainAuthoredVideoGenerationCommand(input, compiledSnapshot, capability)
      : undefined
    const snapshot = normalized ? sanitizeGenerationInputSnapshot(normalized.snapshot) : undefined
    if (!normalized || !snapshot || !commandMatchesGraphSnapshot(normalized.command, snapshot)) {
      throw Object.assign(
        new Error('Accepted generation input does not match the persisted graph, selection, and catalog model.'),
        { code: 'snapshot_mismatch' },
      )
    }
    return Object.freeze({
      ...normalized.command,
      graphSnapshot: snapshot as unknown as import('@hoodmagic/generation-core').JsonObject,
    })
  }

  async validate(run: GenerationRun): Promise<GenerationPreSubmitValidationResult> {
    const snapshot = sanitizeGenerationInputSnapshot(run.graphSnapshot)
    if (!snapshot || !commandMatchesGraphSnapshot(run, snapshot) || !materialMentionsMatchGraphSnapshot(snapshot)) {
      return durableFailure(
        'stale_generation_input',
        'The accepted generation graph snapshot is missing, invalid, or does not match the prepared request.',
        'snapshot_mismatch',
      )
    }
    if (snapshot.storyboard && !await this.storyboardSnapshotValidator?.(run, snapshot)) return durableFailure('graph_validation_failed', 'The frozen storyboard input does not belong to this Canvas run.', 'snapshot_mismatch')
    const catalogCapability = await this.dependencies.resolveCatalogCapabilityForIdentity({
      mediaKind: snapshot.outputMediaKind,
      providerId: snapshot.model.providerId,
      modelId: snapshot.model.modelId,
      ...(snapshot.model.modelConfigId ? { modelConfigId: snapshot.model.modelConfigId } : {}),
    })
    const capability = this.withExecutorCapabilities(run.mediaKind, catalogCapability)
    if (!isExactModelCapability(snapshot.model, snapshot.configuration, capability, run.mediaKind)) {
      return durableFailure(
        'graph_validation_failed',
        'The accepted catalog model identity is no longer configured for this provider and media kind.',
        'model_unconfigured',
      )
    }
    if (snapshot.prompt.dialect !== undefined && capability?.promptMaterialMentionDialect !== snapshot.prompt.dialect) {
      return durableFailure(
        'graph_validation_failed',
        'The configured model no longer supports the material mention prompt dialect used by this accepted run.',
        'material_mention_model_unsupported',
      )
    }
    for (const reference of snapshot.references) {
      const failure = await this.validateGeneratedReference(run, reference)
      if (failure) return failure
    }
    for (const input of snapshot.invocationInputs) {
      const failure = await this.validateGeneratedInvocationInput(run, input)
      if (failure) return failure
    }
    if (snapshot.prompt.artifactId && snapshot.prompt.runId) {
      const failure = await this.validateGeneratedPrompt(run, snapshot)
      if (failure) return failure
    }
    return { ok: true }
  }

  private withExecutorCapabilities(
    mediaKind: MediaKind,
    catalogCapability: CanvasCatalogModelCapability | undefined,
  ): CanvasCatalogModelCapability | undefined {
    const executorCapabilities = this.dependencies.capabilitiesFor(mediaKind)
    if (!catalogCapability || !executorCapabilities) return undefined
    return {
      ...catalogCapability,
      acceptedInputMediaKinds: catalogCapability.acceptedInputMediaKinds.filter((inputKind) =>
        executorCapabilities.acceptedInputMedia.includes(inputKind),
      ),
    }
  }

  private async validateGeneratedReference(
    run: GenerationRun,
    reference: GenerationInputReferenceSnapshot,
  ): Promise<GenerationPreSubmitValidationResult | undefined> {
    const source = reference.source
    if (source.kind === 'workbench_content') return reference.origin === 'storyboard' && source.ownerNodeId === run.nodeId && sanitizeGenerationInputSnapshot(run.graphSnapshot)?.storyboard?.snapshotId === source.snapshotId ? undefined : durableFailure('graph_validation_failed', 'Storyboard material provenance is invalid.', 'material_identity_invalid')
    if (source.kind === 'asset') {
      return reference.assetId === source.assetId &&
        reference.artifactId === undefined &&
        reference.runId === undefined &&
        (reference.origin === 'uploaded_asset' || reference.origin === 'legacy_static_asset')
        ? undefined
        : durableFailure(
            'graph_validation_failed',
            'Accepted asset material identity is malformed.',
            'material_identity_invalid',
          )
    }
    if (
      (reference.origin !== 'provider_generation' && reference.origin !== 'transferred_generation') ||
      reference.artifactId !== source.artifactId ||
      reference.runId !== source.runId
    ) {
      return durableFailure(
        'graph_validation_failed',
        'Accepted generation material identity is malformed.',
        'material_identity_invalid',
      )
    }
    const [sourceRun, artifacts] = await Promise.all([
      this.dependencies.queries.getRun(source.runId),
      this.dependencies.queries.getArtifacts(source.runId),
    ])
    const artifact = artifacts.find((candidate) => candidate.id === source.artifactId)
    if (
      !sourceRun ||
      sourceRun.status !== 'succeeded' ||
      sourceRun.workflowId !== run.workflowId ||
      sourceRun.nodeId !== reference.sourceNodeId ||
      sourceRun.mediaKind !== reference.mediaKind ||
      !sourceRun.artifactIds.includes(source.artifactId) ||
      !artifact ||
      generationArtifactOrigin(artifact) !== reference.origin ||
      generationRunPurpose(sourceRun) !==
        (reference.origin === 'transferred_generation' ? 'result_transfer' : 'generation') ||
      artifact.runId !== source.runId ||
      artifact.workflowId !== run.workflowId ||
      artifact.nodeId !== reference.sourceNodeId ||
      artifact.mediaKind !== reference.mediaKind ||
      (run.mediaKind !== 'video' && artifact.role !== reference.role) ||
      artifact.availability !== 'available' ||
      artifact.contentIdentity !== reference.contentIdentity ||
      verifiedArtifactContentHash(artifact) !== reference.contentHash ||
      (reference.resolvedUrl !== undefined && resolvedUrlFor(artifact) !== reference.resolvedUrl) ||
      (reference.resolvedUrl === undefined && artifact.locator.kind !== 'inline_text' && !resolvedUrlFor(artifact))
    ) {
      return durableFailure(
        'graph_validation_failed',
        `Accepted generation artifact ${reference.artifactId} is stale or unavailable.`,
        'missing_artifact',
      )
    }
    return undefined
  }

  private async validateGeneratedPrompt(
    run: GenerationRun,
    snapshot: GenerationInputSnapshot,
  ): Promise<GenerationPreSubmitValidationResult | undefined> {
    const { artifactId, runId } = snapshot.prompt
    if (!artifactId || !runId) return undefined
    // The top-level prompt is the submitted composition. Its frozen source
    // remains an exact artifact claim, independently validated below. The
    // sanitizer has already verified the composition and its content identity.
    const sourceContentIdentity = snapshot.prompt.textContext?.sourceContentIdentity ?? snapshot.prompt.contentIdentity
    const sourceText = snapshot.prompt.textContext?.sourceText ?? snapshot.prompt.text
    const [sourceRun, artifacts] = await Promise.all([
      this.dependencies.queries.getRun(runId),
      this.dependencies.queries.getArtifacts(runId),
    ])
    const artifact = artifacts.find((candidate) => candidate.id === artifactId)
    const originalText = artifact?.mediaKind === 'text'
      ? artifact.locator.kind === 'inline_text'
        ? artifact.locator.text
        : await this.dependencies.resolveTextArtifact?.(artifact)
      : undefined
    if (
      !sourceRun ||
      sourceRun.status !== 'succeeded' ||
      sourceRun.workflowId !== run.workflowId ||
      sourceRun.nodeId !== snapshot.prompt.sourceNodeId ||
      sourceRun.mediaKind !== 'text' ||
      !sourceRun.artifactIds.includes(artifactId) ||
      !artifact ||
      artifact.runId !== runId ||
      artifact.workflowId !== run.workflowId ||
      artifact.nodeId !== snapshot.prompt.sourceNodeId ||
      artifact.mediaKind !== 'text' ||
      artifact.availability !== 'available' ||
      artifact.contentIdentity !== sourceContentIdentity ||
      originalText === undefined ||
      originalText !== sourceText
    ) {
      return durableFailure(
        'graph_validation_failed',
        `Accepted prompt artifact ${artifactId} is stale or unavailable.`,
        'missing_artifact',
      )
    }
    return undefined
  }

  private async validateGeneratedInvocationInput(
    run: GenerationRun,
    input: GenerationInvocationInputSnapshot,
  ): Promise<GenerationPreSubmitValidationResult | undefined> {
    if (input.kind !== 'generation_artifact') return undefined
    const [sourceRun, artifacts] = await Promise.all([
      this.dependencies.queries.getRun(input.runId),
      this.dependencies.queries.getArtifacts(input.runId),
    ])
    const artifact = artifacts.find((candidate) => candidate.id === input.artifactId)
    if (
      !sourceRun ||
      sourceRun.status !== 'succeeded' ||
      sourceRun.workflowId !== run.workflowId ||
      sourceRun.mediaKind !== 'image' ||
      !sourceRun.artifactIds.includes(input.artifactId) ||
      !artifact ||
      artifact.runId !== input.runId ||
      artifact.workflowId !== run.workflowId ||
      artifact.mediaKind !== 'image' ||
      generationArtifactOrigin(artifact) !== input.origin ||
      generationRunPurpose(sourceRun) !==
        (input.origin === 'transferred_generation' ? 'result_transfer' : 'generation') ||
      artifact.availability !== 'available' ||
      artifact.contentIdentity !== input.contentIdentity ||
      verifiedArtifactContentHash(artifact) !== input.contentHash
    ) {
      return durableFailure(
        'graph_validation_failed',
        `Accepted invocation artifact ${input.artifactId} is stale or unavailable.`,
        'missing_artifact',
      )
    }
    return undefined
  }

  private async loadCompilerState(
    workflow: WorkflowDocument,
    targetNodeId: string,
  ): Promise<{
    selections: Record<string, WorkflowOutputSelection | undefined>
    candidates: Record<string, readonly WorkflowOutputCandidate[]>
    artifacts: Record<string, CanvasGenerationArtifact>
  }> {
    const effectiveEdges = workflowExecutionInputEdges(workflow, targetNodeId)
    const sourceNodeIds = new Set(effectiveEdges.map((edge) => edge.sourceNodeId))
    const selections: Record<string, WorkflowOutputSelection | undefined> = {}
    const candidates: Record<string, readonly WorkflowOutputCandidate[]> = {}
    const artifacts: Record<string, CanvasGenerationArtifact> = {}
    await Promise.all(
      [...sourceNodeIds].map(async (sourceNodeId) => {
        const source = workflow.nodes.find((node) => node.id === sourceNodeId)
        if (!source) return
        const sourceEdges = effectiveEdges.filter(
          (edge) => edge.targetNodeId === targetNodeId && edge.sourceNodeId === sourceNodeId,
        )
        const resolved = sourceEdges.map((edge) => resolveCanvasInputBinding(workflow, edge))
        const fixed = resolved.find(
          (binding) => binding.ok && (binding.fixedResult || binding.binding.mode === 'pinned'),
        )
        if (fixed?.ok && fixed.binding.mode === 'pinned') {
          const { binding, sourceNodeId: ownerNodeId } = fixed
          const [run, outputs] = await Promise.all([
            this.dependencies.queries.getRun(binding.runId),
            this.dependencies.queries.getArtifacts(binding.runId),
          ])
          const output = outputs.find((candidate) => candidate.id === binding.artifactId)
          if (
            !run ||
            run.workflowId !== workflow.id ||
            run.nodeId !== ownerNodeId ||
            run.status !== 'succeeded' ||
            !run.artifactIds.includes(binding.artifactId) ||
            !output ||
            output.workflowId !== workflow.id ||
            output.nodeId !== ownerNodeId ||
            output.runId !== run.id ||
            output.mediaKind !== run.mediaKind
          )
            return
          const text =
            output.mediaKind === 'text' && output.locator.kind !== 'inline_text'
              ? await this.dependencies.resolveTextArtifact?.(output)
              : undefined
          const mapped = { ...compilerArtifact(output), ...(text === undefined ? {} : { text }) }
          artifacts[mapped.artifactId] = mapped
          candidates[sourceNodeId] = [
            {
              runId: run.id,
              artifactId: output.id,
              status: candidateStatus(run.status),
              acceptedAt: run.acceptedAt,
              submissionSequence: run.submissionSequence,
              outputIndex: output.outputIndex,
              role: output.role,
              isPrimary: output.isPrimary,
              contentIdentity: output.contentIdentity,
              resolvable: output.availability === 'available' && Boolean(resolvedUrlFor(output)),
            },
          ]
          return
        }
        if (!generationNodeTypes.has(source.type)) return
        const selection = await this.dependencies.queries.getSelection(workflow.id, sourceNodeId)
        selections[sourceNodeId] = compilerSelection(selection)
        const runs = await this.listNodeRuns(workflow.id, sourceNodeId)
        const outputCandidates: WorkflowOutputCandidate[] = []
        for (const sourceRun of runs) {
          const outputs = await this.dependencies.queries.getArtifacts(sourceRun.id)
          for (const output of outputs) {
            const text =
              output.mediaKind === 'text' && output.locator.kind !== 'inline_text'
                ? await this.dependencies.resolveTextArtifact?.(output)
                : undefined
            const mapped = { ...compilerArtifact(output), ...(text === undefined ? {} : { text }) }
            artifacts[mapped.artifactId] = mapped
            outputCandidates.push({
              runId: sourceRun.id,
              artifactId: output.id,
              status: candidateStatus(sourceRun.status),
              acceptedAt: sourceRun.acceptedAt,
              submissionSequence: sourceRun.submissionSequence,
              outputIndex: output.outputIndex,
              role: output.role,
              isPrimary: output.isPrimary,
              resolvable:
                output.availability === 'available' &&
                (output.locator.kind === 'inline_text' || Boolean(resolvedUrlFor(output))),
            })
          }
        }
        candidates[sourceNodeId] = outputCandidates
      }),
    )
    return { selections, candidates, artifacts }
  }

  private async listNodeRuns(workflowId: string, nodeId: string): Promise<readonly GenerationRun[]> {
    const runs: GenerationRun[] = []
    let cursor: Awaited<ReturnType<GenerationQueryService['listNodeRuns']>>['nextCursor'] | undefined
    const observed = new Set<string>()
    do {
      const page = await this.dependencies.queries.listNodeRuns(workflowId, nodeId, cursor)
      runs.push(...page.items)
      cursor = page.nextCursor
      if (cursor) {
        const key = `${cursor.submissionSequence}\u0000${cursor.runId}`
        if (observed.has(key)) throw new Error('Generation run pagination repeated a cursor.')
        observed.add(key)
      }
    } while (cursor)
    return runs
  }
}
